import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { MailService } from '../../../common/mail/mail.service';
import { decrypt, encrypt } from '../../../utils/crypto.util';
import {
  DEFAULT_DAILY_REPORT_CC,
  DEFAULT_DAILY_REPORT_TO,
  parseEmailList,
  validateEmailList,
} from './daily-work-report-mailer.service';

export type MailProviderKey = 'gmail' | 'outlook' | 'zoho' | 'hostinger' | 'custom';

export const MAIL_PROVIDER_PRESETS: Record<
  Exclude<MailProviderKey, 'custom'>,
  { host: string; port: number; secure: boolean }
> = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false },
  zoho: { host: 'smtp.zoho.in', port: 465, secure: true },
  hostinger: { host: 'smtp.hostinger.com', port: 465, secure: true },
};

function sanitizeConfig(cfg: any, recipients: { to: string; cc: string[] }) {
  const customCc = cfg?.customCc ?? null;
  const effectiveCc =
    customCc !== null && customCc !== undefined ? parseEmailList(customCc) : recipients.cc;
  return {
    isConnected: Boolean(cfg?.isConnected),
    provider: (cfg?.provider || 'gmail') as MailProviderKey,
    email: cfg?.email || '',
    smtpHost: cfg?.smtpHost || MAIL_PROVIDER_PRESETS.gmail.host,
    smtpPort: Number(cfg?.smtpPort || MAIL_PROVIDER_PRESETS.gmail.port),
    smtpSecure: cfg?.smtpSecure !== undefined ? Boolean(cfg.smtpSecure) : true,
    hasPassword: Boolean(cfg?.smtpPassEncrypted),
    customCc,
    effectiveCc,
    lastVerifiedAt: cfg?.lastVerifiedAt || null,
    lastError: cfg?.lastError || null,
    defaults: recipients,
  };
}

@Injectable()
export class EmployeeMailService {
  private readonly logger = new Logger(EmployeeMailService.name);

  constructor(
    private prisma: PrismaService,
    private mail: MailService,
  ) {}

  private async resolveEmployeeForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        employeeId: true,
        companyId: true,
        employee: {
          select: {
            id: true,
            companyId: true,
            firstName: true,
            lastName: true,
            email: true,
            contactInfo: { select: { currentPersonalEmail: true } },
          },
        },
      },
    });
    if (!user?.employee) {
      throw new NotFoundException('Employee profile not linked to current user');
    }
    return user.employee;
  }

  private async resolveCompanyRecipients(companyId: string) {
    const integration = await this.prisma.integration.findUnique({
      where: { companyId_provider: { companyId, provider: 'smtp' } },
    });
    const cfg = (integration?.config || {}) as Record<string, any>;
    const to = typeof cfg.dailyReportTo === 'string' && cfg.dailyReportTo.trim()
      ? cfg.dailyReportTo.trim()
      : DEFAULT_DAILY_REPORT_TO;
    const cc =
      cfg.dailyReportCc !== undefined && cfg.dailyReportCc !== null
        ? parseEmailList(cfg.dailyReportCc)
        : DEFAULT_DAILY_REPORT_CC;
    return { to, cc };
  }

  async getMyConfig(userId: string) {
    const emp = await this.resolveEmployeeForUser(userId);
    const [cfg, recipients] = await Promise.all([
      this.prisma.employeeMailConfig.findUnique({ where: { employeeId: emp.id } }),
      this.resolveCompanyRecipients(emp.companyId),
    ]);
    if (!cfg) {
      return {
        ...sanitizeConfig(null, recipients),
        email: emp.contactInfo?.currentPersonalEmail || '',
      };
    }
    return sanitizeConfig(cfg, recipients);
  }

  private normalizeCustomCc(raw?: string | null): string | null | undefined {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    const list = parseEmailList(raw);
    validateEmailList(list);
    return list.join(', ');
  }

  async connectMyMail(
    userId: string,
    body: {
      provider?: MailProviderKey;
      email?: string;
      password?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      customCc?: string | null;
    },
  ) {
    const emp = await this.resolveEmployeeForUser(userId);
    const email = (body.email || '').trim();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('A valid personal email address is required');
    }
    const nextCustomCc = this.normalizeCustomCc(body.customCc);

    const provider = (body.provider || 'gmail') as MailProviderKey;
    const preset = provider !== 'custom' ? MAIL_PROVIDER_PRESETS[provider] : null;
    const smtpHost = (preset?.host || body.smtpHost || '').trim();
    const smtpPort = Number(preset?.port || body.smtpPort || 465);
    const smtpSecure = preset ? preset.secure : body.smtpSecure !== undefined ? Boolean(body.smtpSecure) : smtpPort === 465;

    if (!smtpHost) {
      throw new BadRequestException('SMTP host is required for custom email providers');
    }

    const existing = await this.prisma.employeeMailConfig.findUnique({ where: { employeeId: emp.id } });
    const rawInputPass = body.password
      ? provider === 'gmail'
        ? body.password.replace(/\s+/g, '')
        : body.password.trim()
      : '';
    const rawPass = rawInputPass || (existing?.smtpPassEncrypted ? decrypt(existing.smtpPassEncrypted) || '' : '');
    if (!rawPass) {
      throw new BadRequestException('SMTP App Password / Password is required');
    }

    let resolvedPort = smtpPort;
    let resolvedSecure = smtpSecure;

    try {
      await this.mail.verifyConfig({
        host: smtpHost,
        port: resolvedPort,
        secure: resolvedSecure,
        user: email,
        pass: rawPass,
      });
    } catch (err: any) {
      let msg = String(err?.message || 'Could not connect to SMTP server');
      const isNetworkIssue = /ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|timeout|Greeting never received|socket/i.test(msg);

      // For Gmail, fall back from SMTPS (465) to STARTTLS (587) if port 465 is blocked/timing out.
      if (provider === 'gmail' && resolvedPort === 465 && isNetworkIssue) {
        try {
          await this.mail.verifyConfig({
            host: smtpHost,
            port: 587,
            secure: false,
            user: email,
            pass: rawPass,
          });
          resolvedPort = 587;
          resolvedSecure = false;
          msg = '';
        } catch (fallbackErr: any) {
          msg = String(fallbackErr?.message || msg);
        }
      }

      if (msg) {
        this.logger.warn(`SMTP verification failed for ${email} (${smtpHost}:${resolvedPort}): ${msg}`);
        if (provider === 'gmail' && /535|auth|Invalid login|Username and Password/i.test(msg)) {
          throw new BadRequestException(
            'Gmail rejected the password. Enable 2-Step Verification on your Google account and enter a 16-character App Password (not your regular password).',
          );
        }
        if (/ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|timeout|Greeting never received|socket/i.test(msg)) {
          throw new BadRequestException(
            `Could not reach ${smtpHost} (${msg}). Note: Free cloud hosts such as Render Free tier block outbound SMTP ports 465/587.`,
          );
        }
        throw new BadRequestException(`SMTP verification failed: ${msg}`);
      }
    }

    const encryptedPass = encrypt(rawPass)!;
    const saved = await this.prisma.employeeMailConfig.upsert({
      where: { employeeId: emp.id },
      create: {
        companyId: emp.companyId,
        employeeId: emp.id,
        provider,
        email,
        smtpHost,
        smtpPort: resolvedPort,
        smtpSecure: resolvedSecure,
        smtpPassEncrypted: encryptedPass,
        ...(nextCustomCc !== undefined ? { customCc: nextCustomCc } : {}),
        isConnected: true,
        lastVerifiedAt: new Date(),
        lastError: null,
      },
      update: {
        provider,
        email,
        smtpHost,
        smtpPort: resolvedPort,
        smtpSecure: resolvedSecure,
        smtpPassEncrypted: encryptedPass,
        ...(nextCustomCc !== undefined ? { customCc: nextCustomCc } : {}),
        isConnected: true,
        lastVerifiedAt: new Date(),
        lastError: null,
      },
    });

    if (!emp.contactInfo?.currentPersonalEmail) {
      await this.prisma.employeeContactInfo.upsert({
        where: { employeeId: emp.id },
        create: { employeeId: emp.id, currentPersonalEmail: email },
        update: { currentPersonalEmail: email },
      });
    }

    const recipients = await this.resolveCompanyRecipients(emp.companyId);
    return sanitizeConfig(saved, recipients);
  }

  async sendTestMail(userId: string, targetTo?: string) {
    const emp = await this.resolveEmployeeForUser(userId);
    const cfg = await this.prisma.employeeMailConfig.findUnique({ where: { employeeId: emp.id } });
    if (!cfg || !cfg.isConnected || !cfg.smtpPassEncrypted) {
      throw new BadRequestException('Please connect your personal email first');
    }
    const pass = decrypt(cfg.smtpPassEncrypted);
    if (!pass) throw new BadRequestException('Stored SMTP credentials could not be decrypted; please reconnect');

    const to = (targetTo || cfg.email).trim();
    const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || cfg.email;

    try {
      await this.mail.sendWithConfig(
        {
          host: cfg.smtpHost,
          port: cfg.smtpPort,
          secure: cfg.smtpSecure,
          user: cfg.email,
          pass,
        },
        {
          from: `"${empName}" <${cfg.email}>`,
          to,
          replyTo: cfg.email,
          subject: 'Workora HRMS — Personal Mail Connection Test',
          html: `<p>Hi ${empName},</p><p>Your personal email (<b>${cfg.email}</b>) is connected to Workora HRMS. Daily work reports submitted at checkout will automatically be emailed from this address.</p>`,
          text: `Hi ${empName},\n\nYour personal email (${cfg.email}) is connected to Workora HRMS. Daily work reports submitted at checkout will automatically be emailed from this address.`,
        },
      );
      await this.prisma.employeeMailConfig.update({
        where: { id: cfg.id },
        data: { lastVerifiedAt: new Date(), lastError: null },
      });
      return { sent: true, to };
    } catch (err: any) {
      const msg = String(err?.message || 'Test email failed');
      await this.prisma.employeeMailConfig.update({
        where: { id: cfg.id },
        data: { lastError: msg },
      });
      throw new BadRequestException(`Failed to send test mail: ${msg}`);
    }
  }

  async updateMyCc(userId: string, customCc?: string | null) {
    const emp = await this.resolveEmployeeForUser(userId);
    const existing = await this.prisma.employeeMailConfig.findUnique({ where: { employeeId: emp.id } });
    if (!existing) {
      throw new BadRequestException('Please connect your personal email first before saving a custom CC list.');
    }
    const normalized = this.normalizeCustomCc(customCc ?? null);
    const updated = await this.prisma.employeeMailConfig.update({
      where: { id: existing.id },
      data: { customCc: normalized === undefined ? null : normalized },
    });
    const recipients = await this.resolveCompanyRecipients(emp.companyId);
    return sanitizeConfig(updated, recipients);
  }

  async disconnectMyMail(userId: string) {
    const emp = await this.resolveEmployeeForUser(userId);
    await this.prisma.employeeMailConfig.deleteMany({ where: { employeeId: emp.id } });
    const recipients = await this.resolveCompanyRecipients(emp.companyId);
    return sanitizeConfig(null, recipients);
  }
}

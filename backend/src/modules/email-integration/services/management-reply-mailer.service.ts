import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { MailService } from '../../../common/mail/mail.service';
import { assertValidEmail, FIXED_PRIMARY_TO_EMAIL, normalizeEmail } from '../email-integration.config';
import { EmailConnectionService } from './email-connection.service';
import { TokenCryptoService } from './token-crypto.service';

const MANAGEMENT_REPLY_PROVIDER = 'email_management_reply';
const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

export type ManagementReplyTransportMode = 'AUTO' | 'RESEND' | 'SMTP';

interface StoredManagementReplyConfig {
  fromEmail?: string;
  transportMode?: ManagementReplyTransportMode;
  encryptedResendApiKey?: string | null;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  encryptedSmtpPass?: string | null;
}

export interface SendFromManagementInput {
  companyId: string;
  toEmail: string;
  subject: string;
  html: string;
  text: string;
  displayName?: string;
  employeeId?: string;
  allowConnectedRecipientFallback?: boolean;
}

export interface ManagementSendResult {
  sent: boolean;
  fromEmail: string;
  toEmail: string;
  replyToEmail?: string;
  transport?: 'OAUTH' | 'RESEND' | 'SMTP' | 'EMPLOYEE_OAUTH';
  error?: string;
}

@Injectable()
export class ManagementReplyMailerService {
  private readonly logger = new Logger(ManagementReplyMailerService.name);

  constructor(
    private prisma: PrismaService,
    private cryptoSvc: TokenCryptoService,
    private connections: EmailConnectionService,
    @Optional() private mailService?: MailService,
  ) {}

  private async readStoredConfig(companyId: string): Promise<StoredManagementReplyConfig | null> {
    if (!this.prisma.integration?.findUnique) return null;
    try {
      const row = await this.prisma.integration.findUnique({
        where: { companyId_provider: { companyId, provider: MANAGEMENT_REPLY_PROVIDER } },
      });
      if (row?.config && typeof row.config === 'object') {
        return row.config as unknown as StoredManagementReplyConfig;
      }
      if (this.prisma.integration.findFirst) {
        const anyRow = await this.prisma.integration.findFirst({
          where: { provider: MANAGEMENT_REPLY_PROVIDER, status: 'connected' },
        });
        if (anyRow?.config && typeof anyRow.config === 'object') {
          return anyRow.config as unknown as StoredManagementReplyConfig;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private decryptOptional(cipher?: string | null): string {
    if (!cipher) return '';
    try {
      return this.cryptoSvc.decrypt(cipher);
    } catch {
      return '';
    }
  }

  private async findConnectedOAuthSender(fromEmail: string) {
    if (!this.prisma.employeeEmailConnection?.findFirst) return null;
    return this.prisma.employeeEmailConnection.findFirst({
      where: {
        normalizedEmail: normalizeEmail(fromEmail),
        status: 'CONNECTED',
      },
      orderBy: { connectedAt: 'desc' },
    });
  }

  async getMaskedConfig(companyId: string) {
    const stored = await this.readStoredConfig(companyId);
    const fromEmail = normalizeEmail(stored?.fromEmail) || FIXED_PRIMARY_TO_EMAIL;
    const transportMode: ManagementReplyTransportMode =
      stored?.transportMode === 'RESEND' || stored?.transportMode === 'SMTP'
        ? stored.transportMode
        : 'AUTO';

    const envResendKey = process.env.RESEND_API_KEY?.trim() || '';
    const dbResendKey = this.decryptOptional(stored?.encryptedResendApiKey);
    const hasResendApiKey = Boolean(envResendKey || dbResendKey);

    const envSmtpHost = process.env.SMTP_HOST?.trim() || '';
    const envSmtpUser = process.env.SMTP_USER?.trim() || '';
    const envSmtpPass = process.env.SMTP_PASS?.trim() || '';
    const envSmtpPort = Number(process.env.SMTP_PORT || 465);

    const smtpHost = (stored?.smtpHost || envSmtpHost || 'smtp.hostinger.com').trim();
    const smtpPort = Number(stored?.smtpPort || envSmtpPort || 465);
    const smtpSecure =
      stored?.smtpSecure !== undefined ? Boolean(stored.smtpSecure) : smtpPort === 465;
    const smtpUser = (stored?.smtpUser || envSmtpUser || fromEmail).trim();
    const hasSmtpPass = Boolean(this.decryptOptional(stored?.encryptedSmtpPass) || envSmtpPass);

    const oauthConn = await this.findConnectedOAuthSender(fromEmail).catch(() => null);
    const oauthConnected = Boolean(oauthConn);

    let effectiveSource: 'OAUTH' | 'RESEND' | 'SMTP' | 'NONE' = 'NONE';
    if (oauthConnected && transportMode === 'AUTO') {
      effectiveSource = 'OAUTH';
    } else if (hasResendApiKey && (transportMode === 'AUTO' || transportMode === 'RESEND')) {
      effectiveSource = 'RESEND';
    } else if (hasSmtpPass && smtpHost && smtpUser && (transportMode === 'AUTO' || transportMode === 'SMTP')) {
      effectiveSource = 'SMTP';
    } else if (oauthConnected) {
      effectiveSource = 'OAUTH';
    }

    return {
      configured: effectiveSource !== 'NONE',
      effectiveSource,
      fromEmail,
      transportMode,
      oauthConnected,
      hasResendApiKey,
      resendKeySource: envResendKey ? 'ENV' : dbResendKey ? 'DB' : 'NONE',
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      hasSmtpPass,
      smtpPassSource: envSmtpPass ? 'ENV' : stored?.encryptedSmtpPass ? 'DB' : 'NONE',
    };
  }

  async saveConfig(
    companyId: string,
    actorId: string,
    dto: {
      fromEmail?: string;
      transportMode?: ManagementReplyTransportMode;
      resendApiKey?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUser?: string;
      smtpPass?: string;
      clearConfig?: boolean;
      applyToAllCompanies?: boolean;
    },
    isSuperAdmin = false,
  ) {
    if (!this.prisma.integration) {
      throw new BadRequestException('Integration storage is unavailable');
    }

    let targetCompanyIds = [companyId];
    if (isSuperAdmin && dto.applyToAllCompanies !== false && this.prisma.company?.findMany) {
      const all = await this.prisma.company.findMany({ select: { id: true } }).catch(() => []);
      if (all.length > 0) {
        targetCompanyIds = Array.from(new Set([companyId, ...all.map((c) => c.id)]));
      }
    }

    if (dto.clearConfig) {
      await this.prisma.integration.deleteMany({
        where: { companyId: { in: targetCompanyIds }, provider: MANAGEMENT_REPLY_PROVIDER },
      });
    } else {
      const prev = (await this.readStoredConfig(companyId)) || {};
      const fromEmail = dto.fromEmail?.trim()
        ? assertValidEmail(dto.fromEmail, 'Management reply sender email')
        : normalizeEmail(prev.fromEmail) || FIXED_PRIMARY_TO_EMAIL;
      const transportMode: ManagementReplyTransportMode =
        dto.transportMode === 'RESEND' || dto.transportMode === 'SMTP' || dto.transportMode === 'AUTO'
          ? dto.transportMode
          : prev.transportMode || 'AUTO';
      const smtpHost = (dto.smtpHost !== undefined ? dto.smtpHost : prev.smtpHost || 'smtp.hostinger.com').trim();
      const smtpPort = Number(dto.smtpPort ?? prev.smtpPort ?? 465);
      if (!Number.isFinite(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
        throw new BadRequestException('SMTP port must be between 1 and 65535');
      }
      const smtpSecure =
        dto.smtpSecure !== undefined
          ? Boolean(dto.smtpSecure)
          : prev.smtpSecure !== undefined
            ? Boolean(prev.smtpSecure)
            : smtpPort === 465;
      const smtpUser = (dto.smtpUser !== undefined ? dto.smtpUser : prev.smtpUser || fromEmail).trim();

      const encryptedResendApiKey = dto.resendApiKey?.trim()
        ? this.cryptoSvc.encrypt(dto.resendApiKey.trim())
        : prev.encryptedResendApiKey || null;
      const encryptedSmtpPass = dto.smtpPass?.trim()
        ? this.cryptoSvc.encrypt(dto.smtpPass.trim())
        : prev.encryptedSmtpPass || null;

      const payload: StoredManagementReplyConfig = {
        fromEmail,
        transportMode,
        encryptedResendApiKey,
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        encryptedSmtpPass,
      };

      for (const cid of targetCompanyIds) {
        await this.prisma.integration.upsert({
          where: { companyId_provider: { companyId: cid, provider: MANAGEMENT_REPLY_PROVIDER } },
          update: { status: 'connected', config: payload as any },
          create: { companyId: cid, provider: MANAGEMENT_REPLY_PROVIDER, status: 'connected', config: payload as any },
        });
      }
    }

    await this.prisma.emailAuditLog?.create({
      data: {
        actorId,
        companyId,
        action: dto.clearConfig ? 'MANAGEMENT_REPLY_CONFIG_CLEARED' : 'MANAGEMENT_REPLY_CONFIG_UPDATED',
        metadata: { targetCompanies: targetCompanyIds.length },
      },
    }).catch(() => undefined);

    return this.getMaskedConfig(companyId);
  }

  private async trySendViaOAuth(
    fromEmail: string,
    input: SendFromManagementInput,
  ): Promise<ManagementSendResult | null> {
    const conn = await this.findConnectedOAuthSender(fromEmail);
    if (!conn) return null;

    const { accessToken, email, provider } = await this.connections.getValidAccessToken(conn.id);
    const adapter = this.connections.getAdapter(provider);
    await adapter.sendMessage({
      accessToken,
      authenticatedFrom: email,
      fromDisplayName: input.displayName || 'Lords & Kings Management',
      to: [input.toEmail],
      cc: [],
      subject: input.subject,
      html: input.html,
      text: input.text,
    });
    return { sent: true, fromEmail: email, toEmail: input.toEmail, transport: 'OAUTH' };
  }

  private async trySendViaResend(
    fromEmail: string,
    apiKey: string,
    input: SendFromManagementInput,
  ): Promise<ManagementSendResult> {
    const display = (input.displayName || 'Lords & Kings Management').replace(/[<>"]/g, '');
    const res = await fetch(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${display} <${fromEmail}>`,
        to: [input.toEmail],
        reply_to: fromEmail,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Resend HTTP ${res.status}: ${errBody.slice(0, 220)}`);
    }
    return { sent: true, fromEmail, toEmail: input.toEmail, transport: 'RESEND' };
  }

  private async trySendViaSmtp(
    fromEmail: string,
    cfg: { host: string; port: number; secure: boolean; user: string; pass: string },
    input: SendFromManagementInput,
  ): Promise<ManagementSendResult> {
    if (!this.mailService) {
      throw new Error('MailService is unavailable');
    }
    const display = (input.displayName || 'Lords & Kings Management').replace(/[<>"]/g, '');
    await this.mailService.sendWithConfig(
      {
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        user: cfg.user,
        pass: cfg.pass,
      },
      {
        from: `${display} <${fromEmail}>`,
        replyTo: fromEmail,
        to: input.toEmail,
        subject: input.subject,
        html: input.html,
        text: input.text,
      },
    );
    return { sent: true, fromEmail, toEmail: input.toEmail, transport: 'SMTP' };
  }

  async sendFromManagement(input: SendFromManagementInput): Promise<ManagementSendResult> {
    const toEmail = assertValidEmail(input.toEmail, 'employee email');
    const stored = await this.readStoredConfig(input.companyId);
    const fromEmail = normalizeEmail(stored?.fromEmail) || FIXED_PRIMARY_TO_EMAIL;
    const mode: ManagementReplyTransportMode =
      stored?.transportMode === 'RESEND' || stored?.transportMode === 'SMTP'
        ? stored.transportMode
        : 'AUTO';

    const resendKey =
      this.decryptOptional(stored?.encryptedResendApiKey) ||
      process.env.RESEND_API_KEY?.trim() ||
      '';

    const smtpHost = (stored?.smtpHost || process.env.SMTP_HOST?.trim() || 'smtp.hostinger.com').trim();
    const smtpPort = Number(stored?.smtpPort || process.env.SMTP_PORT || 465);
    const smtpSecure =
      stored?.smtpSecure !== undefined ? Boolean(stored.smtpSecure) : smtpPort === 465;
    const smtpUser = (stored?.smtpUser || process.env.SMTP_USER?.trim() || fromEmail).trim();
    const smtpPass =
      this.decryptOptional(stored?.encryptedSmtpPass) ||
      process.env.SMTP_PASS?.trim() ||
      '';
    const hasSmtp = Boolean(smtpHost && smtpUser && smtpPass && this.mailService);

    const errors: string[] = [];

    if (mode === 'AUTO') {
      try {
        const oauthRes = await this.trySendViaOAuth(fromEmail, { ...input, toEmail });
        if (oauthRes) return oauthRes;
      } catch (err: any) {
        errors.push(`OAuth(${fromEmail}): ${err?.message || err}`);
      }
    }

    const order: ('RESEND' | 'SMTP')[] =
      mode === 'SMTP' ? ['SMTP', 'RESEND'] : ['RESEND', 'SMTP'];

    for (const channel of order) {
      if (channel === 'RESEND' && resendKey) {
        try {
          return await this.trySendViaResend(fromEmail, resendKey, { ...input, toEmail });
        } catch (err: any) {
          errors.push(`Resend: ${err?.message || err}`);
        }
      }
      if (channel === 'SMTP' && hasSmtp) {
        try {
          return await this.trySendViaSmtp(
            fromEmail,
            { host: smtpHost, port: smtpPort, secure: smtpSecure, user: smtpUser, pass: smtpPass },
            { ...input, toEmail },
          );
        } catch (err: any) {
          const msg = String(err?.message || err);
          if (/ENETUNREACH|ETIMEDOUT|ECONNREFUSED|ECONNRESET/i.test(msg)) {
            errors.push(
              `SMTP(${smtpHost}:${smtpPort}): ${msg}. Note: Free cloud hosts like Render block outbound SMTP ports 465/587; use Resend API Key (verified domain) or connect ${fromEmail} via OAuth.`,
            );
          } else {
            errors.push(`SMTP(${smtpHost}:${smtpPort}): ${msg}`);
          }
        }
      }
    }

    // HTTPS fallback when no central management sender (hello@ OAuth / Resend / reachable SMTP)
    // is configured: send the decision confirmation to the employee's own connected OAuth mailbox
    // with Reply-To: hello@lordsandkingsagro.com so employees still get their Inbox confirmation.
    if (input.allowConnectedRecipientFallback && this.prisma.employeeEmailConnection?.findFirst) {
      try {
        const empConn = input.employeeId
          ? await this.prisma.employeeEmailConnection.findFirst({
              where: { employeeId: input.employeeId, status: 'CONNECTED' },
              orderBy: { connectedAt: 'desc' },
            })
          : await this.prisma.employeeEmailConnection.findFirst({
              where: { normalizedEmail: toEmail, status: 'CONNECTED' },
              orderBy: { connectedAt: 'desc' },
            });

        if (empConn?.id) {
          const { accessToken, email, provider } = await this.connections.getValidAccessToken(
            empConn.id,
          );
          const adapter = this.connections.getAdapter(provider);
          await adapter.sendMessage({
            accessToken,
            authenticatedFrom: email,
            fromDisplayName: `Workora HRMS (${fromEmail})`,
            replyTo: fromEmail,
            to: [toEmail],
            cc: [],
            subject: input.subject,
            html: input.html,
            text: input.text,
          });
          return {
            sent: true,
            fromEmail: email,
            replyToEmail: fromEmail,
            toEmail,
            transport: 'EMPLOYEE_OAUTH',
          };
        }
      } catch (err: any) {
        errors.push(`EmployeeOAuth(${toEmail}): ${err?.message || err}`);
      }
    }

    if (errors.length === 0) {
      return {
        sent: false,
        fromEmail,
        toEmail,
        error: `No outbound sender is configured for ${fromEmail}. Save a Resend API Key (or Hostinger SMTP / OAuth mailbox for ${fromEmail}) under Admin -> Email Integration -> Management Reply Sender.`,
      };
    }

    this.logger.warn(`Management reply to ${toEmail} failed: ${errors.join(' | ')}`);
    return {
      sent: false,
      fromEmail,
      toEmail,
      error: errors.join(' | ').slice(0, 500),
    };
  }
}

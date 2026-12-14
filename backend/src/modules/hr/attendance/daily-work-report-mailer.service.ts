import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { MailService } from '../../../common/mail/mail.service';
import { decrypt } from '../../../utils/crypto.util';
import { isGroupWideUser } from '../../../utils/group-access.util';

export const DEFAULT_DAILY_REPORT_TO = 'hello@lordsandkingsagro.com';
export const DEFAULT_DAILY_REPORT_CC = ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmailList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function validateEmailList(emails: string[]): void {
  for (const addr of emails) {
    if (!EMAIL_REGEX.test(addr)) {
      throw new BadRequestException(`Invalid CC email address: ${addr}`);
    }
  }
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMins(mins?: number | null): string {
  if (!mins || mins <= 0) return '00:00';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

function fmtTimeIst(value?: Date | string | null, timeZone = 'Asia/Kolkata'): string {
  if (!value) return '--';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '--';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function fmtDateLabel(value: Date | string, timeZone = 'Asia/Kolkata'): string {
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

@Injectable()
export class DailyWorkReportMailerService {
  private readonly logger = new Logger(DailyWorkReportMailerService.name);

  constructor(
    private prisma: PrismaService,
    private mail: MailService,
  ) {}

  async resolveRecipients(companyId: string) {
    const integration = await this.prisma.integration.findUnique({
      where: { companyId_provider: { companyId, provider: 'smtp' } },
    });
    const cfg = (integration?.config || {}) as Record<string, any>;
    const to =
      typeof cfg.dailyReportTo === 'string' && cfg.dailyReportTo.trim()
        ? cfg.dailyReportTo.trim()
        : DEFAULT_DAILY_REPORT_TO;
    const cc =
      cfg.dailyReportCc !== undefined && cfg.dailyReportCc !== null
        ? parseEmailList(cfg.dailyReportCc)
        : DEFAULT_DAILY_REPORT_CC;

    const autoSendEnabled = cfg.dailyReportAutoSend !== false;
    return { to, cc, autoSendEnabled };
  }

  async sendForReport(reportId: string, opts?: { isResend?: boolean; ccOverride?: string | string[] }) {
    const report = await this.prisma.dailyWorkReport.findUnique({
      where: { id: reportId },
      include: {
        company: { select: { id: true, name: true, displayName: true, timezone: true } },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            email: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
            contactInfo: { select: { currentPersonalEmail: true } },
            mailConfig: true,
          },
        },
        attendanceLog: {
          select: {
            id: true,
            checkIn: true,
            checkOut: true,
            workedMinutes: true,
            extraMinutes: true,
            checkoutType: true,
            noWorkReason: true,
          },
        },
      },
    });

    if (!report) throw new NotFoundException('Work report not found');

    const { to, cc: companyCc, autoSendEnabled } = await this.resolveRecipients(report.companyId);
    const empMailCfg = report.employee.mailConfig as { customCc?: string | null } | null;
    const cc =
      opts?.ccOverride !== undefined
        ? parseEmailList(opts.ccOverride)
        : empMailCfg?.customCc !== null && empMailCfg?.customCc !== undefined
          ? parseEmailList(empMailCfg.customCc)
          : companyCc;
    const sentToLabel = `To: ${to}${cc.length ? ` | Cc: ${cc.join(', ')}` : ''}`;

    if (!opts?.isResend && !autoSendEnabled) {
      await this.prisma.dailyWorkReport.update({
        where: { id: report.id },
        data: {
          emailStatus: 'SKIPPED',
          emailSentTo: sentToLabel,
          emailError: 'Auto-send disabled by company settings',
        },
      });
      return { status: 'SKIPPED', reason: 'Auto-send disabled' };
    }

    const emp = report.employee;
    const mailCfg = emp.mailConfig;
    const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode;
    const personalEmail = mailCfg?.email || emp.contactInfo?.currentPersonalEmail || emp.email || '';

    const tz = report.company?.timezone || 'Asia/Kolkata';
    const dateLabel = fmtDateLabel(report.date, tz);
    const log = report.attendanceLog;
    const checkInLabel = fmtTimeIst(log?.checkIn, tz);
    const checkOutLabel = fmtTimeIst(log?.checkOut, tz);
    const workedLabel = fmtMins(log?.workedMinutes);
    const extraHoursLabel = log?.extraMinutes ? `${Math.round(log.extraMinutes / 6) / 10}h` : '0h';
    const checkoutType = log?.checkoutType === 'NO_WORK' ? 'No Work' : 'Normal';
    const deptTitle = [emp.department?.name, emp.designation?.title].filter(Boolean).join(' · ') || '—';

    const amendedTag = report.status === 'amended' && !opts?.isResend ? ' (Amended)' : '';
    const subject = `Daily Work Report — ${empName} (${emp.employeeCode}) — ${dateLabel}${amendedTag}`;

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; max-width: 640px;">
        <h2 style="margin: 0 0 8px 0; font-size: 18px; color: #064e3b;">Daily Work Report — ${escapeHtml(dateLabel)}</h2>
        <p style="margin: 0 0 16px 0; font-size: 13px; color: #475569;">
          Submitted by <b>${escapeHtml(empName)}</b> (${escapeHtml(emp.employeeCode)}) · ${escapeHtml(deptTitle)}
          ${personalEmail ? `<br/>From Personal Email: <a href="mailto:${escapeHtml(personalEmail)}">${escapeHtml(personalEmail)}</a>` : ''}
        </p>
        <table style="border-collapse: collapse; width: 100%; margin-bottom: 16px; font-size: 12px;">
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><b>Check In</b><br/>${escapeHtml(checkInLabel)}</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><b>Check Out</b><br/>${escapeHtml(checkOutLabel)}</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><b>Worked / Extra</b><br/>${escapeHtml(workedLabel)} (${escapeHtml(extraHoursLabel)})</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><b>Checkout Type</b><br/>${escapeHtml(checkoutType)}</td>
          </tr>
        </table>
        <div style="padding: 14px 16px; border: 1px solid #cbd5e1; border-radius: 8px; background: #ffffff; white-space: pre-wrap; font-size: 13px; line-height: 1.55;">
          ${escapeHtml(report.content)}
        </div>
        ${
          log?.noWorkReason
            ? `<p style="margin-top: 12px; font-size: 12px; color: #b45309;"><b>No-Work Reason:</b> ${escapeHtml(log.noWorkReason)}</p>`
            : ''
        }
        <p style="margin-top: 16px; font-size: 11px; color: #94a3b8;">
          Sent automatically at checkout via Workora HRMS.
        </p>
      </div>
    `;

    const text = [
      `Daily Work Report — ${dateLabel}`,
      `Employee: ${empName} (${emp.employeeCode}) | ${deptTitle}`,
      personalEmail ? `From: ${personalEmail}` : '',
      `Check In: ${checkInLabel} | Check Out: ${checkOutLabel} | Worked: ${workedLabel} | Extra: ${extraHoursLabel} | Type: ${checkoutType}`,
      '',
      report.content,
      log?.noWorkReason ? `\nNo-Work Reason: ${log.noWorkReason}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    if (mailCfg?.isConnected && mailCfg.smtpPassEncrypted) {
      const pass = decrypt(mailCfg.smtpPassEncrypted);
      if (!pass) {
        const msg = 'Saved personal SMTP password could not be decrypted. Please reconnect your email.';
        await this.prisma.dailyWorkReport.update({
          where: { id: report.id },
          data: { emailStatus: 'FAILED', emailSentFrom: mailCfg.email, emailSentTo: sentToLabel, emailError: msg },
        });
        return { status: 'FAILED', error: msg };
      }

      try {
        await this.mail.sendWithConfig(
          {
            host: mailCfg.smtpHost,
            port: mailCfg.smtpPort,
            secure: mailCfg.smtpSecure,
            user: mailCfg.email,
            pass,
          },
          {
            from: `"${empName}" <${mailCfg.email}>`,
            to,
            cc,
            replyTo: mailCfg.email,
            subject,
            html,
            text,
          },
        );

        await Promise.all([
          this.prisma.dailyWorkReport.update({
            where: { id: report.id },
            data: {
              emailStatus: 'SENT',
              emailSentFrom: mailCfg.email,
              emailSentTo: sentToLabel,
              emailSentAt: new Date(),
              emailError: null,
            },
          }),
          this.prisma.employeeMailConfig.update({
            where: { id: mailCfg.id },
            data: { lastError: null, lastVerifiedAt: new Date() },
          }),
        ]);
        return { status: 'SENT', from: mailCfg.email, to, cc };
      } catch (err: any) {
        const msg = String(err?.message || 'SMTP send failed');
        this.logger.warn(`Failed sending report ${report.id} from ${mailCfg.email}: ${msg}`);
        await Promise.all([
          this.prisma.dailyWorkReport.update({
            where: { id: report.id },
            data: {
              emailStatus: 'FAILED',
              emailSentFrom: mailCfg.email,
              emailSentTo: sentToLabel,
              emailError: msg,
            },
          }),
          this.prisma.employeeMailConfig.update({
            where: { id: mailCfg.id },
            data: { lastError: msg },
          }),
        ]);
        if (opts?.isResend) throw new BadRequestException(`Email failed: ${msg}`);
        return { status: 'FAILED', error: msg };
      }
    }

    // Fallback: company-configured SMTP (env or default) with Reply-To = employee personal email
    if (this.mail.isConfigured()) {
      try {
        await this.mail.send({
          to,
          cc,
          ...(personalEmail ? { replyTo: personalEmail } : {}),
          subject,
          html,
          text,
        });
        await this.prisma.dailyWorkReport.update({
          where: { id: report.id },
          data: {
            emailStatus: 'SENT',
            emailSentFrom: personalEmail || process.env.SMTP_FROM || 'system',
            emailSentTo: sentToLabel,
            emailSentAt: new Date(),
            emailError: null,
          },
        });
        return { status: 'SENT', from: personalEmail || 'system', to, cc };
      } catch (err: any) {
        const msg = String(err?.message || 'Fallback SMTP send failed');
        await this.prisma.dailyWorkReport.update({
          where: { id: report.id },
          data: {
            emailStatus: 'FAILED',
            emailSentFrom: personalEmail || null,
            emailSentTo: sentToLabel,
            emailError: msg,
          },
        });
        if (opts?.isResend) throw new BadRequestException(`Email failed: ${msg}`);
        return { status: 'FAILED', error: msg };
      }
    }

    const msg = 'Personal mail is not connected';
    await this.prisma.dailyWorkReport.update({
      where: { id: report.id },
      data: {
        emailStatus: 'SKIPPED',
        emailSentFrom: personalEmail || null,
        emailSentTo: sentToLabel,
        emailError: msg,
      },
    });
    if (opts?.isResend) {
      throw new BadRequestException('Please connect your personal email first in My Profile or Daily Work Reports.');
    }
    return { status: 'SKIPPED', error: msg };
  }

  /** Resend a work report email with ownership / admin authorization check. */
  async resendForUser(companyId: string, reportId: string, userId: string, ccOverride?: string | string[]) {
    const report = await this.prisma.dailyWorkReport.findUnique({
      where: { id: reportId },
      select: { id: true, companyId: true, employeeId: true },
    });
    if (!report) throw new NotFoundException('Work report not found');

    const groupWide = await isGroupWideUser(this.prisma, userId);
    if (!groupWide && report.companyId !== companyId) {
      throw new ForbiddenException('Work report does not belong to this company');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        employeeId: true,
        isSuperAdmin: true,
        role: { include: { permissions: true } },
      },
    });
    const isOwner = Boolean(user?.employeeId && user.employeeId === report.employeeId);
    const hasAttendancePrivilege = Boolean(
      user?.isSuperAdmin ||
        groupWide ||
        user?.role?.permissions?.some(
          (p) => p.module === 'attendance' && (p.action === 'view' || p.action === 'edit'),
        ),
    );
    if (!isOwner && !hasAttendancePrivilege) {
      throw new ForbiddenException('You are not allowed to resend this work report email');
    }

    if (ccOverride !== undefined) {
      validateEmailList(parseEmailList(ccOverride));
    }
    return this.sendForReport(report.id, { isResend: true, ccOverride });
  }
}

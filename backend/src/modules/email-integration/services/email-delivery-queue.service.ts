import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { isGroupWideUser } from '../../../utils/group-access.util';
import {
  FIXED_PRIMARY_TO_EMAIL,
} from '../email-integration.config';
import { EmailProviderError } from '../adapters/email-provider.adapter';
import { EmailConnectionService } from './email-connection.service';
import { DailyReportSnapshotService } from './daily-report-snapshot.service';
import {
  DailyCheckoutReportSnapshotData,
  renderDailyReportEmail,
} from '../templates/daily-report-email.template';

const MAX_DELIVERY_ATTEMPTS = 5;

function computeBackoffMs(attempt: number): number {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 10_000);
  return base + jitter;
}

@Injectable()
export class EmailDeliveryQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(EmailDeliveryQueueService.name);
  private processing = false;
  private shuttingDown = false;

  constructor(
    private prisma: PrismaService,
    private connections: EmailConnectionService,
    private snapshots: DailyReportSnapshotService,
    @Optional() private notifications?: NotificationsService,
  ) {}

  onModuleDestroy() {
    this.shuttingDown = true;
  }

  /**
   * Called strictly AFTER checkout transaction commits.
   * Never throws into the checkout caller and never opens provider HTTP connections inline.
   */
  async enqueueCheckoutReport(params: {
    attendanceLogId: string;
    remarksOverride?: string;
    pendingWorkOverride?: string;
  }) {
    const report = await this.snapshots.createOrGetCheckoutSnapshot({
      attendanceLogId: params.attendanceLogId,
      remarksOverride: params.remarksOverride,
      pendingWorkOverride: params.pendingWorkOverride,
      reportVersion: 1,
    });

    const snapshot = report.reportSnapshot as unknown as DailyCheckoutReportSnapshotData;
    const [conn, recipients] = await Promise.all([
      this.prisma.employeeEmailConnection.findUnique({ where: { employeeId: report.employeeId } }),
      this.connections.resolveRecipientsForEmployee(report.employeeId, report.companyId),
    ]);

    const idempotencyKey = `report:${report.id}:conn:${conn?.id || 'none'}:v${report.reportVersion}`;
    const existing = await this.prisma.emailDeliveryLog.findUnique({ where: { idempotencyKey } });
    if (existing) return existing;

    const { subject } = renderDailyReportEmail(snapshot, {
      authenticatedSender: conn?.normalizedEmail || '',
    });

    if (!recipients.autoSendEnabled) {
      return this.prisma.emailDeliveryLog.create({
        data: {
          reportId: report.id,
          employeeId: report.employeeId,
          companyId: report.companyId,
          connectionId: conn?.id || null,
          provider: conn?.provider || 'NONE',
          authenticatedSender: conn?.normalizedEmail || null,
          toRecipients: recipients.to.join(', '),
          ccRecipients: recipients.cc.join(', '),
          subject,
          idempotencyKey,
          status: 'SKIPPED',
          safeErrorMessage: 'Automatic checkout report emails are disabled by settings.',
        },
      });
    }

    if (!conn || conn.status !== 'CONNECTED' || !conn.normalizedEmail) {
      const skipped = await this.prisma.emailDeliveryLog.create({
        data: {
          reportId: report.id,
          employeeId: report.employeeId,
          companyId: report.companyId,
          connectionId: conn?.id || null,
          provider: conn?.provider || 'NONE',
          authenticatedSender: conn?.normalizedEmail || null,
          toRecipients: recipients.to.join(', '),
          ccRecipients: recipients.cc.join(', '),
          subject,
          idempotencyKey,
          status: 'SKIPPED',
          safeErrorMessage:
            conn?.status === 'REAUTH_REQUIRED'
              ? 'Mailbox reauthorization required before automatic reports can send.'
              : 'Personal mailbox is not connected. Connect Gmail or Outlook in Settings -> Email Integration.',
        },
      });

      await this.notifyConnectMailbox(report.companyId, report.employeeId, conn?.status || 'NOT_CONNECTED');
      return skipped;
    }

    const queued = await this.prisma.emailDeliveryLog.create({
      data: {
        reportId: report.id,
        employeeId: report.employeeId,
        companyId: report.companyId,
        connectionId: conn.id,
        provider: conn.provider,
        authenticatedSender: conn.normalizedEmail,
        toRecipients: recipients.to.join(', '),
        ccRecipients: recipients.cc.join(', '),
        subject,
        idempotencyKey,
        status: 'PENDING',
        nextRetryAt: new Date(),
      },
    });

    setImmediate(() => {
      if (!this.shuttingDown) {
        void this.processDeliveryJob(queued.id).catch(() => undefined);
      }
    });

    return queued;
  }

  private async notifyConnectMailbox(companyId: string, employeeId: string, status: string) {
    if (!this.notifications) return;
    try {
      await this.notifications.create({
        companyId,
        type: 'EMAIL_INTEGRATION_ACTION_REQUIRED',
        title: status === 'REAUTH_REQUIRED' ? 'Reconnect Personal Email' : 'Connect Personal Email',
        message:
          status === 'REAUTH_REQUIRED'
            ? 'Your Gmail/Outlook authorization expired. Reconnect your mailbox in Settings -> Email Integration to send daily checkout reports.'
            : 'Your checkout completed, but your Daily Work Report could not be emailed because no personal mailbox is connected.',
        priority: 'normal',
        audience: 'PERSONAL',
        recipientEmployeeId: employeeId,
        referenceType: 'EMPLOYEE_EMAIL_CONNECTION',
        referenceId: employeeId,
      });
    } catch {
      // Never fail checkout notifications
    }
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async drainQueue() {
    if (this.shuttingDown || this.processing) return;
    this.processing = true;
    try {
      const now = new Date();
      const due = await this.prisma.emailDeliveryLog.findMany({
        where: {
          status: { in: ['PENDING', 'RETRYING'] },
          OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
        },
        orderBy: { createdAt: 'asc' },
        take: 10,
        select: { id: true },
      });

      for (const job of due) {
        if (this.shuttingDown) break;
        await this.processDeliveryJob(job.id);
      }
    } catch (err: any) {
      this.logger.warn(`Delivery queue poll error: ${err?.message || err}`);
    } finally {
      this.processing = false;
    }
  }

  async processDeliveryJob(deliveryId: string) {
    if (this.shuttingDown) return null;

    const claimed = await this.prisma.emailDeliveryLog.updateMany({
      where: { id: deliveryId, status: { in: ['PENDING', 'RETRYING'] } },
      data: { status: 'PROCESSING', attemptCount: { increment: 1 } },
    });
    if (claimed.count === 0) return null;

    const job = await this.prisma.emailDeliveryLog.findUnique({
      where: { id: deliveryId },
      include: { report: true, connection: true },
    });
    if (!job || !job.report || !job.connectionId) {
      await this.prisma.emailDeliveryLog.updateMany({
        where: { id: deliveryId },
        data: { status: 'CANCELLED', safeErrorMessage: 'Missing report snapshot or mailbox connection' },
      });
      return null;
    }

    const to = job.toRecipients
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cc = job.ccRecipients
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const { accessToken, email, provider } = await this.connections.getValidAccessToken(job.connectionId);
      const snapshot = job.report.reportSnapshot as unknown as DailyCheckoutReportSnapshotData;
      const rendered = renderDailyReportEmail(snapshot, {
        authenticatedSender: email,
        isTest: job.isTest,
      });

      const adapter = this.connections.getAdapter(provider);
      const sendRes = await adapter.sendMessage({
        accessToken,
        authenticatedFrom: email,
        fromDisplayName: snapshot.employee.name,
        to,
        cc,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });

      const now = new Date();
      await this.prisma.$transaction([
        this.prisma.emailDeliveryLog.update({
          where: { id: job.id },
          data: {
            status: sendRes.deliveryStage,
            authenticatedSender: email,
            provider,
            providerMessageId: sendRes.providerMessageId,
            acceptedAt: now,
            sentAt: sendRes.deliveryStage === 'SENT' ? now : null,
            nextRetryAt: null,
            lastErrorCode: null,
            safeErrorMessage: null,
          },
        }),
        this.prisma.employeeEmailConnection.update({
          where: { id: job.connectionId },
          data: { lastUsedAt: now },
        }),
      ]);

      return { id: job.id, status: sendRes.deliveryStage };
    } catch (err: any) {
      const code = err instanceof EmailProviderError ? err.code : 'SEND_FAILED';
      const kind = err instanceof EmailProviderError ? err.kind : 'RETRYABLE';
      const safeMsg = String(err?.message || 'Delivery failed').slice(0, 500);
      const canRetry =
        (kind === 'RETRYABLE' || kind === 'RATE_LIMITED') && job.attemptCount < MAX_DELIVERY_ATTEMPTS;

      const nextStatus = canRetry ? 'RETRYING' : 'FAILED';
      const nextRetryAt = canRetry ? new Date(Date.now() + computeBackoffMs(job.attemptCount)) : null;

      await this.prisma.emailDeliveryLog.update({
        where: { id: job.id },
        data: {
          status: nextStatus,
          nextRetryAt,
          lastErrorCode: code.slice(0, 120),
          safeErrorMessage: safeMsg,
        },
      });

      this.logger.warn(
        `Email delivery ${job.id} (${nextStatus}, attempt ${job.attemptCount}/${MAX_DELIVERY_ATTEMPTS}): ${code}`,
      );
      return { id: job.id, status: nextStatus, code };
    }
  }

  async sendTestEmail(userId: string) {
    const ctx = await this.connections.resolveEmployeeContext(userId);
    const conn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: ctx.employee.id },
    });
    if (!conn || conn.status !== 'CONNECTED' || !conn.normalizedEmail) {
      throw new BadRequestException('Please connect your Gmail or Outlook mailbox first.');
    }

    let accessToken: string;
    let email: string;
    let provider: 'GMAIL' | 'MICROSOFT';
    try {
      const tokenBundle = await this.connections.getValidAccessToken(conn.id);
      accessToken = tokenBundle.accessToken;
      email = tokenBundle.email;
      provider = tokenBundle.provider;
    } catch (err: any) {
      throw new BadRequestException(
        err?.message || 'Unable to refresh mailbox OAuth token. Please reconnect Gmail or Outlook.',
      );
    }
    const snapshot = this.snapshots.buildSyntheticTestSnapshot(ctx.employee);
    const rendered = renderDailyReportEmail(snapshot, {
      authenticatedSender: email,
      isTest: true,
    });
    const to = [FIXED_PRIMARY_TO_EMAIL];
    const idempotencyKey = `test:${ctx.employee.id}:${Date.now()}`;

    try {
      const adapter = this.connections.getAdapter(provider);
      const res = await adapter.sendMessage({
        accessToken,
        authenticatedFrom: email,
        fromDisplayName: snapshot.employee.name,
        to,
        cc: [],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });

      const now = new Date();
      const [log] = await this.prisma.$transaction([
        this.prisma.emailDeliveryLog.create({
          data: {
            reportId: null,
            employeeId: ctx.employee.id,
            companyId: ctx.companyId,
            connectionId: conn.id,
            provider,
            authenticatedSender: email,
            toRecipients: to.join(', '),
            ccRecipients: '',
            subject: rendered.subject,
            providerMessageId: res.providerMessageId,
            idempotencyKey,
            status: res.deliveryStage,
            attemptCount: 1,
            isTest: true,
            acceptedAt: now,
            sentAt: res.deliveryStage === 'SENT' ? now : null,
          },
        }),
        this.prisma.employeeEmailConnection.update({
          where: { id: conn.id },
          data: { lastUsedAt: now },
        }),
        this.prisma.emailAuditLog.create({
          data: {
            actorId: userId,
            companyId: ctx.companyId,
            employeeId: ctx.employee.id,
            action: 'TEST_EMAIL_SENT',
            metadata: { provider, to: to[0], stage: res.deliveryStage },
          },
        }),
      ]);

      return {
        sent: true,
        status: res.deliveryStage,
        from: email,
        to: to[0],
        deliveryLogId: log.id,
      };
    } catch (err: any) {
      const code = err instanceof EmailProviderError ? err.code : 'TEST_EMAIL_FAILED';
      const safeMsg = String(err?.message || 'Failed to send test email').slice(0, 500);
      await this.prisma.emailDeliveryLog.create({
        data: {
          reportId: null,
          employeeId: ctx.employee.id,
          companyId: ctx.companyId,
          connectionId: conn.id,
          provider: conn.provider,
          authenticatedSender: conn.normalizedEmail,
          toRecipients: to.join(', '),
          ccRecipients: '',
          subject: rendered.subject,
          idempotencyKey,
          status: 'FAILED',
          attemptCount: 1,
          isTest: true,
          lastErrorCode: code.slice(0, 120),
          safeErrorMessage: safeMsg,
        },
      });
      throw new BadRequestException(`Test email failed: ${safeMsg}`);
    }
  }

  async listMyDailyReports(userId: string, page = 1, pageSize = 20) {
    const ctx = await this.connections.resolveEmployeeContext(userId);
    const take = Math.min(100, Math.max(1, pageSize));
    const skip = (Math.max(1, page) - 1) * take;

    const [items, total] = await Promise.all([
      this.prisma.dailyCheckoutReport.findMany({
        where: { employeeId: ctx.employee.id },
        include: {
          deliveryLogs: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: [{ attendanceDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
      }),
      this.prisma.dailyCheckoutReport.count({ where: { employeeId: ctx.employee.id } }),
    ]);

    return { items, total, page: Math.max(1, page), pageSize: take };
  }

  async getMyDailyReportDetail(userId: string, reportId: string) {
    const ctx = await this.connections.resolveEmployeeContext(userId);
    const report = await this.prisma.dailyCheckoutReport.findUnique({
      where: { id: reportId },
      include: { deliveryLogs: { orderBy: { createdAt: 'desc' } } },
    });
    if (!report) throw new NotFoundException('Daily report not found');
    if (report.employeeId !== ctx.employee.id) {
      throw new ForbiddenException('Cannot access another employee’s daily report');
    }
    return report;
  }

  async retryReportForEmployee(userId: string, reportId: string) {
    const ctx = await this.connections.resolveEmployeeContext(userId);
    const report = await this.prisma.dailyCheckoutReport.findUnique({
      where: { id: reportId },
      include: { deliveryLogs: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!report) throw new NotFoundException('Daily report not found');
    if (report.employeeId !== ctx.employee.id) {
      throw new ForbiddenException('Cannot retry another employee’s report');
    }

    const latest = report.deliveryLogs[0];
    if (latest && ['SENT', 'ACCEPTED_BY_PROVIDER', 'DELIVERY_CONFIRMED'].includes(latest.status)) {
      throw new BadRequestException('This report email was already sent/accepted by the provider.');
    }

    return this.requeueDelivery(report.id, ctx.employee.id, ctx.companyId, userId, latest?.id);
  }

  async retryDeliveryLogForAdmin(companyId: string, actorId: string, deliveryLogId: string) {
    const groupWide = await isGroupWideUser(this.prisma, actorId);
    const log = await this.prisma.emailDeliveryLog.findUnique({ where: { id: deliveryLogId } });
    if (!log) throw new NotFoundException('Delivery log not found');
    if (!groupWide && log.companyId !== companyId) {
      throw new ForbiddenException('Delivery log belongs to another company');
    }
    if (!log.reportId) {
      throw new BadRequestException('Test email logs cannot be re-queued as report deliveries');
    }
    if (['SENT', 'ACCEPTED_BY_PROVIDER', 'DELIVERY_CONFIRMED'].includes(log.status)) {
      throw new BadRequestException('This delivery was already sent/accepted by the provider.');
    }

    return this.requeueDelivery(log.reportId, log.employeeId, log.companyId, actorId, log.id);
  }

  private async requeueDelivery(
    reportId: string,
    employeeId: string,
    companyId: string,
    actorId: string,
    existingLogId?: string,
  ) {
    const conn = await this.prisma.employeeEmailConnection.findUnique({ where: { employeeId } });
    if (!conn || conn.status !== 'CONNECTED' || !conn.normalizedEmail) {
      throw new BadRequestException('Employee mailbox is not connected. Reconnect Gmail or Outlook before retrying.');
    }
    const recipients = await this.connections.resolveRecipientsForEmployee(employeeId, companyId);

    const logId = existingLogId;
    let targetLog;
    if (logId) {
      targetLog = await this.prisma.emailDeliveryLog.update({
        where: { id: logId },
        data: {
          connectionId: conn.id,
          provider: conn.provider,
          authenticatedSender: conn.normalizedEmail,
          toRecipients: recipients.to.join(', '),
          ccRecipients: recipients.cc.join(', '),
          status: 'PENDING',
          attemptCount: 0,
          nextRetryAt: new Date(),
          lastErrorCode: null,
          safeErrorMessage: null,
        },
      });
    } else {
      const report = await this.prisma.dailyCheckoutReport.findUniqueOrThrow({ where: { id: reportId } });
      const snapshot = report.reportSnapshot as unknown as DailyCheckoutReportSnapshotData;
      const { subject } = renderDailyReportEmail(snapshot, { authenticatedSender: conn.normalizedEmail });
      targetLog = await this.prisma.emailDeliveryLog.create({
        data: {
          reportId,
          employeeId,
          companyId,
          connectionId: conn.id,
          provider: conn.provider,
          authenticatedSender: conn.normalizedEmail,
          toRecipients: recipients.to.join(', '),
          ccRecipients: recipients.cc.join(', '),
          subject,
          idempotencyKey: `report:${reportId}:conn:${conn.id}:retry:${Date.now()}`,
          status: 'PENDING',
          nextRetryAt: new Date(),
        },
      });
    }

    await this.prisma.emailAuditLog.create({
      data: {
        actorId,
        companyId,
        employeeId,
        action: 'DELIVERY_MANUAL_RETRY',
        metadata: { deliveryLogId: targetLog.id, reportId },
      },
    });

    const result = await this.processDeliveryJob(targetLog.id);
    return this.prisma.emailDeliveryLog.findUnique({ where: { id: targetLog.id } }) || result;
  }

  async listDeliveryLogsForAdmin(
    companyId: string,
    actorId: string,
    query: { status?: string; employeeId?: string; page?: number; pageSize?: number } = {},
  ) {
    const groupWide = await isGroupWideUser(this.prisma, actorId);
    const take = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const page = Math.max(1, Number(query.page) || 1);
    const skip = (page - 1) * take;

    const where: any = {
      ...(groupWide ? {} : { companyId }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.emailDeliveryLog.findMany({
        where,
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.emailDeliveryLog.count({ where }),
    ]);

    return { items, total, page, pageSize: take };
  }

  async listConnectionsForAdmin(
    companyId: string,
    actorId: string,
    query: { status?: string; page?: number; pageSize?: number } = {},
  ) {
    const groupWide = await isGroupWideUser(this.prisma, actorId);
    const take = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const page = Math.max(1, Number(query.page) || 1);
    const skip = (page - 1) * take;

    const where: any = {
      ...(groupWide ? {} : { companyId }),
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.employeeEmailConnection.findMany({
        where,
        select: {
          id: true,
          employeeId: true,
          companyId: true,
          provider: true,
          normalizedEmail: true,
          status: true,
          grantedScopes: true,
          connectedAt: true,
          lastUsedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
          disconnectedAt: true,
          updatedAt: true,
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
              department: { select: { name: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.employeeEmailConnection.count({ where }),
    ]);

    return { items, total, page, pageSize: take };
  }
}

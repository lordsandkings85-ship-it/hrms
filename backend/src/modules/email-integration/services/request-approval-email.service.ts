import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { isGroupWideUser } from '../../../utils/group-access.util';
import {
  deriveBackendCallbackUri,
  FIXED_PRIMARY_TO_EMAIL,
  getFrontendRedirectBase,
} from '../email-integration.config';
import { EmailProviderError } from '../adapters/email-provider.adapter';
import { EmailConnectionService } from './email-connection.service';
import { TokenCryptoService } from './token-crypto.service';
import {
  ApprovalActionRegistryService,
  ApprovalRequestDetailItem,
  ApprovalRequestSummary,
  ApprovalRequestType,
} from './approval-action-registry.service';
import {
  renderRequestApprovalEmail,
  RequestApprovalEmailPayload,
} from '../templates/request-approval-email.template';
import { renderRequestDecisionReplyEmail } from '../templates/request-decision-reply-email.template';
import {
  ManagementReplyMailerService,
  ManagementSendResult,
} from './management-reply-mailer.service';

const MAX_DISPATCH_ATTEMPTS = 5;
const ACTION_TOKEN_TTL_DAYS = 14;
const TOKEN_HASH_CONTEXT = 'email-approval-action';

function computeBackoffMs(attempt: number): number {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 10_000);
  return base + jitter;
}

function deriveBackendBaseUrl(): string {
  // Reuse the same production/local URL logic as OAuth callback URL derivation.
  const sample = deriveBackendCallbackUri('GMAIL');
  return sample.replace(/\/api\/v1\/email-integration\/gmail\/callback$/, '');
}

@Injectable()
export class RequestApprovalEmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RequestApprovalEmailService.name);
  private processing = false;
  private shuttingDown = false;
  private readonly activeConfirmKeys = new Set<string>();

  constructor(
    private prisma: PrismaService,
    private connections: EmailConnectionService,
    private cryptoSvc: TokenCryptoService,
    private registry: ApprovalActionRegistryService,
    @Optional() private notifications?: NotificationsService,
    @Optional() private managementReply?: ManagementReplyMailerService,
  ) {}

  onModuleInit() {
    this.registry.register('TEST_LEAVE', {
      getSummary: async (dispatchId) => {
        const dispatch = await this.prisma.approvalEmailDispatch.findUnique({
          where: { id: dispatchId },
        });
        if (!dispatch) return null;
        const rawSnap = dispatch.payloadSnapshot;
        const parsedSnap =
          typeof rawSnap === 'string'
            ? (JSON.parse(rawSnap) as Record<string, any>)
            : ((rawSnap || {}) as Record<string, any>);
        const snap = parsedSnap as unknown as RequestApprovalEmailPayload & {
          testDecisionStatus?: string;
        };
        return {
          requestType: 'TEST_LEAVE',
          requestId: dispatch.id,
          companyId: dispatch.companyId,
          employeeId: dispatch.employeeId,
          employeeName: snap.employeeName || 'Employee',
          employeeCode: snap.employeeCode || null,
          department: snap.department || null,
          companyName: snap.companyName || null,
          status: snap.testDecisionStatus || 'pending',
          title: snap.title || '[TEST] Leave Request',
          summaryLine: snap.summaryLine || '[TEST] Leave Request',
          details: Array.isArray(snap.details) ? snap.details : [],
          reason: snap.reason || null,
        };
      },
      approve: async (dispatchId) => {
        const dispatch = await this.prisma.approvalEmailDispatch.findUnique({
          where: { id: dispatchId },
        });
        if (!dispatch) return null;
        const rawSnap = dispatch.payloadSnapshot;
        const snap =
          typeof rawSnap === 'string'
            ? (JSON.parse(rawSnap) as Record<string, any>)
            : ((rawSnap || {}) as Record<string, any>);
        await this.prisma.approvalEmailDispatch.update({
          where: { id: dispatchId },
          data: {
            payloadSnapshot: {
              ...snap,
              testDecisionStatus: 'approved',
            },
          },
        });
        return { id: dispatchId, status: 'approved', testPreview: true };
      },
      reject: async (dispatchId, _companyId, _approverId, reason) => {
        const dispatch = await this.prisma.approvalEmailDispatch.findUnique({
          where: { id: dispatchId },
        });
        if (!dispatch) return null;
        const rawSnap = dispatch.payloadSnapshot;
        const snap =
          typeof rawSnap === 'string'
            ? (JSON.parse(rawSnap) as Record<string, any>)
            : ((rawSnap || {}) as Record<string, any>);
        await this.prisma.approvalEmailDispatch.update({
          where: { id: dispatchId },
          data: {
            payloadSnapshot: {
              ...snap,
              testDecisionStatus: 'rejected',
              testRejectReason: reason,
            },
          },
        });
        return { id: dispatchId, status: 'rejected', testPreview: true };
      },
    });
  }

  onModuleDestroy() {
    this.shuttingDown = true;
  }

  /**
   * Non-blocking entry point invoked after an employee request is persisted.
   * Never throws into the caller's request-creation transaction or response.
   */
  async enqueueApprovalRequest(params: {
    companyId: string;
    employeeId: string;
    requestType: ApprovalRequestType;
    requestId: string;
    title: string;
    summaryLine: string;
    details: ApprovalRequestDetailItem[];
    reason?: string | null;
  }) {
    try {
      const [employee, conn, recipients] = await Promise.all([
        this.prisma.employee.findUnique({
          where: { id: params.employeeId },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            company: { select: { id: true, name: true, displayName: true } },
          },
        }),
        this.prisma.employeeEmailConnection.findUnique({
          where: { employeeId: params.employeeId },
        }),
        this.connections.resolveRecipientsForEmployee(params.employeeId, params.companyId),
      ]);

      if (!employee) return null;

      const employeeName =
        `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || 'Employee';
      const companyName =
        employee.company?.displayName || employee.company?.name || 'Lords & Kings Group';

      const payload: RequestApprovalEmailPayload = {
        requestType: params.requestType,
        requestId: params.requestId,
        title: params.title,
        summaryLine: params.summaryLine,
        employeeName,
        employeeCode: employee.employeeCode,
        department: employee.department?.name || null,
        companyName,
        submittedAtIso: new Date().toISOString(),
        details: params.details,
        reason: params.reason || null,
      };

      const idempotencyKey = `req:${params.requestType}:${params.requestId}:conn:${conn?.id || 'none'}`;
      const existing = await this.prisma.approvalEmailDispatch.findUnique({
        where: { idempotencyKey },
      });
      if (existing) return existing;

      const { subject } = renderRequestApprovalEmail(payload, {
        authenticatedSender: conn?.normalizedEmail || '',
        approveUrl: 'https://placeholder.local/approve',
        rejectUrl: 'https://placeholder.local/reject',
        primaryToEmail: recipients.to[0] || FIXED_PRIMARY_TO_EMAIL,
      });

      const approvalEmailsEnabled =
        (recipients.settings as any).sendRequestApprovalEmails !== false;

      if (!approvalEmailsEnabled) {
        return this.prisma.approvalEmailDispatch.create({
          data: {
            companyId: params.companyId,
            employeeId: params.employeeId,
            requestType: params.requestType,
            requestId: params.requestId,
            connectionId: conn?.id || null,
            provider: conn?.provider || 'NONE',
            authenticatedSender: conn?.normalizedEmail || null,
            toRecipients: recipients.to.join(', '),
            ccRecipients: recipients.cc.join(', '),
            subject: subject.slice(0, 190),
            payloadSnapshot: payload as any,
            idempotencyKey,
            status: 'SKIPPED',
            safeErrorMessage: 'Request approval emails are disabled by Admin Email Integration policy.',
          },
        });
      }

      if (!conn || conn.status !== 'CONNECTED' || !conn.normalizedEmail) {
        const skipped = await this.prisma.approvalEmailDispatch.create({
          data: {
            companyId: params.companyId,
            employeeId: params.employeeId,
            requestType: params.requestType,
            requestId: params.requestId,
            connectionId: conn?.id || null,
            provider: conn?.provider || 'NONE',
            authenticatedSender: conn?.normalizedEmail || null,
            toRecipients: recipients.to.join(', '),
            ccRecipients: recipients.cc.join(', '),
            subject: subject.slice(0, 190),
            payloadSnapshot: payload as any,
            idempotencyKey,
            status: 'SKIPPED',
            safeErrorMessage:
              conn?.status === 'REAUTH_REQUIRED'
                ? 'Personal mailbox authorization expired. Reconnect Gmail/Outlook to notify management by email.'
                : 'Personal mailbox is not connected. Request created in HRMS without email notification.',
          },
        });

        await this.notifyConnectMailbox(
          params.companyId,
          params.employeeId,
          params.requestType,
          conn?.status || 'NOT_CONNECTED',
        );
        return skipped;
      }

      const queued = await this.prisma.approvalEmailDispatch.create({
        data: {
          companyId: params.companyId,
          employeeId: params.employeeId,
          requestType: params.requestType,
          requestId: params.requestId,
          connectionId: conn.id,
          provider: conn.provider,
          authenticatedSender: conn.normalizedEmail,
          toRecipients: recipients.to.join(', '),
          ccRecipients: recipients.cc.join(', '),
          subject: subject.slice(0, 190),
          payloadSnapshot: payload as any,
          idempotencyKey,
          status: 'PENDING',
          nextRetryAt: new Date(),
        },
      });

      setImmediate(() => {
        if (!this.shuttingDown) {
          void this.processDispatchJob(queued.id).catch(() => undefined);
        }
      });

      return queued;
    } catch (err: any) {
      this.logger.warn(
        `Failed to enqueue ${params.requestType} email for ${params.requestId}: ${err?.message || err}`,
      );
      return null;
    }
  }

  private async notifyConnectMailbox(
    companyId: string,
    employeeId: string,
    requestType: ApprovalRequestType,
    status: string,
  ) {
    if (!this.notifications) return;
    try {
      await this.notifications.create({
        companyId,
        type: 'EMAIL_INTEGRATION_ACTION_REQUIRED',
        title:
          status === 'REAUTH_REQUIRED'
            ? 'Reconnect Personal Email'
            : 'Connect Personal Email to Notify Management',
        message: `Your ${requestType.toLowerCase().replace('_', ' ')} request was submitted in HRMS, but could not be emailed to ${FIXED_PRIMARY_TO_EMAIL} because your Gmail/Outlook is not connected.`,
        priority: 'normal',
        audience: 'PERSONAL',
        recipientEmployeeId: employeeId,
        referenceType: 'EMPLOYEE_EMAIL_CONNECTION',
        referenceId: employeeId,
      });
    } catch {
      // Never block notifications
    }
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async drainQueue() {
    if (this.shuttingDown || this.processing) return;
    this.processing = true;
    try {
      const now = new Date();
      const due = await this.prisma.approvalEmailDispatch.findMany({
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
        await this.processDispatchJob(job.id);
      }
    } catch (err: any) {
      this.logger.warn(`Approval email queue poll error: ${err?.message || err}`);
    } finally {
      this.processing = false;
    }
  }

  async processDispatchJob(dispatchId: string) {
    if (this.shuttingDown) return null;

    const claimed = await this.prisma.approvalEmailDispatch.updateMany({
      where: { id: dispatchId, status: { in: ['PENDING', 'RETRYING'] } },
      data: { status: 'PROCESSING', attemptCount: { increment: 1 } },
    });
    if (claimed.count === 0) return null;

    const job = await this.prisma.approvalEmailDispatch.findUnique({
      where: { id: dispatchId },
    });
    if (!job || !job.connectionId) {
      await this.prisma.approvalEmailDispatch.updateMany({
        where: { id: dispatchId },
        data: { status: 'CANCELLED', safeErrorMessage: 'Missing mailbox connection' },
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
      const { accessToken, email, provider } = await this.connections.getValidAccessToken(
        job.connectionId,
      );
      const payload = job.payloadSnapshot as unknown as RequestApprovalEmailPayload;

      // Fresh opaque single-use tokens generated only on actual delivery attempt;
      // invalidate any stale tokens from an aborted retry attempt first.
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ACTION_TOKEN_TTL_DAYS * 86_400_000);
      const rawApprove = this.cryptoSvc.randomToken(32);
      const rawReject = this.cryptoSvc.randomToken(32);
      const approveHash = this.cryptoSvc.hashSecret(rawApprove, TOKEN_HASH_CONTEXT);
      const rejectHash = this.cryptoSvc.hashSecret(rawReject, TOKEN_HASH_CONTEXT);

      await this.prisma.$transaction([
        this.prisma.emailApprovalToken.updateMany({
          where: { dispatchId: job.id, consumedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now },
        }),
        this.prisma.emailApprovalToken.create({
          data: {
            dispatchId: job.id,
            companyId: job.companyId,
            employeeId: job.employeeId,
            requestType: job.requestType,
            requestId: job.requestId,
            action: 'APPROVE',
            tokenHash: approveHash,
            recipientEmail: to[0] || FIXED_PRIMARY_TO_EMAIL,
            expiresAt,
          },
        }),
        this.prisma.emailApprovalToken.create({
          data: {
            dispatchId: job.id,
            companyId: job.companyId,
            employeeId: job.employeeId,
            requestType: job.requestType,
            requestId: job.requestId,
            action: 'REJECT',
            tokenHash: rejectHash,
            recipientEmail: to[0] || FIXED_PRIMARY_TO_EMAIL,
            expiresAt,
          },
        }),
      ]);

      const baseUrl = deriveBackendBaseUrl();
      const approveUrl = `${baseUrl}/api/v1/email-integration/request-actions/review?token=${encodeURIComponent(rawApprove)}`;
      const rejectUrl = `${baseUrl}/api/v1/email-integration/request-actions/review?token=${encodeURIComponent(rawReject)}`;

      const rendered = renderRequestApprovalEmail(payload, {
        authenticatedSender: email,
        approveUrl,
        rejectUrl,
        primaryToEmail: to[0] || FIXED_PRIMARY_TO_EMAIL,
      });

      const adapter = this.connections.getAdapter(provider);
      const sendRes = await adapter.sendMessage({
        accessToken,
        authenticatedFrom: email,
        fromDisplayName: payload.employeeName,
        to,
        cc,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });

      const sentNow = new Date();
      await this.prisma.$transaction([
        this.prisma.approvalEmailDispatch.update({
          where: { id: job.id },
          data: {
            status: sendRes.deliveryStage,
            authenticatedSender: email,
            provider,
            providerMessageId: sendRes.providerMessageId,
            acceptedAt: sentNow,
            sentAt: sendRes.deliveryStage === 'SENT' ? sentNow : null,
            nextRetryAt: null,
            lastErrorCode: null,
            safeErrorMessage: null,
          },
        }),
        this.prisma.employeeEmailConnection.update({
          where: { id: job.connectionId },
          data: { lastUsedAt: sentNow },
        }),
        this.prisma.emailAuditLog.create({
          data: {
            actorId: job.employeeId,
            companyId: job.companyId,
            employeeId: job.employeeId,
            action: 'REQUEST_APPROVAL_EMAIL_SENT',
            metadata: {
              requestType: job.requestType,
              requestId: job.requestId,
              provider,
              authenticatedSender: email,
              to,
              cc,
              providerMessageId: sendRes.providerMessageId,
            },
          },
        }),
      ]);

      return { id: job.id, status: sendRes.deliveryStage };
    } catch (err: any) {
      const code = err instanceof EmailProviderError ? err.code : 'SEND_FAILED';
      const kind = err instanceof EmailProviderError ? err.kind : 'RETRYABLE';
      const safeMsg = String(err?.message || 'Approval email delivery failed').slice(0, 500);
      const canRetry =
        (kind === 'RETRYABLE' || kind === 'RATE_LIMITED') &&
        job.attemptCount < MAX_DISPATCH_ATTEMPTS;

      const nextStatus = canRetry ? 'RETRYING' : 'FAILED';
      const nextRetryAt = canRetry
        ? new Date(Date.now() + computeBackoffMs(job.attemptCount))
        : null;

      await this.prisma.approvalEmailDispatch.update({
        where: { id: job.id },
        data: {
          status: nextStatus,
          nextRetryAt,
          lastErrorCode: code,
          safeErrorMessage: safeMsg,
        },
      });

      this.logger.warn(
        `Approval email ${job.id} (${job.requestType}/${job.requestId}) -> ${nextStatus} (${code})`,
      );
      return { id: job.id, status: nextStatus, errorCode: code };
    }
  }

  /**
   * Called whenever a request is approved/rejected/cancelled inside the HRMS web/desktop app
   * so email action links reflect "Already Processed" cleanly and (for approvals/rejections)
   * a confirmation reply is sent from hello@lordsandkingsagro.com to the employee's personal email.
   */
  async invalidateTokensForRequest(
    requestType: ApprovalRequestType,
    requestId: string,
    decision?: {
      action: 'APPROVE' | 'REJECT';
      actorId?: string;
      reason?: string | null;
    },
  ) {
    const key = `${requestType}:${requestId}`;
    // Capture before async awaits so confirmActionToken's finally block cannot clear this flag first.
    const skipDecisionReply = this.activeConfirmKeys.has(key);

    try {
      await this.prisma.emailApprovalToken.updateMany({
        where: {
          requestType,
          requestId,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: new Date() },
      });
    } catch {
      // Best-effort cleanup
    }

    if (decision && !skipDecisionReply) {
      void this.sendDecisionReplyAfterHrmsAction(requestType, requestId, decision).catch(() => undefined);
    }
  }

  /**
   * Read-only token inspection for GET confirmation page.
   * Performs zero database mutations so email security scanners cannot mutate state.
   */
  async reviewActionToken(rawToken: string): Promise<{
    state: 'VALID' | 'ALREADY_PROCESSED' | 'EXPIRED' | 'INVALID';
    action?: 'APPROVE' | 'REJECT';
    requestType?: ApprovalRequestType;
    summary?: ApprovalRequestSummary | null;
    payloadSnapshot?: RequestApprovalEmailPayload | null;
    message?: string;
    frontendUrl: string;
  }> {
    const frontendUrl = getFrontendRedirectBase();
    const cleaned = (rawToken || '').trim();
    if (!cleaned || cleaned.length > 256) {
      return { state: 'INVALID', message: 'Approval link token is missing or malformed.', frontendUrl };
    }
    if (cleaned === 'sample-test-preview') {
      return {
        state: 'ALREADY_PROCESSED',
        message:
          'This earlier test email used a non-interactive preview link. Send a new Test Leave Mail (No CC) from Workora Settings to test live Accept / Reject actions.',
        frontendUrl,
      };
    }

    const tokenHash = this.cryptoSvc.hashSecret(cleaned, TOKEN_HASH_CONTEXT);
    const token = await this.prisma.emailApprovalToken.findUnique({
      where: { tokenHash },
      include: { dispatch: true },
    });

    if (!token) {
      return { state: 'INVALID', message: 'This approval link is invalid or unrecognized.', frontendUrl };
    }

    const reqType = token.requestType as ApprovalRequestType;
    const handler = this.registry.getHandler(reqType);
    const summary = handler ? await handler.getSummary(token.requestId).catch(() => null) : null;
    const payloadSnapshot = (token.dispatch?.payloadSnapshot || null) as RequestApprovalEmailPayload | null;

    if (summary && summary.status.toLowerCase() !== 'pending') {
      return {
        state: 'ALREADY_PROCESSED',
        action: token.action as 'APPROVE' | 'REJECT',
        requestType: reqType,
        summary,
        payloadSnapshot,
        message: `This request has already been ${summary.status} in Workora HRMS.`,
        frontendUrl,
      };
    }

    if (token.consumedAt || token.invalidatedAt) {
      return {
        state: 'ALREADY_PROCESSED',
        action: token.action as 'APPROVE' | 'REJECT',
        requestType: reqType,
        summary,
        payloadSnapshot,
        message: 'This email action link has already been used or superseded in HRMS.',
        frontendUrl,
      };
    }

    if (token.expiresAt <= new Date()) {
      return {
        state: 'EXPIRED',
        action: token.action as 'APPROVE' | 'REJECT',
        requestType: reqType,
        summary,
        payloadSnapshot,
        message: 'This approval link has expired. Please review the request directly inside Workora HRMS.',
        frontendUrl,
      };
    }

    return {
      state: 'VALID',
      action: token.action as 'APPROVE' | 'REJECT',
      requestType: reqType,
      summary,
      payloadSnapshot,
      frontendUrl,
    };
  }

  private async resolveApproverUserId(
    companyId: string,
    recipientEmail: string,
    requesterEmployeeId: string,
  ): Promise<string> {
    const normalizedRecipient = (recipientEmail || FIXED_PRIMARY_TO_EMAIL).trim().toLowerCase();

    // 1. Prefer an unblocked User account whose email matches hello@lordsandkingsagro.com (and is not the requester themselves)
    const matchingUser = await this.prisma.user.findFirst({
      where: {
        email: normalizedRecipient,
        securityBlocked: false,
        OR: [{ employeeId: null }, { employeeId: { not: requesterEmployeeId } }],
      },
      select: { id: true },
    });
    if (matchingUser) return matchingUser.id;

    // 2. Fallback to company system admin or super admin (excluding requester themselves where possible)
    const adminUser = await this.prisma.user.findFirst({
      where: {
        securityBlocked: false,
        OR: [{ isSuperAdmin: true }, { companyId, role: { isSystem: true } }],
        AND: [{ OR: [{ employeeId: null }, { employeeId: { not: requesterEmployeeId } }] }],
      },
      orderBy: { isSuperAdmin: 'desc' },
      select: { id: true },
    });
    if (adminUser) return adminUser.id;

    const anySys = await this.prisma.user.findFirst({
      where: { securityBlocked: false, OR: [{ isSuperAdmin: true }, { role: { isSystem: true } }] },
      select: { id: true },
    });
    if (anySys) return anySys.id;

    throw new BadRequestException('No authorized approver account found for this company');
  }

  /**
   * Executes the signed email action atomically via POST confirmation.
   */
  async confirmActionToken(
    rawToken: string,
    noteOrReason?: string,
  ): Promise<{
    ok: boolean;
    alreadyProcessed?: boolean;
    action?: 'APPROVE' | 'REJECT';
    requestType?: ApprovalRequestType;
    summary?: ApprovalRequestSummary | null;
    replyEmail?: ManagementSendResult | null;
    message: string;
    frontendUrl: string;
  }> {
    const frontendUrl = getFrontendRedirectBase();
    const cleanedToken = (rawToken || '').trim();
    if (!cleanedToken || cleanedToken.length > 256) {
      return { ok: false, message: 'Missing or invalid approval token.', frontendUrl };
    }

    const tokenHash = this.cryptoSvc.hashSecret(cleanedToken, TOKEN_HASH_CONTEXT);
    const token = await this.prisma.emailApprovalToken.findUnique({
      where: { tokenHash },
      include: { dispatch: true },
    });
    if (!token) {
      return { ok: false, message: 'Approval link is invalid or unrecognized.', frontendUrl };
    }

    const action = (token.action === 'REJECT' ? 'REJECT' : 'APPROVE') as 'APPROVE' | 'REJECT';
    const reqType = token.requestType as ApprovalRequestType;
    const handler = this.registry.getHandler(reqType);
    if (!handler) {
      return {
        ok: false,
        action,
        requestType: reqType,
        message: `Approval handler for ${reqType} is currently unavailable.`,
        frontendUrl,
      };
    }

    const note = (noteOrReason || '').trim();

    const now = new Date();
    const claim = await this.prisma.emailApprovalToken.updateMany({
      where: {
        id: token.id,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    const summary = await handler.getSummary(token.requestId).catch(() => null);
    if (claim.count === 0) {
      return {
        ok: false,
        alreadyProcessed: true,
        action,
        requestType: reqType,
        summary,
        message: summary && summary.status.toLowerCase() !== 'pending'
          ? `This request has already been ${summary.status} in Workora HRMS.`
          : 'This approval link has expired or was already used.',
        frontendUrl,
      };
    }

    if (!summary) {
      await this.prisma.emailApprovalToken.update({
        where: { id: token.id },
        data: { consumedAt: null },
      });
      return { ok: false, action, requestType: reqType, message: 'Request record not found in HRMS.', frontendUrl };
    }

    if (summary.status.toLowerCase() !== 'pending') {
      await this.invalidateTokensForRequest(reqType, token.requestId);
      return {
        ok: false,
        alreadyProcessed: true,
        action,
        requestType: reqType,
        summary,
        message: `This request was already ${summary.status} inside Workora HRMS.`,
        frontendUrl,
      };
    }

    let approverId: string;
    try {
      approverId = await this.resolveApproverUserId(
        token.companyId,
        token.recipientEmail,
        token.employeeId,
      );
    } catch (err: any) {
      await this.prisma.emailApprovalToken.update({
        where: { id: token.id },
        data: { consumedAt: null },
      });
      return {
        ok: false,
        action,
        requestType: reqType,
        summary,
        message: err?.message || 'Unable to resolve an authorized approver account.',
        frontendUrl,
      };
    }

    const confirmKey = `${reqType}:${token.requestId}`;
    this.activeConfirmKeys.add(confirmKey);
    try {
      if (action === 'APPROVE') {
        await handler.approve(
          token.requestId,
          token.companyId,
          approverId,
          note || `Approved via Email (${token.recipientEmail})`,
        );
      } else {
        await handler.reject(token.requestId, token.companyId, approverId, note);
      }
    } catch (err: any) {
      // Restore token if domain execution failed before mutating status
      const latest = await handler.getSummary(token.requestId).catch(() => null);
      if (!latest || latest.status.toLowerCase() === 'pending') {
        await this.prisma.emailApprovalToken.update({
          where: { id: token.id },
          data: { consumedAt: null },
        });
      }
      return {
        ok: false,
        action,
        requestType: reqType,
        summary: latest || summary,
        message: err?.message || 'Failed to update request in Workora HRMS.',
        frontendUrl,
      };
    } finally {
      this.activeConfirmKeys.delete(confirmKey);
    }

    await this.prisma.$transaction([
      this.prisma.emailApprovalToken.update({
        where: { id: token.id },
        data: {
          decisionNote: note || null,
          actedByUserId: approverId,
        },
      }),
      this.prisma.emailApprovalToken.updateMany({
        where: {
          requestType: token.requestType,
          requestId: token.requestId,
          id: { not: token.id },
          invalidatedAt: null,
        },
        data: { invalidatedAt: new Date() },
      }),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: approverId,
          companyId: token.companyId,
          employeeId: token.employeeId,
          action:
            action === 'APPROVE'
              ? 'REQUEST_EMAIL_ACTION_APPROVED'
              : 'REQUEST_EMAIL_ACTION_REJECTED',
          metadata: {
            source: 'EMAIL_ACTION',
            recipientEmail: token.recipientEmail,
            requestType: token.requestType,
            requestId: token.requestId,
            note: note || null,
          },
        },
      }),
    ]);

    const updatedSummary = await handler.getSummary(token.requestId).catch(() => summary);
    const replyEmail = await this.dispatchDecisionReply({
      companyId: token.companyId,
      employeeId: token.employeeId,
      requestType: reqType,
      requestId: token.requestId,
      action,
      actorId: approverId,
      decisionNote: note || null,
      decisionByEmail: token.recipientEmail || FIXED_PRIMARY_TO_EMAIL,
      summary: updatedSummary || summary,
      preferredRecipient: token.dispatch?.authenticatedSender || null,
      originalSubject: token.dispatch?.subject || null,
      frontendUrl,
    });

    return {
      ok: true,
      action,
      requestType: reqType,
      summary: updatedSummary,
      replyEmail,
      message:
        action === 'APPROVE'
          ? `Approved ${summary.employeeName}'s request and updated Workora HRMS immediately.`
          : `Rejected ${summary.employeeName}'s request and updated Workora HRMS immediately.`,
      frontendUrl,
    };
  }

  private async resolveEmployeePersonalRecipient(
    employeeId: string,
    preferredEmail?: string | null,
  ): Promise<string | null> {
    const cleanPref = (preferredEmail || '').trim().toLowerCase();
    if (cleanPref && cleanPref !== FIXED_PRIMARY_TO_EMAIL) {
      return cleanPref;
    }

    if (this.prisma.employeeEmailConnection?.findFirst) {
      const conn = await this.prisma.employeeEmailConnection
        .findFirst({
          where: { employeeId },
          orderBy: { connectedAt: 'desc' },
          select: { normalizedEmail: true, status: true },
        })
        .catch(() => null);
      const norm = (conn?.normalizedEmail || '').trim().toLowerCase();
      if (norm && norm !== FIXED_PRIMARY_TO_EMAIL) return norm;
    }

    if (this.prisma.employee?.findUnique) {
      const emp = await this.prisma.employee
        .findUnique({ where: { id: employeeId }, select: { email: true } })
        .catch(() => null);
      const empEmail = (emp?.email || '').trim().toLowerCase();
      if (empEmail && empEmail !== FIXED_PRIMARY_TO_EMAIL && empEmail.includes('@')) {
        return empEmail;
      }
    }

    return null;
  }

  private async resolveApproverName(actorId?: string | null): Promise<string | null> {
    if (!actorId || !this.prisma.user?.findUnique) return null;
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: actorId },
        select: {
          email: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      });
      const fullName = user?.employee
        ? `${user.employee.firstName ?? ''} ${user.employee.lastName ?? ''}`.trim()
        : '';
      return fullName || user?.email || null;
    } catch {
      return null;
    }
  }

  private async sendDecisionReplyAfterHrmsAction(
    requestType: ApprovalRequestType,
    requestId: string,
    decision: { action: 'APPROVE' | 'REJECT'; actorId?: string; reason?: string | null },
  ): Promise<ManagementSendResult | null> {
    if (!this.managementReply) return null;
    const handler = this.registry.getHandler(requestType);
    if (!handler) return null;
    const summary = await handler.getSummary(requestId).catch(() => null);
    if (!summary) return null;

    const dispatch = this.prisma.approvalEmailDispatch?.findFirst
      ? await this.prisma.approvalEmailDispatch
          .findFirst({
            where: { requestType, requestId },
            orderBy: { createdAt: 'desc' },
          })
          .catch(() => null)
      : null;

    return this.dispatchDecisionReply({
      companyId: summary.companyId,
      employeeId: summary.employeeId,
      requestType,
      requestId,
      action: decision.action,
      actorId: decision.actorId || summary.companyId,
      decisionNote: decision.reason || null,
      decisionByEmail: FIXED_PRIMARY_TO_EMAIL,
      summary,
      preferredRecipient: dispatch?.authenticatedSender || null,
      originalSubject: dispatch?.subject || null,
      frontendUrl: getFrontendRedirectBase(),
    });
  }

  private async dispatchDecisionReply(params: {
    companyId: string;
    employeeId: string;
    requestType: ApprovalRequestType;
    requestId: string;
    action: 'APPROVE' | 'REJECT';
    actorId: string;
    decisionNote: string | null;
    decisionByEmail: string;
    summary: ApprovalRequestSummary;
    preferredRecipient: string | null;
    originalSubject: string | null;
    frontendUrl: string;
  }): Promise<ManagementSendResult | null> {
    if (!this.managementReply) return null;

    const recipient = await this.resolveEmployeePersonalRecipient(
      params.employeeId,
      params.preferredRecipient,
    );
    if (!recipient) {
      await this.prisma.emailAuditLog
        ?.create({
          data: {
            actorId: params.actorId,
            companyId: params.companyId,
            employeeId: params.employeeId,
            action: 'REQUEST_DECISION_REPLY_SKIPPED',
            metadata: {
              requestType: params.requestType,
              requestId: params.requestId,
              reason: 'No personal email address found for employee',
            },
          },
        })
        .catch(() => undefined);
      return {
        sent: false,
        fromEmail: FIXED_PRIMARY_TO_EMAIL,
        toEmail: '',
        error: 'Employee has no personal email address on file.',
      };
    }

    const approverName = await this.resolveApproverName(params.actorId);
    const rendered = renderRequestDecisionReplyEmail({
      action: params.action,
      requestType: params.requestType,
      title: params.summary.title,
      summaryLine: params.summary.summaryLine,
      employeeName: params.summary.employeeName,
      employeeCode: params.summary.employeeCode,
      department: params.summary.department,
      companyName: params.summary.companyName,
      details: params.summary.details,
      decisionByEmail: params.decisionByEmail || FIXED_PRIMARY_TO_EMAIL,
      approverName,
      decisionNote: params.decisionNote,
      decidedAtIso: new Date().toISOString(),
      originalSubject: params.originalSubject,
      frontendUrl: params.frontendUrl,
    });

    const sendRes = await this.managementReply.sendFromManagement({
      companyId: params.companyId,
      toEmail: recipient,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      employeeId: params.employeeId,
      allowConnectedRecipientFallback: true,
    });

    await this.prisma.emailAuditLog
      ?.create({
        data: {
          actorId: params.actorId,
          companyId: params.companyId,
          employeeId: params.employeeId,
          action: sendRes.sent
            ? 'REQUEST_DECISION_REPLY_SENT'
            : 'REQUEST_DECISION_REPLY_FAILED',
          metadata: {
            requestType: params.requestType,
            requestId: params.requestId,
            decision: params.action,
            fromEmail: sendRes.fromEmail,
            toEmail: sendRes.toEmail,
            transport: sendRes.transport || null,
            error: sendRes.error || null,
          },
        },
      })
      .catch(() => undefined);

    return sendRes;
  }

  async sendTestReplyEmail(params: {
    companyId: string;
    actorUserId: string;
    employeeId?: string;
    toEmail?: string;
  }) {
    if (!this.managementReply) {
      throw new BadRequestException('Management reply mailer is not available.');
    }

    let empName = 'Team Member';
    let empCode: string | null = null;
    let deptName: string | null = null;
    let companyName = 'Lords & Kings Group';
    let targetEmail = (params.toEmail || '').trim().toLowerCase();
    let employeeId = params.employeeId || null;

    if (!targetEmail) {
      const conn = employeeId
        ? await this.prisma.employeeEmailConnection.findFirst({
            where: { employeeId, status: 'CONNECTED' },
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  department: { select: { name: true } },
                  company: { select: { name: true, displayName: true } },
                },
              },
            },
          })
        : await this.prisma.employeeEmailConnection.findFirst({
            where: { companyId: params.companyId, status: 'CONNECTED' },
            orderBy: { connectedAt: 'desc' },
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  department: { select: { name: true } },
                  company: { select: { name: true, displayName: true } },
                },
              },
            },
          });

      if (conn?.normalizedEmail) {
        targetEmail = conn.normalizedEmail;
        if (conn.employee) {
          employeeId = conn.employee.id;
          empName = `${conn.employee.firstName ?? ''} ${conn.employee.lastName ?? ''}`.trim() || empName;
          empCode = conn.employee.employeeCode;
          deptName = conn.employee.department?.name || null;
          companyName = conn.employee.company?.displayName || conn.employee.company?.name || companyName;
        }
      }
    }

    if (!targetEmail) {
      throw new BadRequestException(
        'Enter a target employee email or connect an employee personal mailbox first.',
      );
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const rendered = renderRequestDecisionReplyEmail({
      action: 'APPROVE',
      requestType: 'TEST_LEAVE',
      title: `[TEST] Casual Leave Request (${todayStr})`,
      summaryLine: `[TEST] Casual Leave (${todayStr})`,
      employeeName: empName,
      employeeCode: empCode,
      department: deptName,
      companyName,
      details: [
        { label: 'Leave Type', value: 'Casual Leave (Paid) — TEST REPLY' },
        { label: 'Dates', value: todayStr },
      ],
      decisionByEmail: FIXED_PRIMARY_TO_EMAIL,
      decisionNote: 'Sample management reply test (optional note).',
      decidedAtIso: new Date().toISOString(),
      frontendUrl: getFrontendRedirectBase(),
    });

    const sendRes = await this.managementReply.sendFromManagement({
      companyId: params.companyId,
      toEmail: targetEmail,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });

    if (!sendRes.sent) {
      throw new BadRequestException(sendRes.error || 'Failed to send test reply email.');
    }

    await this.prisma.emailAuditLog
      ?.create({
        data: {
          actorId: params.actorUserId,
          companyId: params.companyId,
          employeeId,
          action: 'MANAGEMENT_TEST_REPLY_EMAIL_SENT',
          metadata: {
            fromEmail: sendRes.fromEmail,
            toEmail: sendRes.toEmail,
            transport: sendRes.transport || null,
          },
        },
      })
      .catch(() => undefined);

    return {
      ok: true,
      from: sendRes.fromEmail,
      to: sendRes.toEmail,
      transport: sendRes.transport,
      subject: rendered.subject,
    };
  }

  async listDispatchesForCompany(
    companyId: string,
    userId: string,
    opts?: { page?: number; pageSize?: number; requestType?: string; status?: string },
  ) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const page = Math.max(1, opts?.page || 1);
    const pageSize = Math.min(100, Math.max(1, opts?.pageSize || 20));
    const where: any = groupWide ? {} : { companyId };
    if (opts?.requestType) where.requestType = opts.requestType;
    if (opts?.status) where.status = opts.status;

    const [items, total] = await Promise.all([
      this.prisma.approvalEmailDispatch.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          companyId: true,
          employeeId: true,
          requestType: true,
          requestId: true,
          provider: true,
          authenticatedSender: true,
          toRecipients: true,
          ccRecipients: true,
          subject: true,
          status: true,
          attemptCount: true,
          lastErrorCode: true,
          safeErrorMessage: true,
          sentAt: true,
          createdAt: true,
          employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        },
      }),
      this.prisma.approvalEmailDispatch.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async retryDispatch(dispatchId: string, companyId: string, userId: string) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const job = await this.prisma.approvalEmailDispatch.findFirst({
      where: groupWide ? { id: dispatchId } : { id: dispatchId, companyId },
    });
    if (!job) throw new BadRequestException('Dispatch log not found');
    if (job.status !== 'FAILED' && job.status !== 'SKIPPED' && job.status !== 'RETRYING') {
      throw new BadRequestException(`Cannot retry dispatch in status ${job.status}`);
    }

    const conn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: job.employeeId },
    });
    if (!conn || conn.status !== 'CONNECTED') {
      throw new BadRequestException('Employee mailbox must be CONNECTED before retrying');
    }

    await this.prisma.approvalEmailDispatch.update({
      where: { id: job.id },
      data: {
        connectionId: conn.id,
        provider: conn.provider,
        authenticatedSender: conn.normalizedEmail,
        status: 'PENDING',
        nextRetryAt: new Date(),
        attemptCount: 0,
        lastErrorCode: null,
        safeErrorMessage: null,
      },
    });
    return this.processDispatchJob(job.id);
  }

  /**
   * Sends a standalone [TEST] Leave Request email strictly to hello@lordsandkingsagro.com
   * with ZERO CC recipients and without creating any LeaveRequest record.
   */
  async sendTestLeaveEmail(params: {
    companyId: string;
    actorUserId: string;
    employeeId?: string;
  }) {
    const groupWide = await isGroupWideUser(this.prisma, params.actorUserId);
    const conn = params.employeeId
      ? await this.prisma.employeeEmailConnection.findFirst({
          where: groupWide
            ? { employeeId: params.employeeId, status: 'CONNECTED' }
            : { employeeId: params.employeeId, companyId: params.companyId, status: 'CONNECTED' },
          include: {
            employee: {
              select: {
                id: true,
                companyId: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { name: true } },
                company: { select: { name: true, displayName: true } },
              },
            },
          },
        })
      : await this.prisma.employeeEmailConnection.findFirst({
          where: groupWide
            ? { status: 'CONNECTED' }
            : { companyId: params.companyId, status: 'CONNECTED' },
          orderBy: { connectedAt: 'desc' },
          include: {
            employee: {
              select: {
                id: true,
                companyId: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { name: true } },
                company: { select: { name: true, displayName: true } },
              },
            },
          },
        });

    if (!conn || !conn.employee || !conn.normalizedEmail) {
      throw new BadRequestException('No CONNECTED employee mailbox found to send the test mail from.');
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
        err?.message || 'Unable to acquire a valid OAuth token for this mailbox. Please reconnect.',
      );
    }
    const emp = conn.employee;
    const empName = `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() || 'Employee';
    const companyName = emp.company?.displayName || emp.company?.name || 'Lords & Kings Group';
    const todayStr = new Date().toISOString().slice(0, 10);
    const baseUrl = deriveBackendBaseUrl();

    const payload: RequestApprovalEmailPayload & { testDecisionStatus: string } = {
      requestType: 'TEST_LEAVE',
      requestId: `test-leave-${Date.now()}`,
      title: `[TEST] Casual Leave Request (${todayStr})`,
      summaryLine: `[TEST] Casual Leave (${todayStr})`,
      employeeName: empName,
      employeeCode: emp.employeeCode,
      department: emp.department?.name || null,
      companyName,
      submittedAtIso: new Date().toISOString(),
      details: [
        { label: 'Leave Type', value: 'Casual Leave (Paid) — TEST MAIL' },
        { label: 'Dates', value: todayStr },
        { label: 'Half Day', value: 'No' },
        { label: 'CC Suppression', value: 'Test Only (Sent strictly to primary recipient, No CC)' },
      ],
      reason:
        'Test Leave Request email sent strictly to hello@lordsandkingsagro.com without CC recipients (no HR leave balance is modified).',
      testDecisionStatus: 'pending',
    };

    const previewRendered = renderRequestApprovalEmail(payload, {
      authenticatedSender: email,
      approveUrl: 'https://placeholder.local/approve',
      rejectUrl: 'https://placeholder.local/reject',
      primaryToEmail: FIXED_PRIMARY_TO_EMAIL,
    });

    const dispatch = await this.prisma.approvalEmailDispatch.create({
      data: {
        companyId: conn.companyId,
        employeeId: emp.id,
        requestType: 'TEST_LEAVE',
        requestId: payload.requestId,
        connectionId: conn.id,
        provider,
        authenticatedSender: email,
        toRecipients: FIXED_PRIMARY_TO_EMAIL,
        ccRecipients: '',
        subject: previewRendered.subject.slice(0, 190),
        payloadSnapshot: payload as any,
        idempotencyKey: `test-leave:${emp.id}:${Date.now()}`,
        status: 'PROCESSING',
        attemptCount: 1,
      },
    });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + ACTION_TOKEN_TTL_DAYS * 86_400_000);
    const rawApprove = this.cryptoSvc.randomToken(32);
    const rawReject = this.cryptoSvc.randomToken(32);
    const approveHash = this.cryptoSvc.hashSecret(rawApprove, TOKEN_HASH_CONTEXT);
    const rejectHash = this.cryptoSvc.hashSecret(rawReject, TOKEN_HASH_CONTEXT);

    await this.prisma.$transaction([
      this.prisma.emailApprovalToken.create({
        data: {
          dispatchId: dispatch.id,
          companyId: conn.companyId,
          employeeId: emp.id,
          requestType: 'TEST_LEAVE',
          requestId: dispatch.id,
          action: 'APPROVE',
          tokenHash: approveHash,
          recipientEmail: FIXED_PRIMARY_TO_EMAIL,
          expiresAt,
        },
      }),
      this.prisma.emailApprovalToken.create({
        data: {
          dispatchId: dispatch.id,
          companyId: conn.companyId,
          employeeId: emp.id,
          requestType: 'TEST_LEAVE',
          requestId: dispatch.id,
          action: 'REJECT',
          tokenHash: rejectHash,
          recipientEmail: FIXED_PRIMARY_TO_EMAIL,
          expiresAt,
        },
      }),
    ]);

    const approveUrl = `${baseUrl}/api/v1/email-integration/request-actions/review?token=${encodeURIComponent(rawApprove)}`;
    const rejectUrl = `${baseUrl}/api/v1/email-integration/request-actions/review?token=${encodeURIComponent(rawReject)}`;

    const rendered = renderRequestApprovalEmail(payload, {
      authenticatedSender: email,
      approveUrl,
      rejectUrl,
      primaryToEmail: FIXED_PRIMARY_TO_EMAIL,
    });

    try {
      const adapter = this.connections.getAdapter(provider);
      const sendRes = await adapter.sendMessage({
        accessToken,
        authenticatedFrom: email,
        fromDisplayName: empName,
        to: [FIXED_PRIMARY_TO_EMAIL],
        cc: [],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });

      const sentNow = new Date();
      await this.prisma.$transaction([
        this.prisma.approvalEmailDispatch.update({
          where: { id: dispatch.id },
          data: {
            status: sendRes.deliveryStage,
            providerMessageId: sendRes.providerMessageId,
            acceptedAt: sentNow,
            sentAt: sendRes.deliveryStage === 'SENT' ? sentNow : null,
          },
        }),
        this.prisma.employeeEmailConnection.update({
          where: { id: conn.id },
          data: { lastUsedAt: sentNow },
        }),
        this.prisma.emailAuditLog.create({
          data: {
            actorId: params.actorUserId,
            companyId: conn.companyId,
            employeeId: emp.id,
            action: 'REQUEST_APPROVAL_TEST_EMAIL_SENT',
            metadata: {
              requestType: 'TEST_LEAVE',
              dispatchId: dispatch.id,
              from: email,
              to: [FIXED_PRIMARY_TO_EMAIL],
              cc: [],
              provider,
              providerMessageId: sendRes.providerMessageId,
            },
          },
        }),
      ]);

      return {
        ok: true,
        from: email,
        to: [FIXED_PRIMARY_TO_EMAIL],
        cc: [],
        provider,
        deliveryStage: sendRes.deliveryStage,
        providerMessageId: sendRes.providerMessageId,
        subject: rendered.subject,
      };
    } catch (err: any) {
      const code = err instanceof EmailProviderError ? err.code : 'TEST_LEAVE_EMAIL_FAILED';
      const safeMsg = String(err?.message || 'Failed to send test Leave email').slice(0, 500);
      await this.prisma.approvalEmailDispatch.update({
        where: { id: dispatch.id },
        data: {
          status: 'FAILED',
          lastErrorCode: code.slice(0, 120),
          safeErrorMessage: safeMsg,
        },
      }).catch(() => undefined);
      throw new BadRequestException(`Test Leave email failed: ${safeMsg}`);
    }
  }
}

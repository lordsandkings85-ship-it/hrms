import { Body, Controller, Get, Logger, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { RequestApprovalEmailService } from '../services/request-approval-email.service';
import { ConfirmRequestActionDto } from '../dto/email-integration.dto';
import { getFrontendRedirectBase } from '../email-integration.config';
import {
  renderRequestActionResultPage,
  renderRequestActionReviewPage,
} from '../templates/request-action-page.template';

function resolveActionHeading(state: string): string {
  if (state === 'ALREADY_PROCESSED') return 'Request Already Processed';
  if (state === 'EXPIRED') return 'Approval Link Expired';
  return 'Invalid Approval Link';
}

function resolveBadgeTone(status?: string | null): 'approved' | 'rejected' | 'muted' {
  const lower = status?.toLowerCase();
  if (lower === 'approved') return 'approved';
  if (lower === 'rejected') return 'rejected';
  return 'muted';
}

function escText(v?: string | null): string {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderReplyNoticeBox(reply?: {
  sent: boolean;
  toEmail?: string;
  fromEmail?: string;
  replyToEmail?: string;
  transport?: string;
  error?: string;
} | null): string {
  if (!reply) return '';
  if (reply.sent) {
    const via =
      reply.transport === 'EMPLOYEE_OAUTH'
        ? ` via connected personal mailbox (Reply-To: <strong>${escText(reply.replyToEmail || reply.fromEmail)}</strong>)`
        : ` from <strong>${escText(reply.fromEmail)}</strong>`;
    return `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:12px;color:#065f46;">Decision confirmation email sent to <strong>${escText(reply.toEmail)}</strong>${via}.</div>`;
  }
  if (!reply.toEmail) return '';
  return `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #fde68a;font-size:12px;color:#92400e;">Decision saved in HRMS. Reply email from ${escText(reply.fromEmail)} to ${escText(reply.toEmail)} was not delivered: ${escText(reply.error || 'Management Reply Sender not configured')}</div>`;
}

@Controller('email-integration/request-actions')
export class RequestApprovalActionController {
  private readonly logger = new Logger(RequestApprovalActionController.name);

  constructor(private readonly approvalMail: RequestApprovalEmailService) {}

  /**
   * Read-only review page opened from email Accept/Reject buttons.
   * Performs ZERO database mutations so email security scanners cannot auto-approve on GET.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('review')
  async reviewAction(@Query('token') token: string, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    try {
      const view = await this.approvalMail.reviewActionToken(token);

      if (view.state !== 'VALID' || !view.action || !view.requestType) {
        const payload = view.payloadSnapshot;
        const summary = view.summary;
        const html = renderRequestActionResultPage({
          ok: false,
          heading: resolveActionHeading(view.state),
          badgeText: summary?.status ? summary.status.toUpperCase() : view.state,
          badgeTone: resolveBadgeTone(summary?.status),
          message:
            view.message ||
            (payload ? `${payload.employeeName}: ${payload.summaryLine}` : 'Link cannot be used.'),
          frontendUrl: view.frontendUrl,
        });
        res.status(view.state === 'ALREADY_PROCESSED' ? 200 : 400).send(html);
        return;
      }

      const summary = view.summary;
      const snap = view.payloadSnapshot;

      const html = renderRequestActionReviewPage({
        rawToken: token,
        confirmPostPath: '/api/v1/email-integration/request-actions/confirm',
        action: view.action,
        requestType: view.requestType,
        employeeName: summary?.employeeName || snap?.employeeName || 'Employee',
        employeeCode: summary?.employeeCode ?? snap?.employeeCode,
        department: summary?.department ?? snap?.department,
        companyName: summary?.companyName ?? snap?.companyName,
        title: summary?.title || snap?.title || 'Request Approval',
        currentStatus: summary?.status || 'pending',
        details: summary?.details || snap?.details || [],
        reason: summary?.reason ?? snap?.reason,
        frontendUrl: view.frontendUrl,
      });

      res.status(200).send(html);
    } catch (err: any) {
      this.logger.error(`reviewAction failed: ${err?.message || err}`, err?.stack);
      const html = renderRequestActionResultPage({
        ok: false,
        heading: 'Unable to Load Approval Request',
        badgeText: 'ERROR',
        badgeTone: 'muted',
        message: 'A temporary server error occurred while loading this approval link. Please try opening it again or review the request inside Workora HRMS.',
        frontendUrl: getFrontendRedirectBase(),
      });
      res.status(500).send(html);
    }
  }

  /**
   * Executes the signed decision when the human submits the confirmation form.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('confirm')
  async confirmAction(
    @Body() body: ConfirmRequestActionDto,
    @Res() res: Response,
  ) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    try {
      const noteOrReason = body?.note ?? body?.reason ?? '';
      const result = await this.approvalMail.confirmActionToken(body?.token || '', noteOrReason);

      if (result.ok) {
        const isApproved = result.action === 'APPROVE';
        const replyBoxHtml = renderReplyNoticeBox(result.replyEmail);
        const html = renderRequestActionResultPage({
          ok: true,
          heading: isApproved ? 'Request Approved' : 'Request Rejected',
          badgeText: isApproved ? 'APPROVED' : 'REJECTED',
          badgeTone: isApproved ? 'approved' : 'rejected',
          message: result.message,
          detailsHtml: replyBoxHtml,
          frontendUrl: result.frontendUrl,
        });
        res.status(200).send(html);
        return;
      }

      const html = renderRequestActionResultPage({
        ok: false,
        heading: result.alreadyProcessed ? 'Already Processed' : 'Could Not Complete Action',
        badgeText: result.summary?.status ? result.summary.status.toUpperCase() : 'NOTICE',
        badgeTone: resolveBadgeTone(result.summary?.status),
        message: result.message,
        frontendUrl: result.frontendUrl,
      });
      res.status(result.alreadyProcessed ? 200 : 400).send(html);
    } catch (err: any) {
      this.logger.error(`confirmAction failed: ${err?.message || err}`, err?.stack);
      const html = renderRequestActionResultPage({
        ok: false,
        heading: 'Could Not Complete Action',
        badgeText: 'ERROR',
        badgeTone: 'muted',
        message: err?.message || 'An unexpected server error occurred while saving your decision. Please try again or review inside Workora HRMS.',
        frontendUrl: getFrontendRedirectBase(),
      });
      res.status(500).send(html);
    }
  }
}

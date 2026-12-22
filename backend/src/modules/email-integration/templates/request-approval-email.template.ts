import { ApprovalRequestDetailItem, ApprovalRequestType } from '../services/approval-action-registry.service';

export interface RequestApprovalEmailPayload {
  requestType: ApprovalRequestType;
  requestId: string;
  title: string;
  summaryLine: string;
  employeeName: string;
  employeeCode?: string | null;
  department?: string | null;
  companyName?: string | null;
  submittedAtIso: string;
  details: ApprovalRequestDetailItem[];
  reason?: string | null;
}

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const REQUEST_TYPE_LABELS: Record<ApprovalRequestType, string> = {
  LEAVE: 'Leave Request',
  TEST_LEAVE: 'Leave Request (Test)',
  PERMISSION: 'Permission Request',
  REGULARIZATION: 'Attendance Regularization',
  SHIFT_CHANGE: 'Shift Change Request',
  COMP_OFF: 'Comp-Off Request',
  OVERTIME: 'Overtime Request',
};

export function renderRequestApprovalEmail(
  payload: RequestApprovalEmailPayload,
  opts: {
    authenticatedSender: string;
    approveUrl: string;
    rejectUrl: string;
    primaryToEmail: string;
  },
): { subject: string; html: string; text: string } {
  const categoryLabel = REQUEST_TYPE_LABELS[payload.requestType] || payload.requestType;
  const codePart = payload.employeeCode ? ` (${payload.employeeCode})` : '';
  const subject = `[Workora ${categoryLabel}] ${payload.employeeName}${codePart} - ${payload.summaryLine}`;

  const detailRowsHtml = payload.details
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;width:36%;">
          ${escapeHtml(item.label)}
        </td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;">
          ${escapeHtml(item.value)}
        </td>
      </tr>`,
    )
    .join('');

  const reasonBlockHtml = payload.reason
    ? `
      <div style="margin-top:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:6px;">
          Employee Reason / Remarks
        </div>
        <div style="font-size:13px;line-height:1.6;color:#0f172a;white-space:pre-wrap;">${escapeHtml(payload.reason)}</div>
      </div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background:#0a2e1a;padding:22px 26px;color:#ffffff;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#86efac;">
                Lords &amp; Kings Group &middot; Workora HRMS
              </div>
              <h1 style="margin:6px 0 0 0;font-size:20px;font-weight:800;color:#ffffff;">
                ${escapeHtml(categoryLabel)}
              </h1>
              <p style="margin:4px 0 0 0;font-size:13px;color:#d1fae5;">
                ${escapeHtml(payload.title)}
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:24px 26px;">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:8px;">
                Employee Information
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;overflow:hidden;margin-bottom:18px;">
                <tr>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;width:36%;">Employee</td>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:700;">${escapeHtml(payload.employeeName)}${payload.employeeCode ? ` (${escapeHtml(payload.employeeCode)})` : ''}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Department</td>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(payload.department || 'General')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Company</td>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(payload.companyName || 'Lords & Kings Group')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Employee Mailbox</td>
                  <td style="padding:8px 12px;color:#0f172a;font-size:13px;">${escapeHtml(opts.authenticatedSender)}</td>
                </tr>
              </table>

              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:8px;">
                Request Details
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;overflow:hidden;">
                ${detailRowsHtml}
              </table>

              ${reasonBlockHtml}

              <div style="margin-top:24px;padding:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;text-align:center;">
                <div style="font-size:12px;font-weight:700;color:#0f172a;margin-bottom:4px;">
                  HR / Management Action
                </div>
                <div style="font-size:12px;color:#475569;margin-bottom:16px;">
                  Choose Accept or Reject below to update Workora HRMS immediately. A confirmation page will open so email scanners cannot accidentally trigger changes.
                </div>
                <table role="presentation" cellspacing="0" cellpadding="0" align="center">
                  <tr>
                    <td style="padding:0 6px;">
                      <a href="${escapeHtml(opts.approveUrl)}"
                         style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:11px 22px;border-radius:8px;">
                        &#10003; Accept Request
                      </a>
                    </td>
                    <td style="padding:0 6px;">
                      <a href="${escapeHtml(opts.rejectUrl)}"
                         style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:11px 22px;border-radius:8px;">
                        &#10005; Reject Request
                      </a>
                    </td>
                  </tr>
                </table>
              </div>
            </td>
          </tr>

          <tr>
            <td style="padding:14px 26px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
              Sent automatically from ${escapeHtml(opts.authenticatedSender)} to ${escapeHtml(opts.primaryToEmail)} via Workora HRMS. Links are single-use and reflect your decision in real time.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const detailLines = payload.details.map((d) => `${d.label}: ${d.value}`).join('\n');
  const text = [
    `LORDS & KINGS GROUP — WORKORA HRMS`,
    `${categoryLabel.toUpperCase()}: ${payload.title}`,
    ``,
    `Employee: ${payload.employeeName}${codePart}`,
    `Department: ${payload.department || 'General'}`,
    `Company: ${payload.companyName || 'Lords & Kings Group'}`,
    `Sender Mailbox: ${opts.authenticatedSender}`,
    ``,
    `--- REQUEST DETAILS ---`,
    detailLines,
    payload.reason ? `\nReason: ${payload.reason}` : '',
    ``,
    `--- ACTION LINKS (SINGLE-USE) ---`,
    `Accept Request: ${opts.approveUrl}`,
    `Reject Request: ${opts.rejectUrl}`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  return { subject, html, text };
}

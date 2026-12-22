import { ApprovalRequestDetailItem, ApprovalRequestType } from '../services/approval-action-registry.service';
import { REQUEST_TYPE_LABELS } from './request-approval-email.template';

function esc(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pageShell(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${esc(title)} — Workora HRMS</title>
  <style>
    body { margin: 0; padding: 24px 12px; background: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a; }
    .card { max-width: 580px; margin: 24px auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; overflow: hidden; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08); }
    .header { background: #0a2e1a; padding: 22px 26px; color: #ffffff; }
    .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #86efac; }
    .header h1 { margin: 6px 0 0 0; font-size: 20px; font-weight: 800; }
    .content { padding: 24px 26px; }
    .pill { display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; padding: 4px 10px; border-radius: 999px; border: 1px solid transparent; }
    .pill-pending { background: #fffbeb; color: #92400e; border-color: #fde68a; }
    .pill-approved { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
    .pill-rejected { background: #fef2f2; color: #991b1b; border-color: #fecaca; }
    .pill-muted { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
    .table { width: 100%; border-collapse: collapse; margin-top: 16px; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
    .table td { padding: 9px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    .table td.label { color: #475569; font-weight: 700; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; width: 36%; background: #f8fafc; }
    .reason-box { margin-top: 14px; padding: 12px 14px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; font-size: 13px; line-height: 1.5; white-space: pre-wrap; }
    .form-wrap { margin-top: 20px; padding-top: 18px; border-top: 1px solid #e2e8f0; }
    .field-label { display: block; font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 6px; }
    textarea { width: 100%; box-sizing: border-box; min-height: 84px; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-family: inherit; font-size: 13px; color: #0f172a; }
    textarea:focus { outline: 2px solid #059669; border-color: #059669; }
    .btn { display: inline-block; padding: 11px 22px; border: none; border-radius: 10px; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; color: #ffffff; margin-top: 14px; }
    .btn-approve { background: #059669; }
    .btn-reject { background: #dc2626; }
    .btn-secondary { background: #0f172a; }
    .footer { padding: 14px 26px; background: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <div class="card">
    ${bodyHtml}
    <div class="footer">
      Lords &amp; Kings Group &middot; Workora HRMS Approval Gateway
    </div>
  </div>
</body>
</html>`;
}

function statusPillClass(status: string): string {
  const s = status.toLowerCase();
  if (s === 'approved') return 'pill-approved';
  if (s === 'rejected' || s === 'cancelled') return 'pill-rejected';
  if (s === 'pending') return 'pill-pending';
  return 'pill-muted';
}

function renderSummaryTable(details: ApprovalRequestDetailItem[], employeeName: string, employeeCode?: string | null, department?: string | null, companyName?: string | null, reason?: string | null): string {
  const rows = [
    { label: 'Employee', value: `${employeeName}${employeeCode ? ` (${employeeCode})` : ''}` },
    ...(department ? [{ label: 'Department', value: department }] : []),
    ...(companyName ? [{ label: 'Company', value: companyName }] : []),
    ...details,
  ]
    .map(
      (d) =>
        `<tr><td class="label">${esc(d.label)}</td><td>${esc(d.value)}</td></tr>`,
    )
    .join('');

  return `
    <table class="table">${rows}</table>
    ${
      reason
        ? `<div class="reason-box"><strong style="display:block;font-size:11px;text-transform:uppercase;color:#475569;margin-bottom:4px;">Employee Reason</strong>${esc(reason)}</div>`
        : ''
    }`;
}

export function renderRequestActionReviewPage(params: {
  rawToken: string;
  confirmPostPath: string;
  action: 'APPROVE' | 'REJECT';
  requestType: ApprovalRequestType;
  employeeName: string;
  employeeCode?: string | null;
  department?: string | null;
  companyName?: string | null;
  title: string;
  currentStatus: string;
  details: ApprovalRequestDetailItem[];
  reason?: string | null;
  frontendUrl: string;
}): string {
  const category = REQUEST_TYPE_LABELS[params.requestType] || params.requestType;
  const isApprove = params.action === 'APPROVE';
  const isPending = params.currentStatus.toLowerCase() === 'pending';

  const body = `
    <div class="header">
      <div class="eyebrow">Workora HRMS &middot; ${esc(category)}</div>
      <h1>${isApprove ? 'Confirm Request Approval' : 'Confirm Request Rejection'}</h1>
    </div>
    <div class="content">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <strong style="font-size:15px;">${esc(params.title)}</strong>
        <span class="pill ${statusPillClass(params.currentStatus)}">${esc(params.currentStatus)}</span>
      </div>

      ${renderSummaryTable(params.details, params.employeeName, params.employeeCode, params.department, params.companyName, params.reason)}

      ${
        isPending
          ? `<form class="form-wrap" method="POST" action="${esc(params.confirmPostPath)}">
              <input type="hidden" name="token" value="${esc(params.rawToken)}" />
              <label class="field-label" for="decision-note">
                ${isApprove ? 'Approval Note (Optional)' : 'Rejection Reason (Required)'}
              </label>
              <textarea
                id="decision-note"
                name="note"
                ${isApprove ? '' : 'required minlength="3"'}
                maxlength="500"
                placeholder="${isApprove ? 'Optional note for the employee and audit log...' : 'Please enter why this request is being rejected (minimum 3 characters)...'}"
              ></textarea>
              <button type="submit" class="btn ${isApprove ? 'btn-approve' : 'btn-reject'}">
                ${isApprove ? 'Confirm & Accept Request' : 'Confirm & Reject Request'}
              </button>
            </form>`
          : `<div class="form-wrap">
              <p style="font-size:13px;color:#475569;margin:0 0 8px 0;">
                This request has already been marked as <strong>${esc(params.currentStatus)}</strong> in Workora HRMS. No further change is required.
              </p>
              <a class="btn btn-secondary" href="${esc(params.frontendUrl)}">Open Workora HRMS</a>
            </div>`
      }
    </div>`;

  return pageShell(isApprove ? 'Confirm Approval' : 'Confirm Rejection', body);
}

export function renderRequestActionResultPage(params: {
  ok: boolean;
  heading: string;
  message: string;
  badgeText?: string;
  badgeTone?: 'approved' | 'rejected' | 'muted';
  frontendUrl: string;
  detailsHtml?: string;
}): string {
  const pillCls =
    params.badgeTone === 'approved'
      ? 'pill-approved'
      : params.badgeTone === 'rejected'
        ? 'pill-rejected'
        : 'pill-muted';

  const body = `
    <div class="header">
      <div class="eyebrow">Workora HRMS &middot; Email Action</div>
      <h1>${esc(params.heading)}</h1>
    </div>
    <div class="content">
      ${params.badgeText ? `<span class="pill ${pillCls}">${esc(params.badgeText)}</span>` : ''}
      <p style="font-size:14px;line-height:1.6;margin:14px 0 6px 0;color:#0f172a;">
        ${esc(params.message)}
      </p>
      ${params.detailsHtml || ''}
      <div style="margin-top:18px;">
        <a class="btn btn-secondary" href="${esc(params.frontendUrl)}">Open Workora HRMS</a>
      </div>
    </div>`;

  return pageShell(params.heading, body);
}

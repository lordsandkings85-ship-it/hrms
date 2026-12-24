import {
  ApprovalRequestDetailItem,
  ApprovalRequestType,
} from '../services/approval-action-registry.service';
import { REQUEST_TYPE_LABELS } from './request-approval-email.template';

function esc(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildDetailRowsHtml(details: ApprovalRequestDetailItem[]): string {
  return (details || [])
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;width:36%;">
          ${esc(item.label)}
        </td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;">
          ${esc(item.value)}
        </td>
      </tr>`,
    )
    .join('');
}

function renderEmployeeStatusCardEmail(opts: {
  subject: string;
  headerBg: string;
  heading: string;
  subHeading: string;
  greetingName: string;
  decisionByEmail: string;
  categoryLower: string;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
  employeeName: string;
  employeeCode?: string | null;
  department?: string | null;
  companyName?: string | null;
  details: ApprovalRequestDetailItem[];
  extraRowsHtml?: string;
  noteLabel?: string;
  noteText?: string;
  footerText: string;
  frontendUrl: string;
  textLines: string[];
}): { subject: string; html: string; text: string } {
  const codePart = opts.employeeCode ? ` (${opts.employeeCode})` : '';
  const detailRowsHtml = buildDetailRowsHtml(opts.details);
  const cleanNote = (opts.noteText || '').trim();
  const noteBlockHtml = cleanNote
    ? `
      <div style="margin-top:16px;padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#475569;margin-bottom:4px;">
          ${esc(opts.noteLabel || 'Notes')}
        </div>
        <div style="font-size:13px;line-height:1.55;color:#0f172a;white-space:pre-wrap;">${esc(cleanNote)}</div>
      </div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${esc(opts.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background:${opts.headerBg};padding:22px 26px;color:#ffffff;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;opacity:0.9;">
                Lords &amp; Kings Group &middot; Workora HRMS
              </div>
              <h1 style="margin:6px 0 0 0;font-size:20px;font-weight:800;color:#ffffff;">
                ${esc(opts.heading)}
              </h1>
              <p style="margin:4px 0 0 0;font-size:13px;opacity:0.92;">
                ${esc(opts.subHeading)}
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:24px 26px;">
              <p style="margin:0 0 14px 0;font-size:14px;color:#0f172a;">
                Hi <strong>${esc(opts.greetingName)}</strong>,
              </p>
              <p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#334155;">
                This is an automated confirmation reply from management (<strong>${esc(opts.decisionByEmail)}</strong>). Your ${esc(opts.categoryLower)} in Workora HRMS has been updated.
              </p>

              <div style="margin-bottom:16px;">
                <span style="display:inline-block;padding:5px 12px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:0.06em;background:${opts.badgeBg};color:${opts.badgeColor};border:1px solid ${opts.badgeBorder};">
                  ${esc(opts.badgeText)}
                </span>
              </div>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;overflow:hidden;">
                <tr>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;width:36%;">Employee</td>
                  <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:700;">${esc(opts.employeeName)}${esc(codePart)}</td>
                </tr>
                ${
                  opts.department
                    ? `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Department</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${esc(opts.department)}</td></tr>`
                    : ''
                }
                ${
                  opts.companyName
                    ? `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Company</td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${esc(opts.companyName)}</td></tr>`
                    : ''
                }
                ${detailRowsHtml}
                ${opts.extraRowsHtml || ''}
              </table>

              ${noteBlockHtml}

              <div style="margin-top:20px;">
                <a href="${esc(opts.frontendUrl)}"
                   style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:10px 20px;border-radius:8px;">
                  Open Workora HRMS
                </a>
              </div>
            </td>
          </tr>

          <tr>
            <td style="padding:14px 26px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
              ${esc(opts.footerText)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject: opts.subject,
    html,
    text: opts.textLines.filter(Boolean).join('\n'),
  };
}

export function renderRequestDecisionReplyEmail(params: {
  action: 'APPROVE' | 'REJECT';
  requestType: ApprovalRequestType;
  title: string;
  summaryLine: string;
  employeeName: string;
  employeeCode?: string | null;
  department?: string | null;
  companyName?: string | null;
  details: ApprovalRequestDetailItem[];
  decisionByEmail: string;
  approverName?: string | null;
  decisionNote?: string | null;
  decidedAtIso?: string;
  originalSubject?: string | null;
  frontendUrl: string;
}): { subject: string; html: string; text: string } {
  const isApproved = params.action === 'APPROVE';
  const statusLabel = isApproved ? 'APPROVED' : 'REJECTED';
  const categoryLabel = REQUEST_TYPE_LABELS[params.requestType] || params.requestType;
  const codePart = params.employeeCode ? ` (${params.employeeCode})` : '';

  const baseSubject = (params.originalSubject || '').trim()
    ? params.originalSubject!.trim()
    : `[Workora ${categoryLabel}] ${params.employeeName}${codePart} - ${params.summaryLine}`;
  const subject = /^re:/i.test(baseSubject)
    ? `${baseSubject} [${statusLabel}]`
    : `Re: ${baseSubject} [${statusLabel}]`;

  const decidedAtText = params.decidedAtIso
    ? new Date(params.decidedAtIso).toUTCString()
    : new Date().toUTCString();
  const noteText = (params.decisionNote || '').trim();
  const detailLines = (params.details || []).map((d) => `${d.label}: ${d.value}`).join('\n');

  const extraRowsHtml = `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Decision By</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${esc(params.approverName ? `${params.approverName} (${params.decisionByEmail})` : params.decisionByEmail)}</td>
    </tr>
    <tr>
      <td style="padding:8px 12px;color:#475569;font-size:12px;font-weight:700;text-transform:uppercase;">Updated At</td>
      <td style="padding:8px 12px;color:#0f172a;font-size:13px;">${esc(decidedAtText)}</td>
    </tr>`;

  return renderEmployeeStatusCardEmail({
    subject,
    headerBg: isApproved ? '#065f46' : '#991b1b',
    heading: `Your ${categoryLabel} Has Been ${isApproved ? 'Approved' : 'Rejected'}`,
    subHeading: params.title,
    greetingName: params.employeeName,
    decisionByEmail: params.decisionByEmail,
    categoryLower: categoryLabel.toLowerCase(),
    badgeText: statusLabel,
    badgeBg: isApproved ? '#ecfdf5' : '#fef2f2',
    badgeColor: isApproved ? '#065f46' : '#991b1b',
    badgeBorder: isApproved ? '#a7f3d0' : '#fecaca',
    employeeName: params.employeeName,
    employeeCode: params.employeeCode,
    department: params.department,
    companyName: params.companyName,
    details: params.details,
    extraRowsHtml,
    noteLabel: isApproved ? 'Management Note' : 'Rejection Note',
    noteText,
    footerText: `Reply sent from ${params.decisionByEmail} via Workora HRMS.`,
    frontendUrl: params.frontendUrl,
    textLines: [
      `LORDS & KINGS GROUP — WORKORA HRMS`,
      `${categoryLabel.toUpperCase()} ${statusLabel}: ${params.title}`,
      ``,
      `Hi ${params.employeeName},`,
      `Your ${categoryLabel.toLowerCase()} has been ${statusLabel} by management (${params.decisionByEmail}).`,
      ``,
      `Employee: ${params.employeeName}${codePart}`,
      params.companyName ? `Company: ${params.companyName}` : '',
      detailLines,
      `Updated At: ${decidedAtText}`,
      noteText ? `\nNote: ${noteText}` : '',
      ``,
      `View in Workora HRMS: ${params.frontendUrl}`,
    ],
  });
}

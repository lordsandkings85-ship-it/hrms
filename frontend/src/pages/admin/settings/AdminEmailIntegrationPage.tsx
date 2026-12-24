import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  Save,
  ShieldCheck,
  Unplug,
  AlertTriangle,
} from 'lucide-react';
import { adminEmailIntegrationApi } from '../../../api/client';
import { useToast } from '../../../components/ui/ToastProvider';

export default function AdminEmailIntegrationPage() {
  const { success: toastSuccess, error: toastError } = useToast();
  const qc = useQueryClient();

  const { data: settingsData, isLoading } = useQuery({
    queryKey: ['admin-email-settings'],
    queryFn: () => adminEmailIntegrationApi.getSettings(),
  });
  const { data: connData, isLoading: loadingConns } = useQuery({
    queryKey: ['admin-email-connections'],
    queryFn: () => adminEmailIntegrationApi.listConnections({ pageSize: 50 }),
  });
  const { data: logsData, isLoading: loadingLogs } = useQuery({
    queryKey: ['admin-email-logs'],
    queryFn: () => adminEmailIntegrationApi.listDeliveryLogs({ pageSize: 50 }),
  });
  const { data: dispatchData, isLoading: loadingDispatches } = useQuery({
    queryKey: ['admin-request-dispatches'],
    queryFn: () => adminEmailIntegrationApi.listRequestDispatches({ pageSize: 50 }),
  });

  const [autoSendEnabled, setAutoSendEnabled] = useState(true);
  const [sendRequestApprovalEmails, setSendRequestApprovalEmails] = useState(true);
  const [employeeCanEditCc, setEmployeeCanEditCc] = useState(true);
  const [requireConnectedMailbox, setRequireConnectedMailbox] = useState(false);
  const [requireOtpVerification, setRequireOtpVerification] = useState(false);
  const [gmailEnabled, setGmailEnabled] = useState(true);
  const [microsoftEnabled, setMicrosoftEnabled] = useState(true);
  const [permittedCcDomains, setPermittedCcDomains] = useState('');
  const [defaultCcText, setDefaultCcText] = useState('chidambaram.ms@gmail.com, mickyrocky@gmail.com');
  const [reportTemplateHeader, setReportTemplateHeader] = useState('');
  const [reportTemplateFooter, setReportTemplateFooter] = useState('');
  const [testMode, setTestMode] = useState(false);
  const [testRecipientOverride, setTestRecipientOverride] = useState('');

  // OAuth App Credentials (stored encrypted in backend; secrets are never returned on GET)
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleRedirectUri, setGoogleRedirectUri] = useState('');
  const [msClientId, setMsClientId] = useState('');
  const [msClientSecret, setMsClientSecret] = useState('');
  const [msTenantId, setMsTenantId] = useState('common');
  const [msRedirectUri, setMsRedirectUri] = useState('');
  const [applyToAllCompanies, setApplyToAllCompanies] = useState(true);

  // Management Reply Sender (hello@lordsandkingsagro.com -> employee personal mailbox on Approve/Reject)
  const [replyFromEmail, setReplyFromEmail] = useState('hello@lordsandkingsagro.com');
  const [replyTransportMode, setReplyTransportMode] = useState<'AUTO' | 'RESEND' | 'SMTP'>('AUTO');
  const [replyResendApiKey, setReplyResendApiKey] = useState('');
  const [replySmtpHost, setReplySmtpHost] = useState('smtp.hostinger.com');
  const [replySmtpPort, setReplySmtpPort] = useState(465);
  const [replySmtpUser, setReplySmtpUser] = useState('hello@lordsandkingsagro.com');
  const [replySmtpPass, setReplySmtpPass] = useState('');
  const [replyTestTargetEmail, setReplyTestTargetEmail] = useState('');

  useEffect(() => {
    if (!settingsData) return;
    const s = settingsData.settings || {};
    setAutoSendEnabled(s.autoSendEnabled !== false);
    setSendRequestApprovalEmails(s.sendRequestApprovalEmails !== false);
    setEmployeeCanEditCc(s.employeeCanEditCc !== false);
    setRequireConnectedMailbox(Boolean(s.requireConnectedMailbox));
    setRequireOtpVerification(Boolean(s.requireOtpVerification));
    setGmailEnabled(s.gmailEnabled !== false);
    setMicrosoftEnabled(s.microsoftEnabled !== false);
    setPermittedCcDomains(s.permittedCcDomains || '');
    setReportTemplateHeader(s.reportTemplateHeader || '');
    setReportTemplateFooter(s.reportTemplateFooter || '');
    setTestMode(Boolean(s.testMode));
    setTestRecipientOverride(s.testRecipientOverride || '');
    if (Array.isArray(settingsData.defaultCcRecipients)) {
      setDefaultCcText(settingsData.defaultCcRecipients.join(', '));
    }
    const apps = settingsData.oauthApps;
    if (apps?.google) {
      setGoogleClientId(apps.google.clientId || '');
      setGoogleRedirectUri(apps.google.redirectUri || '');
    }
    if (apps?.microsoft) {
      setMsClientId(apps.microsoft.clientId || '');
      setMsTenantId(apps.microsoft.tenantId || 'common');
      setMsRedirectUri(apps.microsoft.redirectUri || '');
    }
    const mgmt = settingsData.managementReply;
    if (mgmt) {
      setReplyFromEmail(mgmt.fromEmail || 'hello@lordsandkingsagro.com');
      setReplyTransportMode(mgmt.transportMode || 'AUTO');
      setReplySmtpHost(mgmt.smtpHost || 'smtp.hostinger.com');
      setReplySmtpPort(Number(mgmt.smtpPort || 465));
      setReplySmtpUser(mgmt.smtpUser || mgmt.fromEmail || 'hello@lordsandkingsagro.com');
    }
  }, [settingsData]);

  const saveOAuthMut = useMutation({
    mutationFn: () =>
      adminEmailIntegrationApi.updateOAuthApps({
        applyToAllCompanies,
        ...(googleClientId.trim()
          ? {
              googleClientId: googleClientId.trim(),
              ...(googleClientSecret.trim() ? { googleClientSecret: googleClientSecret.trim() } : {}),
              googleRedirectUri: googleRedirectUri.trim(),
            }
          : {}),
        ...(msClientId.trim()
          ? {
              microsoftClientId: msClientId.trim(),
              ...(msClientSecret.trim() ? { microsoftClientSecret: msClientSecret.trim() } : {}),
              microsoftTenantId: msTenantId.trim() || 'common',
              microsoftRedirectUri: msRedirectUri.trim(),
            }
          : {}),
      }),
    onSuccess: () => {
      setGoogleClientSecret('');
      setMsClientSecret('');
      toastSuccess('OAuth App credentials saved & encrypted. Connect Gmail / Outlook is now ready!');
      qc.invalidateQueries({ queryKey: ['admin-email-settings'] });
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to save OAuth credentials'),
  });

  const saveMut = useMutation({
    mutationFn: () =>
      adminEmailIntegrationApi.updateSettings({
        autoSendEnabled,
        sendRequestApprovalEmails,
        employeeCanEditCc,
        requireConnectedMailbox,
        requireOtpVerification,
        gmailEnabled,
        microsoftEnabled,
        permittedCcDomains,
        reportTemplateHeader,
        reportTemplateFooter,
        testMode,
        testRecipientOverride,
        defaultCcRecipients: defaultCcText
          .split(/[,;\s]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      toastSuccess('Company email integration policy saved.');
      qc.invalidateQueries({ queryKey: ['admin-email-settings'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to save policy'),
  });

  const disconnectMut = useMutation({
    mutationFn: (employeeId: string) =>
      adminEmailIntegrationApi.disconnectEmployee(employeeId, 'Disconnected by administrator'),
    onSuccess: () => {
      toastSuccess('Employee mailbox connection revoked and cleared.');
      qc.invalidateQueries({ queryKey: ['admin-email-connections'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to disconnect'),
  });

  const retryMut = useMutation({
    mutationFn: (logId: string) => adminEmailIntegrationApi.retryDeliveryLog(logId),
    onSuccess: () => {
      toastSuccess('Delivery retry triggered.');
      qc.invalidateQueries({ queryKey: ['admin-email-logs'] });
    },
    onError: (e: any) => toastError(e?.message || 'Retry failed'),
  });

  const retryDispatchMut = useMutation({
    mutationFn: (dispatchId: string) => adminEmailIntegrationApi.retryRequestDispatch(dispatchId),
    onSuccess: () => {
      toastSuccess('Request approval email retry triggered.');
      qc.invalidateQueries({ queryKey: ['admin-request-dispatches'] });
    },
    onError: (e: any) => toastError(e?.message || 'Retry failed'),
  });

  const testLeaveMailMut = useMutation({
    mutationFn: (employeeId?: string) => adminEmailIntegrationApi.sendTestLeaveEmail(employeeId),
    onSuccess: (res: any) => {
      toastSuccess(
        `Test Leave email sent from ${res.from} to ${res.to?.join(', ')} (No CC).`,
      );
    },
    onError: (e: any) => toastError(e?.message || 'Failed to send test Leave mail'),
  });

  const saveMgmtReplyMut = useMutation({
    mutationFn: () =>
      adminEmailIntegrationApi.updateManagementReply({
        fromEmail: replyFromEmail.trim() || 'hello@lordsandkingsagro.com',
        transportMode: replyTransportMode,
        ...(replyResendApiKey.trim() ? { resendApiKey: replyResendApiKey.trim() } : {}),
        smtpHost: replySmtpHost.trim() || 'smtp.hostinger.com',
        smtpPort: Number(replySmtpPort) || 465,
        smtpSecure: Number(replySmtpPort) === 465,
        smtpUser: replySmtpUser.trim() || replyFromEmail.trim() || 'hello@lordsandkingsagro.com',
        ...(replySmtpPass.trim() ? { smtpPass: replySmtpPass.trim() } : {}),
        applyToAllCompanies,
      }),
    onSuccess: () => {
      setReplyResendApiKey('');
      setReplySmtpPass('');
      toastSuccess('Management reply sender settings saved.');
      qc.invalidateQueries({ queryKey: ['admin-email-settings'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to save management reply sender'),
  });

  const testReplyMailMut = useMutation({
    mutationFn: () =>
      adminEmailIntegrationApi.sendTestReplyEmail(
        replyTestTargetEmail.trim() ? { toEmail: replyTestTargetEmail.trim() } : undefined,
      ),
    onSuccess: (res: any) => {
      toastSuccess(`Test decision reply sent from ${res.from} to ${res.to} via ${res.transport}.`);
    },
    onError: (e: any) => toastError(e?.message || 'Failed to send test reply mail'),
  });

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="animate-spin" size={18} /> Loading Admin Email Integration settings...
      </div>
    );
  }

  const readiness = settingsData?.providerReadiness || {};

  return (
    <div className="page-container max-w-6xl mx-auto space-y-6">
      {/* Settings Header */}
      <div
        className="rounded-2xl border p-6 space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500">
              <ShieldCheck size={24} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)]">
                Admin · Email Integration &amp; Checkout Reports
              </h1>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
                Manage company-wide defaults, CC policies, OAuth readiness, connected employee mailboxes, and delivery logs.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => testLeaveMailMut.mutate(undefined)}
              disabled={testLeaveMailMut.isPending}
              title="Send a [TEST] Leave email strictly to hello@lordsandkingsagro.com with zero CC recipients"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-500/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {testLeaveMailMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
              Test Leave Mail (No CC)
            </button>
            <button
              type="button"
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {saveMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save Policy
            </button>
          </div>
        </div>

        {/* Provider Readiness */}
        <div className="flex flex-wrap gap-2 text-xs">
          {[
            { label: 'Resend OTP', ok: readiness.resendConfigured, note: readiness.resendConfigured ? 'Configured (Env)' : 'Optional / Off' },
            {
              label: 'Google Gmail OAuth',
              ok: readiness.gmailConfigured,
              note: (() => {
                if (!readiness.gmailConfigured) return 'Needs Client ID & Secret below';
                return readiness.gmailSource === 'ENV'
                  ? 'Configured (Server Env)'
                  : 'Configured (Admin DB)';
              })(),
            },
            {
              label: 'Microsoft Graph OAuth',
              ok: readiness.microsoftConfigured,
              note: (() => {
                if (!readiness.microsoftConfigured) return 'Needs Client ID & Secret below';
                return readiness.microsoftSource === 'ENV'
                  ? 'Configured (Server Env)'
                  : 'Configured (Admin DB)';
              })(),
            },
            {
              label: 'Management Decision Reply',
              ok: Boolean(readiness.managementReplyConfigured),
              note: readiness.managementReplyConfigured
                ? `Active (${readiness.managementReplySource})`
                : 'Needs Resend API Key or SMTP below',
            },
          ].map((item) => (
            <span
              key={item.label}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-semibold ${
                item.ok
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
              }`}
            >
              {item.ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
              {item.label}: {item.note}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[var(--border)]">
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Fixed Primary Recipient (To)
            </label>
            <input
              type="text"
              readOnly
              value={settingsData?.fixedTo || 'hello@lordsandkingsagro.com'}
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm font-mono text-[var(--text-muted)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Company Default CC Recipients (comma-separated)
            </label>
            <input
              type="text"
              value={defaultCcText}
              onChange={(e) => setDefaultCcText(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Permitted CC Domains (optional, comma-separated; empty = all valid domains)
            </label>
            <input
              type="text"
              value={permittedCcDomains}
              onChange={(e) => setPermittedCcDomains(e.target.value)}
              placeholder="lordsandkingsagro.com, gmail.com"
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Report Template Header
            </label>
            <input
              type="text"
              value={reportTemplateHeader}
              onChange={(e) => setReportTemplateHeader(e.target.value)}
              placeholder="DAILY WORK REPORT"
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Report Template Footer
            </label>
            <input
              type="text"
              value={reportTemplateFooter}
              onChange={(e) => setReportTemplateFooter(e.target.value)}
              placeholder="Automatically generated by Workora HRMS."
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={autoSendEnabled} onChange={(e) => setAutoSendEnabled(e.target.checked)} />
            <span>Enable automatic checkout emails</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input
              type="checkbox"
              checked={sendRequestApprovalEmails}
              onChange={(e) => setSendRequestApprovalEmails(e.target.checked)}
            />
            <span>Auto-email Leave &amp; Permission requests (with Accept/Reject)</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={employeeCanEditCc} onChange={(e) => setEmployeeCanEditCc(e.target.checked)} />
            <span>Allow employees to edit CC recipients</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={requireConnectedMailbox} onChange={(e) => setRequireConnectedMailbox(e.target.checked)} />
            <span>Require connected mailbox (audit reminder)</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={requireOtpVerification} onChange={(e) => setRequireOtpVerification(e.target.checked)} />
            <span>Require Resend OTP before OAuth</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={gmailEnabled} onChange={(e) => setGmailEnabled(e.target.checked)} />
            <span>Enable Gmail OAuth</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={microsoftEnabled} onChange={(e) => setMicrosoftEnabled(e.target.checked)} />
            <span>Enable Outlook / Microsoft OAuth</span>
          </label>
          <label className="flex items-center gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] cursor-pointer">
            <input type="checkbox" checked={testMode} onChange={(e) => setTestMode(e.target.checked)} />
            <span>Enable Test Mode (send only to To address — suppress all CCs)</span>
          </label>
        </div>

        {testMode && (
          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
              Test Mode Primary Recipient Override
            </label>
            <input
              type="email"
              value={testRecipientOverride}
              onChange={(e) => setTestRecipientOverride(e.target.value)}
              placeholder="qa-inbox@lordsandkingsagro.com"
              className="w-full max-w-md px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
            />
          </div>
        )}
      </div>

      {/* OAuth App Credentials Card (Encrypted Server-Side Storage) */}
      <div
        className="rounded-2xl border p-6 space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              OAuth App Credentials (Gmail &amp; Outlook)
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Save your Google / Microsoft OAuth App Client ID and Client Secret directly here (AES-256-GCM encrypted in MySQL) — or set them as Render environment variables. Secrets are never sent back to the browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={applyToAllCompanies}
                onChange={(e) => setApplyToAllCompanies(e.target.checked)}
              />
              <span>Apply to all group companies</span>
            </label>
            <button
              type="button"
              onClick={() => saveOAuthMut.mutate()}
              disabled={saveOAuthMut.isPending || (!googleClientId.trim() && !msClientId.trim())}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {saveOAuthMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save OAuth Credentials
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Google Gmail OAuth */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--text-primary)]">Google Gmail OAuth 2.0</span>
              {settingsData?.oauthApps?.google?.source === 'ENV' ? (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                  Active via Render Env
                </span>
              ) : settingsData?.oauthApps?.google?.hasClientSecret ? (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                  Saved Encrypted in DB
                </span>
              ) : (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                  Not Configured
                </span>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">Google Client ID</label>
              <input
                type="text"
                value={googleClientId}
                onChange={(e) => setGoogleClientId(e.target.value)}
                placeholder="999639519048-....apps.googleusercontent.com"
                disabled={settingsData?.oauthApps?.google?.source === 'ENV'}
                className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                Google Client Secret {settingsData?.oauthApps?.google?.hasClientSecret ? '(Saved — leave blank to keep)' : ''}
              </label>
              <input
                type="password"
                value={googleClientSecret}
                onChange={(e) => setGoogleClientSecret(e.target.value)}
                placeholder={settingsData?.oauthApps?.google?.hasClientSecret ? '•••••••• (already saved)' : 'GOCSPX-...'}
                disabled={settingsData?.oauthApps?.google?.source === 'ENV'}
                className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                Authorized Redirect URI (must match Google Cloud Console)
              </label>
              <input
                type="text"
                value={googleRedirectUri}
                onChange={(e) => setGoogleRedirectUri(e.target.value)}
                placeholder="https://hrms-backend-rl2c.onrender.com/api/v1/email-integration/gmail/callback"
                disabled={settingsData?.oauthApps?.google?.source === 'ENV'}
                className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
          </div>

          {/* Microsoft Outlook OAuth */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--text-primary)]">Microsoft Outlook / 365 OAuth</span>
              {settingsData?.oauthApps?.microsoft?.source === 'ENV' ? (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                  Active via Render Env
                </span>
              ) : settingsData?.oauthApps?.microsoft?.hasClientSecret ? (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                  Saved Encrypted in DB
                </span>
              ) : (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400">
                  Optional / Not Configured
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">Microsoft Client ID</label>
                <input
                  type="text"
                  value={msClientId}
                  onChange={(e) => setMsClientId(e.target.value)}
                  placeholder="Application (client) ID"
                  disabled={settingsData?.oauthApps?.microsoft?.source === 'ENV'}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">Tenant ID</label>
                <input
                  type="text"
                  value={msTenantId}
                  onChange={(e) => setMsTenantId(e.target.value)}
                  placeholder="common"
                  disabled={settingsData?.oauthApps?.microsoft?.source === 'ENV'}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                Microsoft Client Secret {settingsData?.oauthApps?.microsoft?.hasClientSecret ? '(Saved — leave blank to keep)' : ''}
              </label>
              <input
                type="password"
                value={msClientSecret}
                onChange={(e) => setMsClientSecret(e.target.value)}
                placeholder={settingsData?.oauthApps?.microsoft?.hasClientSecret ? '•••••••• (already saved)' : 'Client secret value'}
                disabled={settingsData?.oauthApps?.microsoft?.source === 'ENV'}
                className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                Authorized Redirect URI (must match Microsoft Entra)
              </label>
              <input
                type="text"
                value={msRedirectUri}
                onChange={(e) => setMsRedirectUri(e.target.value)}
                placeholder="https://hrms-backend-rl2c.onrender.com/api/v1/email-integration/outlook/callback"
                disabled={settingsData?.oauthApps?.microsoft?.source === 'ENV'}
                className="w-full px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Management Reply Sender Card */}
      <div
        className="rounded-2xl border p-6 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Management Decision Reply Sender (From: {replyFromEmail || 'hello@lordsandkingsagro.com'})
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Automatically replies to the employee&apos;s personal mailbox after a request is Approved or Rejected. Uses HTTPS (Resend API / OAuth) or Hostinger SMTP. Rejection reasons are optional.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => testReplyMailMut.mutate()}
              disabled={testReplyMailMut.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {testReplyMailMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
              Test Reply Mail
            </button>
            <button
              type="button"
              onClick={() => saveMgmtReplyMut.mutate()}
              disabled={saveMgmtReplyMut.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {saveMgmtReplyMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save Reply Sender
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              Management Sender Email (From)
            </label>
            <input
              type="email"
              value={replyFromEmail}
              onChange={(e) => setReplyFromEmail(e.target.value)}
              placeholder="hello@lordsandkingsagro.com"
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              Delivery Transport
            </label>
            <select
              value={replyTransportMode}
              onChange={(e) => setReplyTransportMode(e.target.value as 'AUTO' | 'RESEND' | 'SMTP')}
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs text-[var(--text-primary)]"
            >
              <option value="AUTO">Auto (OAuth → Resend HTTPS → SMTP)</option>
              <option value="RESEND">Resend HTTPS API (Port 443)</option>
              <option value="SMTP">Hostinger / Direct SMTP</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              Resend API Key {settingsData?.managementReply?.hasResendApiKey ? '(Configured — leave blank to keep)' : '(Recommended on Render Free)'}
            </label>
            <input
              type="password"
              value={replyResendApiKey}
              onChange={(e) => setReplyResendApiKey(e.target.value)}
              placeholder={settingsData?.managementReply?.hasResendApiKey ? '•••••••• (already configured)' : 're_...'}
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              SMTP Host (Optional Fallback)
            </label>
            <input
              type="text"
              value={replySmtpHost}
              onChange={(e) => setReplySmtpHost(e.target.value)}
              placeholder="smtp.hostinger.com"
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              SMTP Port &amp; Username
            </label>
            <div className="flex gap-2">
              <input
                type="number"
                value={replySmtpPort}
                onChange={(e) => setReplySmtpPort(Number(e.target.value) || 465)}
                className="w-24 px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
              />
              <input
                type="text"
                value={replySmtpUser}
                onChange={(e) => setReplySmtpUser(e.target.value)}
                placeholder="hello@lordsandkingsagro.com"
                className="flex-1 px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
              SMTP Password {settingsData?.managementReply?.hasSmtpPass ? '(Saved — leave blank to keep)' : ''}
            </label>
            <input
              type="password"
              value={replySmtpPass}
              onChange={(e) => setReplySmtpPass(e.target.value)}
              placeholder={settingsData?.managementReply?.hasSmtpPass ? '•••••••• (already saved)' : 'Hostinger mailbox password'}
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <input
            type="email"
            value={replyTestTargetEmail}
            onChange={(e) => setReplyTestTargetEmail(e.target.value)}
            placeholder="Optional Test Recipient email (defaults to connected employee mailbox)"
            className="flex-1 min-w-[260px] max-w-md px-3 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] text-xs text-[var(--text-primary)]"
          />
          <span className="text-[11px] text-[var(--text-muted)]">
            Active transport: <strong>{settingsData?.managementReply?.effectiveSource || 'NONE'}</strong>
          </span>
        </div>
      </div>

      {/* Connected Employee Mailboxes */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Mail size={16} className="text-emerald-500" /> Employee Mailbox Connections
          </h2>
          <span className="text-xs text-[var(--text-muted)]">{connData?.total ?? 0} total</span>
        </div>

        {loadingConns ? (
          <div className="py-6 flex justify-center"><Loader2 className="animate-spin" size={18} /></div>
        ) : !connData?.items?.length ? (
          <p className="text-xs text-[var(--text-muted)]">No employees have initiated mailbox verification yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-secondary)] uppercase text-[10px]">
                  <th className="py-2 pr-3">Employee</th>
                  <th className="py-2 pr-3">Provider</th>
                  <th className="py-2 pr-3">Verified Email</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Error</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {connData.items.map((c: any) => (
                  <tr key={c.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)]">
                      {c.employee?.firstName} {c.employee?.lastName} ({c.employee?.employeeCode})
                    </td>
                    <td className="py-2.5 pr-3">{c.provider}</td>
                    <td className="py-2.5 pr-3 font-mono">{c.normalizedEmail || '—'}</td>
                    <td className="py-2.5 pr-3 font-bold">{c.status}</td>
                    <td className="py-2.5 pr-3 text-rose-400 max-w-[240px] truncate">{c.lastErrorMessage || '—'}</td>
                    <td className="py-2.5 text-right space-x-2">
                      {c.status === 'CONNECTED' && (
                        <button
                          type="button"
                          onClick={() => testLeaveMailMut.mutate(c.employeeId)}
                          disabled={testLeaveMailMut.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300 font-bold cursor-pointer"
                        >
                          <Mail size={11} /> Test Leave Mail
                        </button>
                      )}
                      {c.status !== 'DISCONNECTED' && c.status !== 'NOT_CONNECTED' && (
                        <button
                          type="button"
                          onClick={() => disconnectMut.mutate(c.employeeId)}
                          disabled={disconnectMut.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 font-bold cursor-pointer"
                        >
                          <Unplug size={11} /> Disconnect
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delivery Logs */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--text-primary)]">Checkout Email Delivery Logs</h2>
          <span className="text-xs text-[var(--text-muted)]">{logsData?.total ?? 0} logs</span>
        </div>

        {loadingLogs ? (
          <div className="py-6 flex justify-center"><Loader2 className="animate-spin" size={18} /></div>
        ) : !logsData?.items?.length ? (
          <p className="text-xs text-[var(--text-muted)]">No delivery logs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-secondary)] uppercase text-[10px]">
                  <th className="py-2 pr-3">Employee</th>
                  <th className="py-2 pr-3">Sender</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Attempts</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {logsData.items.map((l: any) => (
                  <tr key={l.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)]">
                      {l.employee?.firstName} {l.employee?.lastName} ({l.employee?.employeeCode})
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{l.authenticatedSender || '—'}</td>
                    <td className="py-2.5 pr-3 max-w-[260px] truncate" title={l.subject}>{l.subject}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-bold">{l.status}</span>
                      {l.safeErrorMessage && (
                        <div className="text-[11px] text-rose-400 max-w-[240px] truncate" title={l.safeErrorMessage}>
                          {l.safeErrorMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{l.attemptCount}</td>
                    <td className="py-2.5 text-right">
                      {!l.isTest && l.reportId && ['FAILED', 'SKIPPED', 'RETRYING'].includes(l.status) && (
                        <button
                          type="button"
                          onClick={() => retryMut.mutate(l.id)}
                          disabled={retryMut.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] font-bold cursor-pointer"
                        >
                          <RefreshCw size={11} /> Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Request Approval Email Dispatches */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Request Approval Email Dispatches (Leave, Permission &amp; Attendance)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Tracks employee-sent request emails containing Accept / Reject action buttons.
            </p>
          </div>
          <span className="text-xs text-[var(--text-muted)]">{dispatchData?.total ?? 0} dispatches</span>
        </div>

        {loadingDispatches ? (
          <div className="py-6 flex justify-center"><Loader2 className="animate-spin" size={18} /></div>
        ) : !dispatchData?.items?.length ? (
          <p className="text-xs text-[var(--text-muted)]">No request approval emails dispatched yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-secondary)] uppercase text-[10px]">
                  <th className="py-2 pr-3">Employee</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Sender</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {dispatchData.items.map((d: any) => (
                  <tr key={d.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)]">
                      {d.employee?.firstName} {d.employee?.lastName} ({d.employee?.employeeCode})
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-bold">{d.requestType}</td>
                    <td className="py-2.5 pr-3 font-mono">{d.authenticatedSender || '—'}</td>
                    <td className="py-2.5 pr-3 max-w-[260px] truncate" title={d.subject}>{d.subject}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-bold">{d.status}</span>
                      {d.safeErrorMessage && (
                        <div className="text-[11px] text-rose-400 max-w-[240px] truncate" title={d.safeErrorMessage}>
                          {d.safeErrorMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      {['FAILED', 'SKIPPED', 'RETRYING'].includes(d.status) && (
                        <button
                          type="button"
                          onClick={() => retryDispatchMut.mutate(d.id)}
                          disabled={retryDispatchMut.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] font-bold cursor-pointer"
                        >
                          <RefreshCw size={11} /> Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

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

  const [autoSendEnabled, setAutoSendEnabled] = useState(true);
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

  useEffect(() => {
    if (!settingsData) return;
    const s = settingsData.settings || {};
    setAutoSendEnabled(s.autoSendEnabled !== false);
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
  }, [settingsData]);

  const saveMut = useMutation({
    mutationFn: () =>
      adminEmailIntegrationApi.updateSettings({
        autoSendEnabled,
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

        {/* Provider Readiness */}
        <div className="flex flex-wrap gap-2 text-xs">
          {[
            { label: 'Resend OTP', ok: readiness.resendConfigured },
            { label: 'Google Gmail OAuth', ok: readiness.gmailConfigured },
            { label: 'Microsoft Graph OAuth', ok: readiness.microsoftConfigured },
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
              {item.label}: {item.ok ? 'Configured' : 'Missing Env Keys'}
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
            <span>Enable company Test Mode</span>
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
                    <td className="py-2.5 text-right">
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
    </div>
  );
}

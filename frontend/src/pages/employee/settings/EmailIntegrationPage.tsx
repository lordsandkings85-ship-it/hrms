import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Edit2,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react';
import { dailyReportsApi, emailIntegrationApi } from '../../../api/client';
import { useToast } from '../../../components/ui/ToastProvider';
import { useAuthStore } from '../../../store/useAuthStore';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STATUS_BADGES: Record<string, { label: string; bg: string; border: string; text: string }> = {
  CONNECTED: { label: 'Connected', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', text: '#10b981' },
  OTP_VERIFIED: { label: 'Email Verified (Step 2 Pending)', bg: 'rgba(14,165,233,0.12)', border: 'rgba(14,165,233,0.3)', text: '#0ea5e9' },
  OTP_PENDING: { label: 'OTP Sent', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', text: '#f59e0b' },
  OAUTH_PENDING: { label: 'Waiting for OAuth', bg: 'rgba(99,102,241,0.12)', border: 'rgba(99,102,241,0.3)', text: '#818cf8' },
  REAUTH_REQUIRED: { label: 'Reauthorization Required', bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.3)', text: '#ef4444' },
  TOKEN_EXPIRED: { label: 'Token Expired', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', text: '#f59e0b' },
  DISCONNECTED: { label: 'Disconnected', bg: 'rgba(148,163,184,0.12)', border: 'rgba(148,163,184,0.3)', text: '#94a3b8' },
  ERROR: { label: 'Attention Needed', bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.3)', text: '#ef4444' },
  NOT_CONNECTED: { label: 'Not Connected', bg: 'rgba(148,163,184,0.12)', border: 'rgba(148,163,184,0.3)', text: '#94a3b8' },
};

const DELIVERY_TONES: Record<string, string> = {
  SENT: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  ACCEPTED_BY_PROVIDER: 'bg-sky-500/10 text-sky-400 border-sky-500/30',
  DELIVERY_CONFIRMED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  PENDING: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  PROCESSING: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
  RETRYING: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  SKIPPED: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
  FAILED: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
};

function fmtDateTime(v?: string | null) {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function EmailIntegrationPage() {
  const { success: toastSuccess, error: toastError } = useToast();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const authUser = useAuthStore((s) => s.user);
  const isAdmin = Boolean(authUser?.isSuperAdmin || /admin|hr/i.test(authUser?.role?.name || ''));

  const [emailInput, setEmailInput] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<'GMAIL' | 'MICROSOFT'>('GMAIL');
  const [otpInput, setOtpInput] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [otpVerifiedEmail, setOtpVerifiedEmail] = useState<string | null>(null);
  const [ccDraft, setCcDraft] = useState<string[]>([]);
  const [newCcEmail, setNewCcEmail] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingEmail, setEditingEmail] = useState('');
  const [ccDirty, setCcDirty] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const { data: statusData, isLoading, refetch: refetchStatus } = useQuery({
    queryKey: ['email-integration-status'],
    queryFn: () => emailIntegrationApi.getStatus(),
    refetchInterval: (q) => (q.state.data?.status === 'OAUTH_PENDING' ? 3000 : false),
  });

  const { data: reportsData, isLoading: loadingReports } = useQuery({
    queryKey: ['my-daily-checkout-reports', page],
    queryFn: () => dailyReportsApi.listMine(page, 10),
  });

  useEffect(() => {
    const oauthResult = searchParams.get('oauth');
    const reason = searchParams.get('reason');
    if (oauthResult === 'success') {
      toastSuccess('Mailbox verified and connected for automatic daily reports!');
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
      setSearchParams({}, { replace: true });
    } else if (oauthResult === 'error') {
      const msg =
        reason === 'mailbox_mismatch'
          ? 'The authorized Gmail/Outlook account did not match your OTP-verified email.'
          : reason === 'expired_or_replayed_state'
            ? 'OAuth authorization session expired. Please authorize again.'
            : `OAuth connection failed (${reason || 'cancelled'}).`;
      setInlineError(msg);
      toastError(msg);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, qc, toastSuccess, toastError]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  useEffect(() => {
    if (!statusData) return;
    if (!emailInput && (statusData.pendingEmail || statusData.connectedEmail)) {
      setEmailInput(statusData.pendingEmail || statusData.connectedEmail);
    }
    if (statusData.pendingOtpVerified && statusData.pendingEmail) {
      setOtpVerifiedEmail(statusData.pendingEmail);
    }
    if (!ccDirty && Array.isArray(statusData.cc?.effectiveCc)) {
      setCcDraft(statusData.cc.effectiveCc);
    }
  }, [statusData, ccDirty, emailInput]);

  const requestOtpMut = useMutation({
    mutationFn: () =>
      emailIntegrationApi.requestOtp({ email: emailInput.trim(), provider: selectedProvider }),
    onMutate: () => setInlineError(null),
    onSuccess: (res) => {
      setCooldown(res.cooldownSeconds || 60);
      setOtpVerifiedEmail(null);
      toastSuccess(`6-digit verification code sent to ${res.email}`);
      refetchStatus();
    },
    onError: (e: any) => {
      const msg = e?.message || 'Could not send OTP code';
      setInlineError(msg);
      toastError(msg);
    },
  });

  const verifyOtpMut = useMutation({
    mutationFn: () =>
      emailIntegrationApi.verifyOtp({ email: emailInput.trim(), otp: otpInput.trim() }),
    onMutate: () => setInlineError(null),
    onSuccess: (res) => {
      setOtpVerifiedEmail(res.email);
      setOtpInput('');
      toastSuccess(`Email ${res.email} verified! Continue to authorize Gmail or Outlook.`);
      refetchStatus();
    },
    onError: (e: any) => {
      const msg = e?.message || 'Verification failed';
      setInlineError(msg);
      toastError(msg);
    },
  });

  const startOAuth = async (fn: () => Promise<{ authorizationUrl: string }>) => {
    setInlineError(null);
    try {
      const res = await fn();
      if ((window as any).electronAPI?.openExternal) {
        await (window as any).electronAPI.openExternal(res.authorizationUrl);
        refetchStatus();
        toastSuccess('Complete authorization in your browser; Workora will update automatically.');
      } else {
        window.location.href = res.authorizationUrl;
      }
    } catch (e: any) {
      const msg = e?.message || 'Unable to start OAuth authorization';
      setInlineError(msg);
      toastError(msg);
    }
  };

  const disconnectMut = useMutation({
    mutationFn: () => emailIntegrationApi.disconnect(),
    onSuccess: () => {
      setConfirmDisconnect(false);
      setOtpVerifiedEmail(null);
      toastSuccess('Personal mailbox disconnected. Automatic checkout emails are now paused.');
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to disconnect mailbox'),
  });

  const testEmailMut = useMutation({
    mutationFn: () => emailIntegrationApi.sendTest('both'),
    onMutate: () => setInlineError(null),
    onSuccess: (res) => {
      const leaveOk = res?.leaveTest?.ok;
      toastSuccess(
        leaveOk
          ? `Test Daily Report & Leave Request emails sent from ${res.from} to ${res.to} (No CC).`
          : `Test email (${res.status}) sent from ${res.from} to ${res.to}`,
      );
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => {
      const msg = e?.message || 'Test email failed';
      setInlineError(msg);
      toastError(msg);
    },
  });

  const testLeaveEmailMut = useMutation({
    mutationFn: () => emailIntegrationApi.sendTestLeave(),
    onMutate: () => setInlineError(null),
    onSuccess: (res) => {
      toastSuccess(`Test Leave email sent from ${res.from} to ${res.to?.join(', ')} (No CC).`);
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => {
      const msg = e?.message || 'Test Leave email failed';
      setInlineError(msg);
      toastError(msg);
    },
  });

  const saveCcMut = useMutation({
    mutationFn: (payload: { ccRecipients?: string[]; useCompanyDefaults?: boolean }) =>
      emailIntegrationApi.updateCc(payload),
    onSuccess: (res) => {
      setCcDirty(false);
      if (Array.isArray(res?.effectiveCc)) setCcDraft(res.effectiveCc);
      toastSuccess('CC recipients saved');
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to save CC recipients'),
  });

  const retryMut = useMutation({
    mutationFn: (reportId: string) => dailyReportsApi.retryEmail(reportId),
    onSuccess: () => {
      toastSuccess('Report email retry queued/dispatched');
      qc.invalidateQueries({ queryKey: ['my-daily-checkout-reports'] });
      qc.invalidateQueries({ queryKey: ['email-integration-status'] });
    },
    onError: (e: any) => toastError(e?.message || 'Retry failed'),
  });

  const connStatus = statusData?.status || 'NOT_CONNECTED';
  const badge = STATUS_BADGES[connStatus] || STATUS_BADGES.NOT_CONNECTED;
  const fixedTo = statusData?.fixedTo || 'hello@lordsandkingsagro.com';
  const canEditCc = statusData?.cc?.employeeCanEditCc !== false;
  const isConnected = connStatus === 'CONNECTED';
  const otpRequired = Boolean(statusData?.policy?.otpRequired);
  const resendConfigured = Boolean(statusData?.policy?.resendConfigured);
  const canAuthorizeOAuth = !otpRequired || Boolean(otpVerifiedEmail || statusData?.pendingOtpVerified);
  const companyGmailEnabled = statusData?.policy?.companyGmailEnabled !== false;
  const companyMsEnabled = statusData?.policy?.companyMicrosoftEnabled !== false;
  const gmailReady = Boolean(statusData?.policy?.gmailConfigured ?? statusData?.policy?.gmailEnabled);
  const msReady = Boolean(statusData?.policy?.microsoftConfigured ?? statusData?.policy?.microsoftEnabled);
  const gmailButtonDisabled = !canAuthorizeOAuth || !companyGmailEnabled || !gmailReady;
  const msButtonDisabled = !canAuthorizeOAuth || !companyMsEnabled || !msReady;

  const handleAddCc = () => {
    const clean = newCcEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) {
      toastError('Enter a valid email address');
      return;
    }
    if (clean === fixedTo.toLowerCase()) {
      toastError(`${fixedTo} is already the fixed primary recipient (To)`);
      return;
    }
    if (ccDraft.includes(clean)) {
      toastError('This email is already in the CC list');
      return;
    }
    setCcDraft([...ccDraft, clean]);
    setNewCcEmail('');
    setCcDirty(true);
  };

  const handleSaveInlineEdit = (idx: number) => {
    const clean = editingEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) {
      toastError('Invalid email address');
      return;
    }
    if (clean === fixedTo.toLowerCase()) {
      toastError(`${fixedTo} is already the fixed primary recipient`);
      return;
    }
    if (ccDraft.some((c, i) => i !== idx && c === clean)) {
      toastError('Duplicate CC address');
      return;
    }
    const next = [...ccDraft];
    next[idx] = clean;
    setCcDraft(next);
    setEditingIdx(null);
    setCcDirty(true);
  };

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center gap-3 text-sm text-[var(--text-muted)]">
        <Loader2 className="animate-spin" size={18} /> Loading email integration...
      </div>
    );
  }

  return (
    <div className="page-container max-w-5xl mx-auto space-y-6">
      {/* Header & Connection Status */}
      <div
        className="rounded-2xl border p-6 shadow-sm space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500 shrink-0">
              <Mail size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  Email Integration
                </h1>
                <span
                  className="text-xs font-bold px-2.5 py-0.5 rounded-full border"
                  style={{ background: badge.bg, borderColor: badge.border, color: badge.text }}
                >
                  {badge.label}
                </span>
              </div>
              <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
                Verify your personal Gmail or Outlook mailbox so daily work reports are emailed from your own address at checkout.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => refetchStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
          >
            <RefreshCw size={13} /> Refresh Status
          </button>
        </div>

        {/* Status Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-[var(--border)] text-xs">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="text-[10px] font-bold uppercase opacity-70 text-[var(--text-secondary)]">Provider</div>
            <div className="mt-1 font-bold text-sm text-[var(--text-primary)]">
              {statusData?.provider === 'MICROSOFT' ? 'Microsoft Outlook / 365' : statusData?.provider === 'GMAIL' ? 'Google Gmail' : 'Not Selected'}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="text-[10px] font-bold uppercase opacity-70 text-[var(--text-secondary)]">Verified Mailbox</div>
            <div className="mt-1 font-bold text-sm text-[var(--text-primary)] truncate">
              {statusData?.connectedEmail || statusData?.pendingEmail || '—'}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="text-[10px] font-bold uppercase opacity-70 text-[var(--text-secondary)]">Connected At</div>
            <div className="mt-1 font-semibold text-[var(--text-primary)]">{fmtDateTime(statusData?.connectedAt)}</div>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="text-[10px] font-bold uppercase opacity-70 text-[var(--text-secondary)]">Last Delivery</div>
            <div className="mt-1 font-semibold text-[var(--text-primary)]">
              {statusData?.latestDelivery
                ? `${statusData.latestDelivery.status} (${fmtDateTime(statusData.latestDelivery.sentAt || statusData.latestDelivery.acceptedAt || statusData.latestDelivery.createdAt)})`
                : 'No emails yet'}
            </div>
          </div>
        </div>

        {(inlineError || statusData?.lastErrorMessage) && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-start gap-2.5">
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-500" />
            <span>{inlineError || statusData?.lastErrorMessage}</span>
          </div>
        )}

        {isConnected && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => testEmailMut.mutate()}
                disabled={testEmailMut.isPending || testLeaveEmailMut.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 cursor-pointer"
              >
                {testEmailMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                Send Test Email
              </button>
              <button
                type="button"
                onClick={() => testLeaveEmailMut.mutate()}
                disabled={testLeaveEmailMut.isPending || testEmailMut.isPending}
                title="Send a [TEST] Leave Request approval email only to hello@lordsandkingsagro.com (No CC)"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border border-indigo-500/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 disabled:opacity-60 cursor-pointer"
              >
                {testLeaveEmailMut.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                Test Leave Mail (No CC)
              </button>
              <button
                type="button"
                onClick={() => startOAuth(() => emailIntegrationApi.reconnect(statusData?.provider || 'GMAIL'))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-primary)] hover:border-sky-500/40 cursor-pointer"
              >
                <RefreshCw size={13} /> Reconnect
              </button>
            </div>

            {!confirmDisconnect ? (
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border border-rose-500/25 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 cursor-pointer"
              >
                <Unplug size={13} /> Disconnect Mailbox
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-1.5 text-xs">
                <span className="text-rose-300 font-medium">Disable automatic report emails?</span>
                <button
                  type="button"
                  onClick={() => disconnectMut.mutate()}
                  disabled={disconnectMut.isPending}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="px-2 py-1 text-[var(--text-muted)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 1 & Step 2: OTP Verification + OAuth Authorization */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Step 1: Resend OTP */}
        <div
          className="rounded-2xl border p-5 space-y-4"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-400 text-xs font-extrabold flex items-center justify-center">
              1
            </span>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              {otpRequired ? 'Verify Personal Email (OTP)' : 'Email Verification (Optional — Resend Not Required)'}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {otpRequired
              ? 'Enter the Gmail, Outlook, Hotmail, or Microsoft 365 email address you want to connect. A 6-digit verification code will be emailed via Resend.'
              : resendConfigured
                ? 'OTP is optional per company policy. You can optionally enter an email hint below or click Connect Gmail / Outlook directly in Step 2.'
                : 'Resend OTP is disabled on this server. Optionally enter your email below as a login hint and click Connect Gmail / Outlook directly in Step 2 — Google/Microsoft will verify your mailbox on sign-in.'}
          </p>

          <div className="flex gap-2">
            {(['GMAIL', 'MICROSOFT'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSelectedProvider(p)}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  selectedProvider === p
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                    : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-secondary)]'
                }`}
              >
                {p === 'GMAIL' ? 'Gmail' : 'Outlook / Hotmail / M365'}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">Personal Email Address</label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="name@gmail.com or name@outlook.com"
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => requestOtpMut.mutate()}
                  disabled={!resendConfigured || requestOtpMut.isPending || cooldown > 0 || !EMAIL_RE.test(emailInput.trim())}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {requestOtpMut.isPending ? 'Sending...' : cooldown > 0 ? `Resend (${cooldown}s)` : 'Send OTP'}
                </button>
              </div>
            </div>

            {resendConfigured && (
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">6-Digit OTP Code</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm font-mono tracking-[0.25em] text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => verifyOtpMut.mutate()}
                    disabled={verifyOtpMut.isPending || otpInput.length !== 6}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <KeyRound size={13} />
                    {verifyOtpMut.isPending ? 'Verifying...' : 'Verify OTP'}
                  </button>
                </div>
              </div>
            )}

            {otpVerifiedEmail && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400 flex items-center gap-2">
                <CheckCircle2 size={15} />
                <span>
                  OTP verified for <strong>{otpVerifiedEmail}</strong>. Proceed to Step 2.
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Step 2: OAuth Authorization */}
        <div
          className="rounded-2xl border p-5 space-y-4 flex flex-col justify-between"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full bg-sky-500/15 text-sky-400 text-xs font-extrabold flex items-center justify-center">
                2
              </span>
              <h2 className="text-base font-bold text-[var(--text-primary)]">Authorize Send-Only OAuth Access</h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Workora requests <strong>send-only permission</strong> (<code>gmail.send</code> or Microsoft <code>Mail.Send</code>). Workora never reads, searches, or deletes emails in your inbox.
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => startOAuth(() => emailIntegrationApi.connectGmail(emailInput.trim() || undefined))}
                disabled={gmailButtonDisabled}
                className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] hover:border-emerald-500/50 text-sm font-bold text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
              >
                <span className="flex items-center gap-2.5">
                  <Mail size={17} className="text-rose-400" />
                  Connect Gmail (Google OAuth 2.0)
                </span>
                <span className="flex items-center gap-2">
                  {!companyGmailEnabled ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400">
                      Disabled by Admin
                    </span>
                  ) : !gmailReady ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                      Setup Needed
                    </span>
                  ) : null}
                  <ExternalLink size={15} className="text-[var(--text-muted)]" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => startOAuth(() => emailIntegrationApi.connectOutlook(emailInput.trim() || undefined))}
                disabled={msButtonDisabled}
                className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] hover:border-sky-500/50 text-sm font-bold text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
              >
                <span className="flex items-center gap-2.5">
                  <Mail size={17} className="text-sky-400" />
                  Connect Outlook / Hotmail / Microsoft 365
                </span>
                <span className="flex items-center gap-2">
                  {!companyMsEnabled ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400">
                      Disabled by Admin
                    </span>
                  ) : !msReady ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                      Setup Needed
                    </span>
                  ) : null}
                  <ExternalLink size={15} className="text-[var(--text-muted)]" />
                </span>
              </button>
            </div>

            {((companyGmailEnabled && !gmailReady) && (!companyMsEnabled || !msReady)) && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 space-y-2">
                <div className="font-bold flex items-center gap-1.5 text-amber-400">
                  <AlertCircle size={14} /> OAuth App Credentials Required on Server
                </div>
                <p className="text-[11px] leading-relaxed">
                  {!gmailReady && !msReady
                    ? 'Neither Google Gmail nor Microsoft Outlook OAuth Client ID & Secret are configured yet on this backend.'
                    : !gmailReady
                      ? 'Google Gmail OAuth Client ID & Secret are not configured yet on this backend.'
                      : 'Microsoft Outlook OAuth Client ID & Secret are not configured yet on this backend.'}
                </p>
                {isAdmin ? (
                  <Link
                    to="/admin/email-integration"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px]"
                  >
                    Open Admin Email Setup &amp; Save Client Keys &rarr;
                  </Link>
                ) : (
                  <p className="text-[11px] opacity-85">
                    Ask your HRMS Administrator to enter the OAuth Client ID &amp; Secret under <strong>Admin &rarr; Email Integration</strong>.
                  </p>
                )}
              </div>
            )}

            {!canAuthorizeOAuth && (
              <p className="text-[11px] text-amber-400 flex items-center gap-1.5">
                <Clock size={13} /> Complete Step 1 (OTP verification) first to unlock OAuth authorization.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-[11px] text-[var(--text-secondary)] space-y-1">
            <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-emerald-500" /> Security &amp; Safety Guarantees
            </div>
            <p>• Authenticated provider email must strictly match your OTP-verified email.</p>
            <p>• Disconnecting immediately revokes/clears stored tokens and stops automatic report emails.</p>
            <p>• OAuth tokens are AES-256-GCM encrypted at rest on the backend and never sent to the browser.</p>
          </div>
        </div>
      </div>

      {/* Recipient & CC Management */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">Daily Report Recipients</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              The management recipient is fixed by policy. Customize CC recipients below when allowed by Admin.
            </p>
          </div>
          {canEditCc && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveCcMut.mutate({ useCompanyDefaults: true })}
                disabled={saveCcMut.isPending}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                <RotateCcw size={12} /> Restore Company Defaults
              </button>
              <button
                type="button"
                onClick={() => saveCcMut.mutate({ ccRecipients: ccDraft, useCompanyDefaults: false })}
                disabled={saveCcMut.isPending || !ccDirty}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Save size={13} /> Save CC List
              </button>
            </div>
          )}
        </div>

        {/* Fixed TO */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-bold uppercase text-[10px] text-[var(--text-secondary)] mr-2">Fixed To:</span>
            <span className="font-mono font-bold text-[var(--text-primary)]">{fixedTo}</span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--text-muted)]">
            <Lock size={11} /> Locked by Company Policy
          </span>
        </div>

        {/* CC Chips / Editable Rows */}
        {!canEditCc && (
          <div className="text-xs text-amber-400 flex items-center gap-1.5">
            <ShieldAlert size={14} /> Company Admin has disabled employee CC editing. Company default CC recipients apply automatically.
          </div>
        )}

        <div className="space-y-2">
          {ccDraft.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] italic">No CC recipients configured.</div>
          ) : (
            ccDraft.map((email, idx) => (
              <div
                key={`${email}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] text-xs"
              >
                {editingIdx === idx ? (
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="email"
                      value={editingEmail}
                      onChange={(e) => setEditingEmail(e.target.value)}
                      className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveInlineEdit(idx)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingIdx(null)}
                      className="px-2 py-1 text-[var(--text-muted)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="font-mono font-medium text-[var(--text-primary)]">{email}</span>
                    {canEditCc && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIdx(idx);
                            setEditingEmail(email);
                          }}
                          className="p-1 rounded-lg hover:bg-[var(--surface)] text-[var(--text-secondary)] cursor-pointer"
                          title="Edit CC email"
                        >
                          <Edit2 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCcDraft(ccDraft.filter((_, i) => i !== idx));
                            setCcDirty(true);
                          }}
                          className="p-1 rounded-lg hover:bg-rose-500/10 text-rose-400 cursor-pointer"
                          title="Remove CC email"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ))
          )}
        </div>

        {canEditCc && (
          <div className="flex gap-2">
            <input
              type="email"
              value={newCcEmail}
              onChange={(e) => setNewCcEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddCc())}
              placeholder="Add CC email (e.g. manager@lordsandkingsagro.com)"
              className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={handleAddCc}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] hover:border-emerald-500/40 text-xs font-bold text-[var(--text-primary)] cursor-pointer"
            >
              <Plus size={14} /> Add CC
            </button>
          </div>
        )}
      </div>

      {/* Employee Daily Report Email History */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--text-primary)]">My Daily Report Email History</h2>
          <span className="text-xs text-[var(--text-muted)]">Total: {reportsData?.total ?? 0}</span>
        </div>

        {loadingReports ? (
          <div className="py-8 flex justify-center text-[var(--text-muted)]">
            <Loader2 className="animate-spin" size={18} />
          </div>
        ) : !reportsData?.items?.length ? (
          <p className="text-xs text-[var(--text-muted)] py-4">No checkout report snapshots generated yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-secondary)] uppercase text-[10px]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Sender</th>
                  <th className="py-2 pr-3">To / CC</th>
                  <th className="py-2 pr-3">Delivery Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {reportsData.items.map((r: any) => {
                  const del = r.deliveryLogs?.[0];
                  const st = del?.status || 'SKIPPED';
                  const canRetry = ['FAILED', 'SKIPPED', 'RETRYING'].includes(st);
                  return (
                    <tr key={r.id} className="border-b border-[var(--border)]/60">
                      <td className="py-2.5 pr-3 font-mono font-bold text-[var(--text-primary)]">
                        {r.reportSnapshot?.attendanceDateIso || String(r.attendanceDate).slice(0, 10)}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                        {del?.authenticatedSender || '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)] max-w-[260px] truncate" title={`To: ${del?.toRecipients || fixedTo} | CC: ${del?.ccRecipients || ''}`}>
                        {del?.toRecipients || fixedTo} {del?.ccRecipients ? `(+CC)` : ''}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${DELIVERY_TONES[st] || DELIVERY_TONES.SKIPPED}`}>
                          {st}
                        </span>
                        {del?.safeErrorMessage && (
                          <div className="text-[11px] text-rose-400 mt-0.5 max-w-[280px]">{del.safeErrorMessage}</div>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {canRetry && (
                          <button
                            type="button"
                            onClick={() => retryMut.mutate(r.id)}
                            disabled={retryMut.isPending}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] hover:border-emerald-500/40 font-bold text-[var(--text-primary)] cursor-pointer"
                          >
                            <RefreshCw size={11} /> Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

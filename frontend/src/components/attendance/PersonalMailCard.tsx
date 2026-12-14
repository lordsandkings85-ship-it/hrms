import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Mail,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { attendanceApiExt } from '../../api/client';
import { useAuthStore } from '../../store/useAuthStore';
import { useToast } from '../ui/ToastProvider';

type ProviderKey = 'gmail' | 'outlook' | 'zoho' | 'hostinger' | 'custom';

const PROVIDERS: Array<{
  key: ProviderKey;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  hint: string;
}> = [
  {
    key: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    hint: 'Use a 16-character Google App Password (myaccount.google.com/apppasswords).',
  },
  {
    key: 'outlook',
    label: 'Outlook / M365',
    host: 'smtp.office365.com',
    port: 587,
    secure: false,
    hint: 'Use your Microsoft account email and SMTP/App password.',
  },
  {
    key: 'zoho',
    label: 'Zoho Mail',
    host: 'smtp.zoho.in',
    port: 465,
    secure: true,
    hint: 'Enable IMAP/SMTP access in Zoho Mail settings and use an App Password if 2FA is active.',
  },
  {
    key: 'hostinger',
    label: 'Hostinger',
    host: 'smtp.hostinger.com',
    port: 465,
    secure: true,
    hint: 'Use your Hostinger email address and mailbox password.',
  },
  {
    key: 'custom',
    label: 'Custom SMTP',
    host: '',
    port: 465,
    secure: true,
    hint: 'Enter your SMTP server host, port, and credentials.',
  },
];

interface PersonalMailCardProps {
  compact?: boolean;
  onChanged?: () => void;
}

export function PersonalMailCard({ compact = false, onChanged }: PersonalMailCardProps) {
  const { user } = useAuthStore();
  const { success: toastSuccess, error: toastError } = useToast();
  const qc = useQueryClient();

  const { data: config, isLoading } = useQuery({
    queryKey: ['my-mail-config', user?.employee?.id],
    queryFn: () => attendanceApiExt.getMyMailConfig(),
    enabled: Boolean(user?.employee?.id),
    retry: false,
  });

  const [provider, setProvider] = useState<ProviderKey>('gmail');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [ccInput, setCcInput] = useState('chidambaram.ms@gmail.com, mickyrocky@gmail.com');
  const [editingCc, setEditingCc] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [editing, setEditing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const defaultCcString = Array.isArray(config?.defaults?.cc)
    ? config.defaults.cc.join(', ')
    : 'chidambaram.ms@gmail.com, mickyrocky@gmail.com';

  useEffect(() => {
    if (!config) return;
    setProvider((config.provider as ProviderKey) || 'gmail');
    setEmail(config.email || '');
    setSmtpHost(config.smtpHost || 'smtp.gmail.com');
    setSmtpPort(Number(config.smtpPort || 465));
    setSmtpSecure(config.smtpSecure !== false);
    const effective = Array.isArray(config.effectiveCc)
      ? config.effectiveCc.join(', ')
      : config.customCc ?? defaultCcString;
    setCcInput(effective);
  }, [config, defaultCcString]);

  const handleProviderChange = (next: ProviderKey) => {
    setProvider(next);
    const preset = PROVIDERS.find((p) => p.key === next);
    if (preset && next !== 'custom') {
      setSmtpHost(preset.host);
      setSmtpPort(preset.port);
      setSmtpSecure(preset.secure);
    }
  };

  const normalizedCcForConnect = (): string | null => {
    const trimmed = ccInput.trim();
    if (trimmed === defaultCcString.trim()) return null;
    return trimmed;
  };

  const connectMutation = useMutation({
    mutationFn: () =>
      attendanceApiExt.connectMyMail({
        provider,
        email: email.trim(),
        password: password || undefined,
        smtpHost: provider === 'custom' ? smtpHost.trim() : undefined,
        smtpPort: provider === 'custom' ? Number(smtpPort) : undefined,
        smtpSecure: provider === 'custom' ? smtpSecure : undefined,
        customCc: normalizedCcForConnect(),
      }),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setActionError(null);
      toastSuccess('Personal email verified and connected for checkout reports.');
      setPassword('');
      setEditing(false);
      setEditingCc(false);
      qc.invalidateQueries({ queryKey: ['my-mail-config'] });
      onChanged?.();
    },
    onError: (e: any) => {
      const msg = e?.message || 'Failed to verify SMTP connection';
      setActionError(msg);
      toastError(msg);
    },
  });

  const saveCcMutation = useMutation({
    mutationFn: (nextCc: string | null) => attendanceApiExt.updateMyCc(nextCc),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setActionError(null);
      toastSuccess('CC recipients updated.');
      setEditingCc(false);
      qc.invalidateQueries({ queryKey: ['my-mail-config'] });
    },
    onError: (e: any) => {
      const msg = e?.message || 'Failed to update CC recipients';
      setActionError(msg);
      toastError(msg);
    },
  });

  const testMutation = useMutation({
    mutationFn: () => attendanceApiExt.testMyMail(),
    onMutate: () => setActionError(null),
    onSuccess: (res: any) => {
      setActionError(null);
      toastSuccess(`Test email sent to ${res?.to || email}. Check your inbox.`);
    },
    onError: (e: any) => {
      const msg = e?.message || 'Test email failed';
      setActionError(msg);
      toastError(msg);
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: () => attendanceApiExt.disconnectMyMail(),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setActionError(null);
      toastSuccess('Personal email disconnected.');
      setPassword('');
      setEditing(false);
      setEditingCc(false);
      qc.invalidateQueries({ queryKey: ['my-mail-config'] });
      onChanged?.();
    },
    onError: (e: any) => {
      const msg = e?.message || 'Failed to disconnect';
      setActionError(msg);
      toastError(msg);
    },
  });

  const isConnected = Boolean(config?.isConnected);
  const defaults = config?.defaults || {
    to: 'hello@lordsandkingsagro.com',
    cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
  };
  const showForm = !isConnected || editing;
  const currentPreset = PROVIDERS.find((p) => p.key === provider) || PROVIDERS[0];
  const isCustomCc = config?.customCc !== null && config?.customCc !== undefined;
  const displayedCc = Array.isArray(config?.effectiveCc)
    ? config.effectiveCc.join(', ')
    : defaultCcString;

  if (isLoading) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 flex items-center gap-3 text-sm text-[var(--text-muted)]">
        <Loader2 className="animate-spin" size={16} />
        Loading personal mail settings...
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
              isConnected
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500'
                : 'bg-amber-500/10 border-amber-500/20 text-amber-500'
            }`}
          >
            <Mail size={19} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Personal Mail Auto-Send
              </h3>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                  isConnected
                    ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                    : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                }`}
              >
                {isConnected ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
                {isConnected ? 'Connected' : 'Not Connected'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Automatically emails your Daily Work Report at checkout from your personal mail.
            </p>
          </div>
        </div>

        {isConnected && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => testMutation.mutate()}
              disabled={testMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-primary)] hover:border-emerald-500/40 disabled:opacity-60 transition"
            >
              {testMutation.isPending ? <Loader2 className="animate-spin" size={13} /> : <Send size={13} />}
              Send Test
            </button>
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-primary)] hover:border-blue-500/40 transition"
            >
              {editing ? 'Cancel' : 'Change'}
            </button>
            <button
              type="button"
              onClick={() => disconnectMutation.mutate()}
              disabled={disconnectMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-red-500/20 bg-red-500/10 text-red-500 hover:bg-red-500/20 disabled:opacity-60 transition"
            >
              <Trash2 size={13} />
              Disconnect
            </button>
          </div>
        )}
      </div>

      {/* Delivery Summary (with inline CC editor when connected) */}
      <div className="rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] p-3 text-xs space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <strong className="text-[var(--text-muted)] font-medium">From:</strong>{' '}
            <span className="text-[var(--text-primary)] font-semibold">
              {config?.email || 'Connect your email below'}
            </span>
          </span>
          <span>
            <strong className="text-[var(--text-muted)] font-medium">To:</strong>{' '}
            <span className="text-[var(--text-primary)]">{defaults.to}</span>
          </span>
        </div>

        {!editingCc ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong className="text-[var(--text-muted)] font-medium">Cc:</strong>{' '}
              <span className="text-[var(--text-primary)]">
                {displayedCc || 'None'}
              </span>
              {isCustomCc && (
                <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500">
                  Custom
                </span>
              )}
            </div>
            {isConnected && (
              <button
                type="button"
                onClick={() => setEditingCc(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-500 hover:underline cursor-pointer"
              >
                <Edit3 size={11} />
                Edit CC
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 pt-1">
            <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
              CC Recipients (comma-separated, leave blank for none)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={ccInput}
                onChange={(e) => setCcInput(e.target.value)}
                placeholder="chidambaram.ms@gmail.com, mickyrocky@gmail.com"
                className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => saveCcMutation.mutate(ccInput)}
                disabled={saveCcMutation.isPending}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 cursor-pointer"
              >
                {saveCcMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                Save CC
              </button>
              <button
                type="button"
                onClick={() => {
                  setCcInput(defaultCcString);
                  saveCcMutation.mutate(null);
                }}
                disabled={saveCcMutation.isPending}
                title="Reset to company default CC"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <RotateCcw size={11} />
                Default
              </button>
              <button
                type="button"
                onClick={() => {
                  setCcInput(displayedCc);
                  setEditingCc(false);
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {config?.lastError && (
          <div className="text-red-400 pt-1">
            Last delivery error: {config.lastError}
          </div>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400 flex items-start gap-2"
        >
          <AlertCircle size={15} className="shrink-0 mt-0.5 text-red-500" />
          <span className="leading-relaxed">{actionError}</span>
        </div>
      )}

      {showForm && (
        <div className="space-y-4 pt-1">
          {/* Provider Pills */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              Mail Provider
            </label>
            <div className="flex flex-wrap gap-2">
              {PROVIDERS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => handleProviderChange(p.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    provider === p.key
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-500'
                      : 'bg-[var(--surface-alt)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-3`}>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                Your Personal Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="yourname@gmail.com"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                {provider === 'gmail' ? '16-Character Gmail App Password' : 'SMTP / App Password'}
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={config?.hasPassword ? 'Enter new password to update' : 'xxxx xxxx xxxx xxxx'}
                  className="w-full px-3 py-2 pr-9 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-[var(--text-muted)]">
                CC Recipients (comma-separated)
              </label>
              <button
                type="button"
                onClick={() => setCcInput(defaultCcString)}
                className="text-[11px] font-semibold text-emerald-500 hover:underline cursor-pointer"
              >
                Use Company Default
              </button>
            </div>
            <input
              type="text"
              value={ccInput}
              onChange={(e) => setCcInput(e.target.value)}
              placeholder="chidambaram.ms@gmail.com, mickyrocky@gmail.com"
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-emerald-500"
            />
          </div>

          {provider === 'custom' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  SMTP Host
                </label>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp.yourdomain.com"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  Port
                </label>
                <input
                  type="number"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(Number(e.target.value) || 465)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-sm text-[var(--text-primary)]"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpSecure}
                    onChange={(e) => setSmtpSecure(e.target.checked)}
                    className="rounded border-[var(--border)]"
                  />
                  Use SSL / TLS (port 465)
                </label>
              </div>
            </div>
          )}

          <p className="text-xs text-[var(--text-muted)]">{currentPreset.hint}</p>

          {/* Collapsible Gmail App Password guide */}
          {provider === 'gmail' && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/60">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-[var(--text-primary)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <HelpCircle size={14} className="text-emerald-500" />
                  How to create a Gmail App Password (1-minute setup)
                </span>
                {showGuide ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showGuide && (
                <ol className="px-4 pb-3 pt-1 text-xs text-[var(--text-muted)] list-decimal list-inside space-y-1">
                  <li>Ensure 2-Step Verification is enabled on your Google Account.</li>
                  <li>
                    Open{' '}
                    <span className="text-[var(--text-primary)] font-medium">
                      myaccount.google.com/apppasswords
                    </span>
                    .
                  </li>
                  <li>Enter App name (e.g. &quot;HRMS Work Report&quot;) and click Create.</li>
                  <li>Copy the 16-character code and paste it above (your normal password is not needed).</li>
                </ol>
              )}
            </div>
          )}

          <div className="flex items-center justify-between flex-wrap gap-3 pt-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck size={14} className="text-emerald-500" />
              Credentials are AES-256 encrypted on the server and never shown again.
            </span>

            <button
              type="button"
              onClick={() => connectMutation.mutate()}
              disabled={connectMutation.isPending || !email.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition shadow-sm"
            >
              {connectMutation.isPending && <Loader2 className="animate-spin" size={14} />}
              Verify &amp; Connect Mail
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { emailIntegrationApi } from '../../api/client';
import { useAuthStore } from '../../store/useAuthStore';

interface PersonalMailCardProps {
  compact?: boolean;
  onChanged?: () => void;
}

export function PersonalMailCard({ onChanged }: PersonalMailCardProps) {
  const { user } = useAuthStore();
  const navigate = useNavigate();

  const { data: statusData, isLoading } = useQuery({
    queryKey: ['email-integration-status', user?.employee?.id],
    queryFn: () => emailIntegrationApi.getStatus(),
    enabled: Boolean(user?.employee?.id),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 flex items-center gap-3 text-sm text-[var(--text-muted)]">
        <Loader2 className="animate-spin" size={16} />
        Loading email integration status...
      </div>
    );
  }

  const isConnected = statusData?.status === 'CONNECTED' && Boolean(statusData?.connectedEmail);

  return (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 space-y-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
                Personal Mailbox OAuth Integration
              </h3>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                  isConnected
                    ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                    : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                }`}
              >
                {isConnected ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
                {statusData?.status || 'NOT_CONNECTED'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Connect Gmail or Outlook via OTP + OAuth 2.0 (no password storage) to email daily reports at checkout.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onChanged?.();
            navigate('/settings/email-integration');
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
        >
          {isConnected ? 'Manage Email Integration' : 'Connect Gmail / Outlook'}
          <ArrowRight size={13} />
        </button>
      </div>

      <div className="rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] p-3 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div>
            <strong className="text-[var(--text-muted)]">From:</strong>{' '}
            <span className="text-[var(--text-primary)] font-semibold">
              {statusData?.connectedEmail || 'Not connected'}
            </span>
          </div>
          <div>
            <strong className="text-[var(--text-muted)]">To:</strong>{' '}
            <span className="text-[var(--text-primary)]">
              {statusData?.fixedTo || 'hello@lordsandkingsagro.com'}
            </span>
            {Array.isArray(statusData?.cc?.effectiveCc) && statusData.cc.effectiveCc.length > 0 && (
              <>
                {' · '}
                <strong className="text-[var(--text-muted)]">Cc:</strong>{' '}
                <span className="text-[var(--text-primary)]">{statusData.cc.effectiveCc.join(', ')}</span>
              </>
            )}
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
          <ShieldCheck size={13} className="text-emerald-500" /> Send-only OAuth
        </span>
      </div>
    </div>
  );
}

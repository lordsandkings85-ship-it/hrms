import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';

const ADMIN_ROLE_KEYWORDS = ['admin', 'hr', 'human resource', 'manager'];

export function useIsAttendanceAdmin(): boolean {
  const { user } = useAuthStore();
  const role = user?.role?.name?.toLowerCase() || '';
  return (
    !!user?.isSuperAdmin ||
    !!user?.role?.isSystem ||
    ADMIN_ROLE_KEYWORDS.some((r) => role.includes(r))
  );
}

export function calcWorkedMins(checkIn?: string | null, checkOut?: string | null): number {
  if (!checkIn || !checkOut) return 0;
  const a = new Date(checkIn).getTime();
  const b = new Date(checkOut).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 0;
  return Math.round((b - a) / 60000);
}

export const ATTENDANCE_STATUS_BADGE_MAP: Record<
  string,
  { bg: string; border: string; text: string }
> = {
  present: {
    bg: 'var(--success-bg)',
    border: 'var(--success-border)',
    text: 'var(--success-text)',
  },
  late: {
    bg: 'var(--warning-bg)',
    border: 'var(--warning-border)',
    text: 'var(--warning-text)',
  },
  absent: {
    bg: 'var(--danger-bg)',
    border: 'var(--danger-border)',
    text: 'var(--danger-text)',
  },
  half_day: {
    bg: 'var(--info-bg)',
    border: 'var(--info-border)',
    text: 'var(--info-text)',
  },
  half_day_leave: {
    bg: 'var(--info-bg)',
    border: 'var(--info-border)',
    text: 'var(--info-text)',
  },
  on_leave: {
    bg: 'rgba(99,102,241,0.12)',
    border: 'rgba(99,102,241,0.28)',
    text: '#6366F1',
  },
  paid_holiday: {
    bg: 'rgba(139,92,246,0.12)',
    border: 'rgba(139,92,246,0.28)',
    text: '#7C3AED',
  },
};

export function resolveAttendanceStatusDisplay(
  row: any,
  fallbackStatus = 'present',
): { label: string; toneKey: string } {
  if (row.offDayWorked) {
    return { label: 'Weekly Off Worked', toneKey: 'present' };
  }
  if (row.permission) {
    return { label: 'Present / Permission', toneKey: 'present' };
  }
  if (row.status === 'late' && row.lateLop) {
    return { label: 'Late / Half LOP', toneKey: 'late' };
  }
  if (row.status === 'paid_holiday') {
    return { label: 'Paid Holiday', toneKey: 'paid_holiday' };
  }
  const rawStatus = row.status || fallbackStatus;
  return {
    label: rawStatus.replace(/_/g, ' '),
    toneKey: rawStatus || fallbackStatus,
  };
}

export function AttendanceStatusBadge({
  row,
  fallbackStatus = 'present',
}: {
  row: any;
  fallbackStatus?: string;
}) {
  const { label, toneKey } = resolveAttendanceStatusDisplay(row, fallbackStatus);
  const palette = ATTENDANCE_STATUS_BADGE_MAP[toneKey] || {
    bg: 'var(--surface-alt)',
    border: 'var(--border)',
    text: 'var(--text-secondary)',
  };

  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full border font-bold uppercase tracking-wider whitespace-nowrap"
      style={{
        background: palette.bg,
        borderColor: palette.border,
        color: palette.text,
      }}
    >
      {label}
      {row.holiday && row.status === 'paid_holiday' ? ` · ${row.holiday}` : ''}
    </span>
  );
}

export function CheckoutTypeBadge({ type }: { type?: string | null }) {
  const isNoWork = type === 'NO_WORK';
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border font-bold uppercase tracking-wider whitespace-nowrap"
      style={{
        background: isNoWork ? 'var(--warning-bg)' : 'var(--surface-alt)',
        borderColor: isNoWork ? 'var(--warning-border)' : 'var(--border)',
        color: isNoWork ? 'var(--warning-text)' : 'var(--text-secondary)',
      }}
    >
      {isNoWork ? (
        <AlertTriangle size={10} aria-hidden="true" />
      ) : (
        <CheckCircle2 size={10} aria-hidden="true" />
      )}
      {isNoWork ? 'No Work' : 'Normal'}
    </span>
  );
}

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  MapPin,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Timer,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { useAuthStore } from '../../../store/useAuthStore';
import { attendanceApi } from '../../../api/client';
import { Spinner } from '../../../components/ui/Spinner';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { Modal } from '../../../components/ui/Modal';
import AbsentTodayPanel from '../../../components/attendance/AbsentTodayPanel';
import { CheckInPhotoButton, CheckInPhotoModal } from '../../../components/attendance/CheckInPhotoModal';
import {
  DirectionalSlideContainer,
  ExpandButton,
  ExpandableCard,
  NumberCounter,
} from '../../../components/ui/MotionPrimitives';
import { fmtTime12 } from '../../../utils/formatDate';
import { getServerDate, getServerNow } from '../../../utils/serverTime';
import { fmtDuration } from './monthlyAttendanceExport';

function useIsAdmin() {
  const { user } = useAuthStore();
  const role = user?.role?.name?.toLowerCase() || '';
  return (
    !!user?.isSuperAdmin ||
    !!user?.role?.isSystem ||
    ['admin', 'hr', 'human resource', 'manager'].some((r) => role.includes(r))
  );
}

const STATUS_BADGE_MAP: Record<string, { bg: string; border: string; text: string }> = {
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

function AttendanceStatusBadge({ row }: { row: any }) {
  const label = row.offDayWorked
    ? 'Weekly Off Worked'
    : row.permission
      ? 'Present / Permission'
      : row.status === 'late' && row.lateLop
        ? 'Late / Half LOP'
        : row.status === 'paid_holiday'
          ? 'Paid Holiday'
          : (row.status || 'present').replace(/_/g, ' ');

  const toneKey = row.offDayWorked
    ? 'present'
    : row.permission
      ? 'present'
      : row.status === 'late' && row.lateLop
        ? 'late'
        : row.status || 'present';

  const palette = STATUS_BADGE_MAP[toneKey] || {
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

function CheckoutTypeBadge({ type }: { type?: string | null }) {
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
      {isNoWork ? <AlertTriangle size={10} aria-hidden="true" /> : <CheckCircle2 size={10} aria-hidden="true" />}
      {isNoWork ? 'No Work' : 'Normal'}
    </span>
  );
}

function calcWorkedMins(checkIn?: string | null, checkOut?: string | null): number {
  if (!checkIn || !checkOut) return 0;
  const a = new Date(checkIn).getTime();
  const b = new Date(checkOut).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 0;
  return Math.round((b - a) / 60000);
}

function fmtCompactDate(iso?: string | null): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

type AdminStatusFilter = 'all' | 'present' | 'late' | 'checked_in' | 'checked_out' | 'no_work';
type AdminViewTab = 'overview' | 'active' | 'absent';

function AdminDailyReport() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>('all');
  const [deptFilter, setDeptFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [viewTab, setViewTab] = useState<AdminViewTab>('overview');
  const [showFilters, setShowFilters] = useState(true);
  const [showAbsentSection, setShowAbsentSection] = useState(true);
  const [selectedReportLog, setSelectedReportLog] = useState<any | null>(null);
  const [previewPhotoLog, setPreviewPhotoLog] = useState<any | null>(null);

  const { data: logs = [], isLoading, isFetching } = useQuery({
    queryKey: ['attendance-daily-report'],
    queryFn: async () => {
      const r = await attendanceApi.listToday();
      return Array.isArray(r) ? r : [];
    },
    refetchInterval: 30000,
  });

  const { data: absentData } = useQuery({
    queryKey: ['attendance-absent-today'],
    queryFn: async () => attendanceApi.listAbsent(),
    refetchInterval: 30000,
  });

  const absentCount = Array.isArray(absentData)
    ? absentData.length
    : absentData?.count ?? absentData?.employees?.length ?? 0;

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) {
      const d = l.employee?.department?.name;
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const methods = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) {
      const m = (l.method || 'WEB').toUpperCase();
      set.add(m);
    }
    return Array.from(set).sort();
  }, [logs]);

  const stats = useMemo(() => {
    let onTime = 0;
    let late = 0;
    let lateLop = 0;
    let checkedInNow = 0;
    let checkedOut = 0;
    let extraMins = 0;
    let noWork = 0;

    for (const l of logs) {
      if (l.status === 'present') onTime++;
      if (l.status === 'late') late++;
      if (l.lateLop) lateLop++;
      if (l.checkIn && !l.checkOut) checkedInNow++;
      if (l.checkOut) checkedOut++;
      if (l.checkoutType === 'NO_WORK') noWork++;
      extraMins += Number(l.extraMinutes || 0);
    }

    return {
      total: logs.length,
      onTime,
      late,
      lateLop,
      checkedInNow,
      checkedOut,
      noWork,
      extraHours: Math.round((extraMins / 60) * 10) / 10,
    };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l: any) => {
      if (viewTab === 'active' && (!l.checkIn || l.checkOut)) return false;

      if (statusFilter === 'present' && l.status !== 'present') return false;
      if (statusFilter === 'late' && l.status !== 'late') return false;
      if (statusFilter === 'checked_in' && (!l.checkIn || l.checkOut)) return false;
      if (statusFilter === 'checked_out' && !l.checkOut) return false;
      if (statusFilter === 'no_work' && l.checkoutType !== 'NO_WORK') return false;

      if (deptFilter && l.employee?.department?.name !== deptFilter) return false;
      if (methodFilter && (l.method || 'WEB').toUpperCase() !== methodFilter) return false;

      if (!q) return true;
      const fullName = `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.toLowerCase();
      const code = (l.employee?.employeeCode || '').toLowerCase();
      const dept = (l.employee?.department?.name || '').toLowerCase();
      return fullName.includes(q) || code.includes(q) || dept.includes(q);
    });
  }, [logs, viewTab, statusFilter, deptFilter, methodFilter, search]);

  const hasFilters = Boolean(search || statusFilter !== 'all' || deptFilter || methodFilter);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setDeptFilter('');
    setMethodFilter('');
  };

  const todayFormatted = useMemo(() => {
    const now = getServerNow();
    return now.toLocaleDateString('en-IN', {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }, []);

  const handleManualRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['attendance-daily-report'] });
    queryClient.invalidateQueries({ queryKey: ['attendance-absent-today'] });
  };

  const columns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (l: any) => `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim(),
      render: (l: any) => (
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-xl border font-bold text-xs flex items-center justify-center shrink-0"
            style={{
              background: l.checkOut ? 'rgba(16,185,129,0.12)' : 'rgba(14,165,233,0.12)',
              borderColor: l.checkOut ? 'rgba(16,185,129,0.28)' : 'rgba(14,165,233,0.28)',
              color: l.checkOut ? 'var(--success-text)' : 'var(--info-text)',
            }}
          >
            {l.employee?.firstName?.[0] || 'E'}
            {l.employee?.lastName?.[0] || ''}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {l.employee?.firstName} {l.employee?.lastName}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-mono uppercase">{l.employee?.employeeCode || '--'}</span>
              {l.employee?.department?.name && (
                <>
                  <span>·</span>
                  <span className="truncate max-w-[140px]">{l.employee.department.name}</span>
                </>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'checkIn',
      header: 'Check In',
      sortable: true,
      sortValue: (l: any) => (l.checkIn ? new Date(l.checkIn).getTime() : 0),
      render: (l: any) => (
        <div className="flex flex-col">
          <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--success-text)' }}>
            {l.checkIn ? fmtTime12(l.checkIn) : '--'}
          </span>
          {l.checkIn && !l.checkOut && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold mt-0.5" style={{ color: 'var(--info-text)' }}>
              <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
              Active
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'checkOut',
      header: 'Check Out',
      sortable: true,
      sortValue: (l: any) => (l.checkOut ? new Date(l.checkOut).getTime() : 0),
      render: (l: any) => (
        <span
          className="font-mono text-xs font-bold tabular-nums"
          style={{ color: l.checkOut ? 'var(--danger-text)' : 'var(--text-muted)' }}
        >
          {l.checkOut ? fmtTime12(l.checkOut) : 'On Floor'}
        </span>
      ),
    },
    {
      key: 'hours',
      header: 'Worked',
      sortable: true,
      sortValue: (l: any) => calcWorkedMins(l.checkIn, l.checkOut),
      render: (l: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {fmtDuration(l.checkIn, l.checkOut)}
        </span>
      ),
    },
    {
      key: 'extra',
      header: 'Extra Hrs',
      sortable: true,
      sortValue: (l: any) => Number(l.extraMinutes || 0),
      render: (l: any) => (
        <span
          className="font-mono text-xs font-bold tabular-nums"
          style={{ color: l.extraMinutes ? '#7C3AED' : 'var(--text-muted)' }}
        >
          {l.checkOut && l.extraMinutes ? `+${Math.round((l.extraMinutes / 60) * 10) / 10}h` : '--'}
        </span>
      ),
    },
    {
      key: 'checkoutType',
      header: 'Checkout & Report',
      sortable: true,
      sortValue: (l: any) => l.checkoutType || 'NORMAL',
      render: (l: any) => (
        <div className="flex flex-col items-start gap-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <CheckoutTypeBadge type={l.checkoutType} />
            {l.dailyWorkReport?.content && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedReportLog(l);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold cursor-pointer transition-transform active:scale-95"
                style={{
                  background: 'rgba(16,185,129,0.10)',
                  borderColor: 'rgba(16,185,129,0.28)',
                  color: 'var(--success-text)',
                }}
                title="View submitted Daily Work Report"
              >
                <FileText size={10} aria-hidden="true" />
                Report
              </button>
            )}
          </div>
          {l.noWorkReason && (
            <span className="text-[10px] line-clamp-1 max-w-[200px]" style={{ color: 'var(--text-secondary)' }}>
              {l.noWorkReason}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method & Zone',
      sortable: true,
      sortValue: (l: any) => (l.method || 'WEB').toUpperCase(),
      render: (l: any) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            {l.method || 'WEB'}
          </span>
          {l.isWithinGeofence !== null && l.isWithinGeofence !== undefined && (
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border"
              style={{
                background: l.isWithinGeofence ? 'var(--success-bg)' : 'var(--warning-bg)',
                borderColor: l.isWithinGeofence ? 'var(--success-border)' : 'var(--warning-border)',
                color: l.isWithinGeofence ? 'var(--success-text)' : 'var(--warning-text)',
              }}
              title={
                l.distanceMeters != null
                  ? `${Math.round(l.distanceMeters)}m from geofence`
                  : undefined
              }
            >
              <MapPin size={10} aria-hidden="true" />
              {l.isWithinGeofence ? 'In-zone' : 'Out-zone'}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'photo',
      header: 'Photo',
      render: (l: any) => <CheckInPhotoButton log={l} onSelect={setPreviewPhotoLog} />,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (l: any) => (l.status || '').toString(),
      render: (l: any) => <AttendanceStatusBadge row={l} />,
    },
  ];

  const tabItems: { id: AdminViewTab; label: string; count: number; order: number }[] = [
    { id: 'overview', label: 'All Punches & Absent', count: stats.total, order: 0 },
    { id: 'active', label: 'Currently Checked In', count: stats.checkedInNow, order: 1 },
    { id: 'absent', label: 'Absent Today', count: absentCount, order: 2 },
  ];
  const activeTabOrder = tabItems.find((t) => t.id === viewTab)?.order ?? 0;

  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Hero Banner & Live KPI Strip */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(16,185,129,0.12)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: 'var(--success-text)',
              }}
            >
              <Activity size={24} aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1
                  className="text-xl sm:text-2xl font-extrabold tracking-tight font-display"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Daily Attendance Report
                </h1>
                <span
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Calendar size={11} aria-hidden="true" />
                  {todayFormatted}
                </span>
              </div>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Live daily team check-ins, checkout types, geofence verification, and absence summary (auto-updates every 30s).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-transform active:scale-95 disabled:opacity-60"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
              title="Refresh live attendance logs"
            >
              <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <ExpandButton
              expanded={showFilters}
              onClick={() => setShowFilters((s) => !s)}
              labelCollapsed="Filters"
              labelExpanded="Hide Filters"
              tone="sky"
            />
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-transform active:scale-95"
                style={{
                  background: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger-text)',
                }}
              >
                <X size={12} aria-hidden="true" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Interactive KPI Cards */}
        <div
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4 border-t"
          style={{ borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setViewTab('overview');
            }}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: statusFilter === 'all' && viewTab === 'overview' ? 'rgba(16,185,129,0.10)' : 'var(--surface-alt)',
              borderColor: statusFilter === 'all' && viewTab === 'overview' ? 'rgba(16,185,129,0.35)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
              <span>Total Logged</span>
              <Users size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--text-primary)' }}>
              <NumberCounter value={stats.total} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) => (prev === 'present' ? 'all' : 'present'));
              setViewTab('overview');
            }}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: statusFilter === 'present' ? 'var(--success-bg)' : 'var(--surface-alt)',
              borderColor: statusFilter === 'present' ? 'var(--success-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--success-text)' }}>
              <span>On Time</span>
              <CheckCircle2 size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--success-text)' }}>
              <NumberCounter value={stats.onTime} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) => (prev === 'late' ? 'all' : 'late'));
              setViewTab('overview');
            }}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: statusFilter === 'late' ? 'var(--warning-bg)' : 'var(--surface-alt)',
              borderColor: statusFilter === 'late' ? 'var(--warning-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--warning-text)' }}>
              <span>Late</span>
              <Clock size={13} aria-hidden="true" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-extrabold" style={{ color: 'var(--warning-text)' }}>
                <NumberCounter value={stats.late} />
              </span>
              {stats.lateLop > 0 && (
                <span className="text-[10px] font-bold" style={{ color: 'var(--danger-text)' }}>
                  ({stats.lateLop} LOP)
                </span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setViewTab('active');
            }}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: viewTab === 'active' || statusFilter === 'checked_in' ? 'var(--info-bg)' : 'var(--surface-alt)',
              borderColor: viewTab === 'active' || statusFilter === 'checked_in' ? 'var(--info-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--info-text)' }}>
              <span>On Floor Now</span>
              <Activity size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--info-text)' }}>
              <NumberCounter value={stats.checkedInNow} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setViewTab('absent');
            }}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: viewTab === 'absent' ? 'var(--danger-bg)' : 'var(--surface-alt)',
              borderColor: viewTab === 'absent' ? 'var(--danger-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--danger-text)' }}>
              <span>Absent Today</span>
              <UserX size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--danger-text)' }}>
              <NumberCounter value={absentCount} />
            </div>
          </button>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.24)' }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: '#7C3AED' }}>
              <span>Extra Hours</span>
              <Timer size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: '#7C3AED' }}>
              <NumberCounter value={stats.extraHours} decimals={1} suffix="h" />
            </div>
          </div>
        </div>

        {/* View Mode Switcher Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            className="inline-flex p-1 rounded-xl border gap-1 flex-wrap"
            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            role="tablist"
            aria-label="Daily Attendance Views"
          >
            {tabItems.map((tab) => {
              const active = viewTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewTab(tab.id)}
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all active:scale-[0.98]"
                  style={{
                    background: active ? 'var(--surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? 'var(--shadow-card)' : 'none',
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                    style={{
                      background: active ? 'rgba(16,185,129,0.12)' : 'var(--border)',
                      color: active ? 'var(--success-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Showing <strong style={{ color: 'var(--text-primary)' }}>{filteredLogs.length}</strong> of {logs.length} check-in records
          </span>
        </div>
      </div>

      {/* Expandable Filter Panel */}
      {viewTab !== 'absent' && (
        <ExpandableCard
          title="Filter & Search Controls"
          subtitle="Narrow down today's attendance by employee, department, punch state, or capture method"
          icon={SlidersHorizontal}
          tone="sky"
          expanded={showFilters}
          onToggle={setShowFilters}
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-5 relative">
              <label className="block text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--text-secondary)' }}>
                Search Employee
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, employee code, or department..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  style={inputStyle}
                />
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="block text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--text-secondary)' }}>
                Department
              </label>
              <div className="relative">
                <Building2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none" />
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                  style={inputStyle}
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--text-secondary)' }}>
                Capture Method
              </label>
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                style={inputStyle}
              >
                <option value="">All Methods</option>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
            <span className="text-[11px] font-bold uppercase tracking-wider mr-1" style={{ color: 'var(--text-secondary)' }}>
              Quick Status:
            </span>
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'present', label: 'On Time' },
                { id: 'late', label: 'Late' },
                { id: 'checked_in', label: 'Checked In' },
                { id: 'checked_out', label: 'Checked Out' },
                { id: 'no_work', label: 'No Work Checkout' },
              ] as { id: AdminStatusFilter; label: string }[]
            ).map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className="px-3 py-1 rounded-full border text-xs font-bold cursor-pointer transition-all active:scale-95"
                  style={{
                    background: active ? 'rgba(16,185,129,0.12)' : 'var(--surface-alt)',
                    borderColor: active ? 'rgba(16,185,129,0.35)' : 'var(--border)',
                    color: active ? 'var(--success-text)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </ExpandableCard>
      )}

      {/* Slide Content Area */}
      <DirectionalSlideContainer slideKey={viewTab} orderIndex={activeTabOrder} className="space-y-5">
        {viewTab === 'absent' ? (
          <AbsentTodayPanel />
        ) : (
          <>
            <div
              className="rounded-2xl border p-4 sm:p-6 shadow-sm"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              {isLoading ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3">
                  <Spinner size="lg" />
                  <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Loading today's attendance ledger...
                  </p>
                </div>
              ) : (
                <DataTable
                  columns={columns}
                  data={filteredLogs}
                  loading={false}
                  keyField="id"
                  searchable={false}
                  showToolbar={true}
                  exportable={true}
                  exportFilename={`daily-attendance-${getServerDate()}.csv`}
                  emptyTitle={
                    viewTab === 'active'
                      ? 'No employees currently on floor'
                      : 'No matching attendance logs'
                  }
                  emptyMessage={
                    hasFilters
                      ? 'Try clearing one or more filters to view all attendance entries for today.'
                      : 'Attendance records will appear here as employees check in today.'
                  }
                />
              )}
            </div>

            {viewTab === 'overview' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <UserX size={15} className="text-rose-500" aria-hidden="true" />
                    <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                      Absence Monitor ({absentCount})
                    </span>
                  </div>
                  <ExpandButton
                    expanded={showAbsentSection}
                    onClick={() => setShowAbsentSection((s) => !s)}
                    labelCollapsed="Show Absent List"
                    labelExpanded="Hide Absent List"
                    tone="rose"
                  />
                </div>
                {showAbsentSection && <AbsentTodayPanel />}
              </div>
            )}
          </>
        )}
      </DirectionalSlideContainer>

      {/* Daily Work Report Preview Modal */}
      <Modal
        open={!!selectedReportLog}
        onClose={() => setSelectedReportLog(null)}
        title="Submitted Daily Work Report"
        size="md"
      >
        {selectedReportLog && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--border)' }}>
              <div>
                <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {selectedReportLog.employee?.firstName} {selectedReportLog.employee?.lastName}
                  {selectedReportLog.employee?.employeeCode ? ` (${selectedReportLog.employee.employeeCode})` : ''}
                </div>
                <div className="text-[11px] font-mono mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {fmtCompactDate(selectedReportLog.date)} · Check In: {selectedReportLog.checkIn ? fmtTime12(selectedReportLog.checkIn) : '--'} · Check Out: {selectedReportLog.checkOut ? fmtTime12(selectedReportLog.checkOut) : '--'}
                </div>
              </div>
              <CheckoutTypeBadge type={selectedReportLog.checkoutType} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border" style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}>
                <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                  Worked Duration
                </div>
                <div className="font-mono text-sm font-extrabold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {fmtDuration(selectedReportLog.checkIn, selectedReportLog.checkOut)}
                </div>
              </div>
              <div className="p-3 rounded-xl border" style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}>
                <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                  Extra Hours
                </div>
                <div className="font-mono text-sm font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
                  {selectedReportLog.extraMinutes ? `${Math.round((selectedReportLog.extraMinutes / 60) * 10) / 10}h` : '0h'}
                </div>
              </div>
            </div>

            {selectedReportLog.noWorkReason && (
              <div
                className="p-3 rounded-xl border text-xs"
                style={{
                  background: 'var(--warning-bg)',
                  borderColor: 'var(--warning-border)',
                  color: 'var(--warning-text)',
                }}
              >
                <span className="font-bold uppercase tracking-wider block text-[10px] mb-1">No-Work Checkout Reason</span>
                {selectedReportLog.noWorkReason}
              </div>
            )}

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Report Content
              </div>
              <p
                className="whitespace-pre-wrap p-3.5 rounded-xl border leading-relaxed"
                style={{
                  background: 'var(--surface-alt)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                {selectedReportLog.dailyWorkReport?.content || 'No work report recorded.'}
              </p>
            </div>
          </div>
        )}
      </Modal>

      <CheckInPhotoModal log={previewPhotoLog} onClose={() => setPreviewPhotoLog(null)} />
    </div>
  );
}

type EmployeeRangePreset = 'month' | '7days' | 'today' | 'all';

function EmployeeDailyReport() {
  const { user } = useAuthStore();
  const empId = user?.employee?.id;

  const [preset, setPreset] = useState<EmployeeRangePreset>('month');
  const [from, setFrom] = useState(() => {
    const now = getServerNow();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [to, setTo] = useState(() => getServerDate());
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const [previewPhotoLog, setPreviewPhotoLog] = useState<any | null>(null);

  const { data: rawLogs = [], isLoading, isFetching } = useQuery({
    queryKey: ['attendance-my-daily-report', empId, from, to],
    queryFn: async () => {
      const r = await attendanceApi.list(empId!, from || undefined, to || undefined);
      return Array.isArray(r) ? r : [];
    },
    enabled: !!empId,
  });

  const applyPreset = (nextPreset: EmployeeRangePreset) => {
    setPreset(nextPreset);
    const now = getServerNow();
    const todayStr = getServerDate();
    if (nextPreset === 'today') {
      setFrom(todayStr);
      setTo(todayStr);
    } else if (nextPreset === '7days') {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      setFrom(
        `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      );
      setTo(todayStr);
    } else if (nextPreset === 'month') {
      setFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
      setTo(todayStr);
    } else {
      setFrom('');
      setTo('');
    }
  };

  const rows = useMemo(() => {
    const list = statusFilter === 'all'
      ? rawLogs
      : rawLogs.filter((l: any) => l.status === statusFilter);
    return [...list].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime());
  }, [rawLogs, statusFilter]);

  const personalStats = useMemo(() => {
    let present = 0;
    let late = 0;
    let totalMins = 0;
    let extraMins = 0;
    for (const r of rawLogs) {
      if (r.status === 'present') present++;
      if (r.status === 'late') late++;
      totalMins += calcWorkedMins(r.checkIn, r.checkOut);
      extraMins += Number(r.extraMinutes || 0);
    }
    return {
      records: rawLogs.length,
      present,
      late,
      workedHours: Math.round((totalMins / 60) * 10) / 10,
      extraHours: Math.round((extraMins / 60) * 10) / 10,
    };
  }, [rawLogs]);

  const columns: Column<any>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (r: any) => new Date(r.date ?? 0).getTime(),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {fmtCompactDate(r.date)}
        </span>
      ),
    },
    {
      key: 'checkIn',
      header: 'Check In',
      sortable: true,
      sortValue: (r: any) => (r.checkIn ? new Date(r.checkIn).getTime() : 0),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--success-text)' }}>
          {r.checkIn ? fmtTime12(r.checkIn) : '--'}
        </span>
      ),
    },
    {
      key: 'checkOut',
      header: 'Check Out',
      sortable: true,
      sortValue: (r: any) => (r.checkOut ? new Date(r.checkOut).getTime() : 0),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--danger-text)' }}>
          {r.checkOut ? fmtTime12(r.checkOut) : '--'}
        </span>
      ),
    },
    {
      key: 'hours',
      header: 'Worked',
      sortable: true,
      sortValue: (r: any) => calcWorkedMins(r.checkIn, r.checkOut),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {fmtDuration(r.checkIn, r.checkOut)}
        </span>
      ),
    },
    {
      key: 'extra',
      header: 'Extra Hrs',
      sortable: true,
      sortValue: (r: any) => Number(r.extraMinutes || 0),
      render: (r: any) => (
        <span
          className="font-mono text-xs font-bold tabular-nums"
          style={{ color: r.extraMinutes ? '#7C3AED' : 'var(--text-muted)' }}
        >
          {r.checkOut && r.extraMinutes ? `+${Math.round((r.extraMinutes / 60) * 10) / 10}h` : '--'}
        </span>
      ),
    },
    {
      key: 'checkoutType',
      header: 'Checkout & Report',
      render: (r: any) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <CheckoutTypeBadge type={r.checkoutType} />
          {r.dailyWorkReport?.content && (
            <button
              type="button"
              onClick={() =>
                setSelectedReport({
                  date: fmtCompactDate(r.date),
                  total: fmtDuration(r.checkIn, r.checkOut),
                  extra: r.extraMinutes ? `${Math.round((r.extraMinutes / 60) * 10) / 10}h` : '0h',
                  workReport: r.dailyWorkReport.content,
                })
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold cursor-pointer transition-transform active:scale-95"
              style={{
                background: 'rgba(16,185,129,0.10)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: 'var(--success-text)',
              }}
            >
              <FileText size={10} aria-hidden="true" />
              View Report
            </button>
          )}
        </div>
      ),
    },
    {
      key: 'photo',
      header: 'Photo',
      render: (r: any) => <CheckInPhotoButton log={r} onSelect={setPreviewPhotoLog} />,
    },
    {
      key: 'method',
      header: 'Method',
      render: (r: any) => (
        <span
          className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
        >
          {r.method || 'WEB'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (r: any) => (r.status || '').toString(),
      render: (r: any) => <AttendanceStatusBadge row={r} />,
    },
  ];

  const STATUS_OPTIONS = ['all', 'present', 'late', 'half_day', 'on_leave', 'absent'];
  const presetOrder: Record<EmployeeRangePreset, number> = { today: 0, '7days': 1, month: 2, all: 3 };

  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Header & Controls */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(16,185,129,0.12)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: 'var(--success-text)',
              }}
            >
              <Clock size={24} aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                Daily Attendance Report
              </h1>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Track your daily punches, worked hours, extra hours, and submitted checkout work reports.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex p-1 rounded-xl border gap-1"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: '7days', label: '7 Days' },
                  { id: 'month', label: 'This Month' },
                  { id: 'all', label: 'All' },
                ] as { id: EmployeeRangePreset; label: string }[]
              ).map((opt) => {
                const active = preset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyPreset(opt.id)}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all active:scale-95"
                    style={{
                      background: active ? 'var(--surface)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: active ? 'var(--shadow-card)' : 'none',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setFilterOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-transform active:scale-95"
                style={inputStyle}
              >
                <Filter size={14} aria-hidden="true" />
                {statusFilter === 'all' ? 'All Status' : statusFilter.replace(/_/g, ' ')}
              </button>
              {filterOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setFilterOpen(false)} />
                  <div
                    className="absolute right-0 mt-2 w-44 rounded-xl border shadow-lg z-20 py-1"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setStatusFilter(opt);
                          setFilterOpen(false);
                        }}
                        className="w-full text-left px-4 py-2 text-xs font-bold capitalize cursor-pointer transition-colors"
                        style={{
                          background: statusFilter === opt ? 'rgba(16,185,129,0.10)' : 'transparent',
                          color: statusFilter === opt ? 'var(--success-text)' : 'var(--text-primary)',
                        }}
                      >
                        {opt === 'all' ? 'All Statuses' : opt.replace(/_/g, ' ')}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Date Range Inputs + Personal KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Records
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--text-primary)' }}>
              <NumberCounter value={personalStats.records} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'var(--success-bg)', borderColor: 'var(--success-border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--success-text)' }}>
              On Time
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--success-text)' }}>
              <NumberCounter value={personalStats.present} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'var(--warning-bg)', borderColor: 'var(--warning-border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--warning-text)' }}>
              Late
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--warning-text)' }}>
              <NumberCounter value={personalStats.late} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'var(--info-bg)', borderColor: 'var(--info-border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--info-text)' }}>
              Worked Hours
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--info-text)' }}>
              <NumberCounter value={personalStats.workedHours} decimals={1} suffix="h" />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: '#7C3AED' }}>
              Extra Hours
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
              <NumberCounter value={personalStats.extraHours} decimals={1} suffix="h" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              From
            </label>
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setPreset('all');
                setFrom(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              style={inputStyle}
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              To
            </label>
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setPreset('all');
                setTo(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              style={inputStyle}
            />
          </div>
          {isFetching && !isLoading && (
            <span className="text-xs font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <RefreshCw size={12} className="animate-spin" aria-hidden="true" />
              Updating...
            </span>
          )}
        </div>
      </div>

      {/* Table with Directional Slide Transition */}
      <DirectionalSlideContainer slideKey={`${preset}-${from}-${to}`} orderIndex={presetOrder[preset]}>
        <div
          className="rounded-2xl border p-4 sm:p-6 shadow-sm"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          {isLoading ? (
            <div className="py-12 flex justify-center">
              <Spinner />
            </div>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              loading={false}
              keyField="id"
              searchable={true}
              searchPlaceholder="Search by date, method, status..."
              exportable={true}
              exportFilename={`my-daily-attendance-${from || 'all'}.csv`}
            />
          )}
        </div>
      </DirectionalSlideContainer>

      <Modal open={!!selectedReport} onClose={() => setSelectedReport(null)} title="Daily Work Report">
        {selectedReport && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between" style={{ color: 'var(--text-secondary)' }}>
              <span className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
                {selectedReport.date}
              </span>
              <span>
                Worked: {selectedReport.total} · Extra: {selectedReport.extra}
              </span>
            </div>
            <p
              className="whitespace-pre-wrap p-3.5 rounded-xl border leading-relaxed"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              {selectedReport.workReport}
            </p>
          </div>
        )}
      </Modal>

      <CheckInPhotoModal
        log={previewPhotoLog}
        onClose={() => setPreviewPhotoLog(null)}
        employeeLabel={
          user?.employee
            ? `${user.employee.firstName || ''} ${user.employee.lastName || ''}`.trim() +
              (user.employee.employeeCode ? ` (${user.employee.employeeCode})` : '')
            : undefined
        }
      />
    </div>
  );
}

export default function DailyReportPage() {
  return useIsAdmin() ? <AdminDailyReport /> : <EmployeeDailyReport />;
}

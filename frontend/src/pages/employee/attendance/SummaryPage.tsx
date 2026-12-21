import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock as ClockIcon,
  Download,
  FileText,
  Search,
  SlidersHorizontal,
  Timer,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useAuthStore } from '../../../store/useAuthStore';
import { attendanceApi, attendanceApiExt, leaveApi } from '../../../api/client';
import { Spinner } from '../../../components/ui/Spinner';
import { RingChart } from '../../../components/ui/RingChart';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { Modal } from '../../../components/ui/Modal';
import { getServerMonth, getServerYear } from '../../../utils/serverTime';
import { fmtTime12 } from '../../../utils/formatDate';
import { CheckInPhotoButton, CheckInPhotoModal } from '../../../components/attendance/CheckInPhotoModal';
import {
  DirectionalSlideContainer,
  ExpandButton,
  ExpandableCard,
  NumberCounter,
} from '../../../components/ui/MotionPrimitives';
import {
  exportAllReport,
  exportEmployeeReport,
  fmtDuration,
  mergePaidHolidayRows,
  type MonthlySummaryRow,
} from './monthlyAttendanceExport';

function useIsAdmin() {
  const { user } = useAuthStore();
  const role = user?.role?.name?.toLowerCase() || '';
  return (
    !!user?.isSuperAdmin ||
    !!user?.role?.isSystem ||
    ['admin', 'hr', 'human resource', 'manager'].some((r) => role.includes(r))
  );
}

const fmtHours = (mins: number) => {
  if (!mins) return '--';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
};

function calcWorkedMins(checkIn?: string | null, checkOut?: string | null): number {
  if (!checkIn || !checkOut) return 0;
  const a = new Date(checkIn).getTime();
  const b = new Date(checkOut).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 0;
  return Math.round((b - a) / 60000);
}

function MonthYearStepper({
  year,
  month,
  onChange,
}: {
  year: number;
  month: number;
  onChange: (nextYear: number, nextMonth: number) => void;
}) {
  const currentYear = getServerYear();
  const minYear = currentYear - 4;

  const stepMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    if (y < minYear || y > currentYear) return;
    onChange(y, m);
  };

  const canPrev = year > minYear || month > 1;
  const canNext = year < currentYear || month < 12;

  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="inline-flex items-center gap-1.5 flex-wrap">
      <button
        type="button"
        onClick={() => stepMonth(-1)}
        disabled={!canPrev}
        aria-label="Previous month"
        className="p-2 rounded-xl border cursor-pointer transition-transform active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
        style={inputStyle}
      >
        <ChevronLeft size={15} aria-hidden="true" />
      </button>

      <select
        value={month}
        onChange={(e) => onChange(year, Number(e.target.value))}
        aria-label="Select month"
        className="px-3 py-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
        style={inputStyle}
      >
        {Array.from({ length: 12 }).map((_, i) => (
          <option key={i + 1} value={i + 1}>
            {new Date(0, i).toLocaleString('default', { month: 'long' })}
          </option>
        ))}
      </select>

      <select
        value={year}
        onChange={(e) => onChange(Number(e.target.value), month)}
        aria-label="Select year"
        className="px-3 py-2 rounded-xl border text-xs font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
        style={inputStyle}
      >
        {[...Array(5)].map((_, i) => (
          <option key={i} value={currentYear - i}>
            {currentYear - i}
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={() => stepMonth(1)}
        disabled={!canNext}
        aria-label="Next month"
        className="p-2 rounded-xl border cursor-pointer transition-transform active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
        style={inputStyle}
      >
        <ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

const STATUS_BADGE_MAP: Record<string, { bg: string; border: string; text: string }> = {
  present: { bg: 'var(--success-bg)', border: 'var(--success-border)', text: 'var(--success-text)' },
  late: { bg: 'var(--warning-bg)', border: 'var(--warning-border)', text: 'var(--warning-text)' },
  absent: { bg: 'var(--danger-bg)', border: 'var(--danger-border)', text: 'var(--danger-text)' },
  half_day: { bg: 'var(--info-bg)', border: 'var(--info-border)', text: 'var(--info-text)' },
  on_leave: { bg: 'rgba(99,102,241,0.12)', border: 'rgba(99,102,241,0.28)', text: '#6366F1' },
  paid_holiday: { bg: 'rgba(139,92,246,0.12)', border: 'rgba(139,92,246,0.28)', text: '#7C3AED' },
};

function DetailStatusBadge({ row }: { row: any }) {
  const label = row.offDayWorked
    ? 'Weekly Off Worked'
    : row.permission
      ? 'Present / Permission'
      : row.status === 'late' && row.lateLop
        ? 'Late / Half LOP'
        : row.status === 'paid_holiday'
          ? 'Paid Holiday'
          : (row.status || '').replace(/_/g, ' ');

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
      className="inline-flex items-center text-[10px] px-2.5 py-0.5 rounded-full border font-bold uppercase tracking-wider whitespace-nowrap"
      style={{ background: palette.bg, borderColor: palette.border, color: palette.text }}
    >
      {label}
      {row.holiday && row.status === 'paid_holiday' ? ` · ${row.holiday}` : ''}
    </span>
  );
}

function DetailCheckoutBadge({ type }: { type?: string | null }) {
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

type AdminFocusFilter = 'all' | 'has_late' | 'has_lop' | 'has_half_day' | 'has_leave' | 'has_absent' | 'has_extra';

function AdminSummary() {
  const [year, setYear] = useState(getServerYear());
  const [month, setMonth] = useState(getServerMonth());
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [focusFilter, setFocusFilter] = useState<AdminFocusFilter>('all');
  const [showFilters, setShowFilters] = useState(true);
  const [selectedEmpId, setSelectedEmpId] = useState<string | null>(null);
  const [previewLog, setPreviewLog] = useState<any | null>(null);
  const [reportLog, setReportLog] = useState<any | null>(null);

  const { data: logs, isLoading: logsLoading } = useQuery({
    queryKey: ['attendance-monthly-report', year, month],
    queryFn: async () => {
      const r = await attendanceApi.listMonthly(year, month);
      return Array.isArray(r) ? r : [];
    },
  });

  const { data: workdays, isLoading: workdaysLoading } = useQuery({
    queryKey: ['attendance-monthly-workdays', year, month],
    queryFn: async () => {
      const r = await attendanceApi.monthlyWorkdays(year, month);
      return Array.isArray(r) ? r : [];
    },
  });

  const workdayMap = useMemo(
    () => new Map((workdays || []).map((w: any) => [w.employeeId, w])),
    [workdays],
  );

  const { data: holidays } = useQuery({
    queryKey: ['holidays-list', year, month],
    queryFn: () => leaveApi.listHolidays(),
  });

  const holidayDateSet = useMemo(() => {
    return new Set(
      (holidays || []).map((h: any) => {
        const d = new Date(h.date);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }),
    );
  }, [holidays]);

  const holidayNameByDate = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of holidays || []) {
      const d = new Date(h.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (!m.has(key)) m.set(key, h.name || 'Holiday');
    }
    return m;
  }, [holidays]);

  const paidHolidayMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const w of workdays || []) {
      if (Array.isArray(w.paidHolidayDates)) m.set(w.employeeId, w.paidHolidayDates);
    }
    return m;
  }, [workdays]);

  const filteredLogs = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (logs || []).filter((log: any) => {
      if (!term) return true;
      const name = `${log.employee?.firstName || ''} ${log.employee?.lastName || ''}`.toLowerCase();
      const code = (log.employee?.employeeCode || '').toLowerCase();
      const dept = (log.employee?.department?.name || '').toLowerCase();
      return name.includes(term) || code.includes(term) || dept.includes(term);
    });
  }, [logs, searchTerm]);

  const { uniqueLogs, summaryStats, personMap, allPersonRows } = useMemo(() => {
    const uniqueByDay = new Map<string, any>();
    for (const log of filteredLogs) {
      if (log.offDayWorked || log.isWeeklyOff) continue;
      const d = new Date(log.date);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (holidayDateSet.has(dateKey) && log.status === 'absent' && !log.checkIn) {
        continue;
      }
      const key = `${log.employeeId}-${dateKey}`;
      const existing = uniqueByDay.get(key);
      if (!existing) uniqueByDay.set(key, log);
      else if ((log.status === 'late' || log.status === 'half_day') && existing.status === 'present') {
        uniqueByDay.set(key, log);
      }
    }
    const uLogs = Array.from(uniqueByDay.values());

    const sStats = {
      present: uLogs.filter((l: any) => l.status === 'present').length,
      absent: uLogs.filter((l: any) => l.status === 'absent').length,
      late: uLogs.filter((l: any) => l.status === 'late').length,
      halfDay: uLogs.filter((l: any) => l.status === 'half_day').length,
      onLeave: uLogs.filter((l: any) => l.status === 'on_leave').length,
      extraHours: Math.round((filteredLogs.reduce((s: number, l: any) => s + (l.extraMinutes || 0), 0) / 60) * 10) / 10,
      total: filteredLogs.length,
    };

    interface PersonRow {
      employeeId: string;
      firstName?: string;
      lastName?: string;
      employeeCode?: string;
      department?: string;
      logs: any[];
      daysWorked: number;
      present: number;
      late: number;
      halfDay: number;
      onLeave: number;
      absent: number;
      totalMins: number;
      extraMins: number;
    }

    const pMap = new Map<string, PersonRow>();
    for (const log of filteredLogs) {
      if (!log.employeeId) continue;
      const d = new Date(log.date);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (holidayDateSet.has(dateKey) && log.status === 'absent' && !log.checkIn) {
        continue;
      }
      let pRow = pMap.get(log.employeeId);
      if (!pRow) {
        pRow = {
          employeeId: log.employeeId,
          firstName: log.employee?.firstName,
          lastName: log.employee?.lastName,
          employeeCode: log.employee?.employeeCode,
          department: log.employee?.department?.name || '--',
          logs: [],
          daysWorked: 0,
          present: 0,
          late: 0,
          halfDay: 0,
          onLeave: 0,
          absent: 0,
          totalMins: 0,
          extraMins: 0,
        };
        pMap.set(log.employeeId, pRow);
      }
      pRow.logs.push(log);
      pRow.extraMins += log.extraMinutes || 0;
      pRow.totalMins += calcWorkedMins(log.checkIn, log.checkOut);
    }

    for (const dayLog of uLogs) {
      const pRow = pMap.get(dayLog.employeeId);
      if (!pRow) continue;
      if (dayLog.status === 'present') {
        pRow.present++;
        pRow.daysWorked++;
      } else if (dayLog.status === 'late') {
        pRow.late++;
        pRow.daysWorked++;
      } else if (dayLog.status === 'half_day') {
        pRow.halfDay++;
        pRow.daysWorked += 0.5;
      } else if (dayLog.status === 'on_leave') {
        pRow.onLeave++;
      } else if (dayLog.status === 'absent') {
        pRow.absent++;
      }
    }

    const search = searchTerm.trim().toLowerCase();
    const matchesSearch = (first?: string, last?: string, code?: string, dept?: string) => {
      if (!search) return true;
      return (
        `${first || ''} ${last || ''}`.toLowerCase().includes(search) ||
        (code || '').toLowerCase().includes(search) ||
        (dept || '').toLowerCase().includes(search)
      );
    };

    for (const w of workdays || []) {
      if (!w?.employeeId || pMap.has(w.employeeId)) continue;
      if (!matchesSearch(w.firstName, w.lastName, w.employeeCode, w.department)) continue;
      pMap.set(w.employeeId, {
        employeeId: w.employeeId,
        firstName: w.firstName,
        lastName: w.lastName,
        employeeCode: w.employeeCode,
        department: w.department || '--',
        logs: [],
        daysWorked: 0,
        present: 0,
        late: 0,
        halfDay: 0,
        onLeave: 0,
        absent: 0,
        totalMins: 0,
        extraMins: 0,
      });
    }

    const sortedRows = Array.from(pMap.values()).sort((a, b) =>
      `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`),
    );

    return {
      uniqueLogs: uLogs,
      summaryStats: sStats,
      personMap: pMap,
      allPersonRows: sortedRows,
    };
  }, [filteredLogs, holidayDateSet, workdays, searchTerm]);

  const row = (p: any) => workdayMap.get(p.employeeId);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const p of allPersonRows) {
      if (p.department && p.department !== '--') set.add(p.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allPersonRows]);

  const personRows = useMemo(() => {
    return allPersonRows.filter((p) => {
      if (deptFilter && p.department !== deptFilter) return false;
      const w = workdayMap.get(p.employeeId);
      if (focusFilter === 'has_late') return (w?.late ?? p.late) > 0;
      if (focusFilter === 'has_lop') return (w?.lateLop ?? 0) > 0;
      if (focusFilter === 'has_half_day') return (w?.halfDay ?? p.halfDay) > 0;
      if (focusFilter === 'has_leave') return (w?.onLeave ?? p.onLeave) > 0;
      if (focusFilter === 'has_absent') return (w?.absent ?? p.absent) > 0;
      if (focusFilter === 'has_extra') return p.extraMins > 0;
      return true;
    });
  }, [allPersonRows, deptFilter, focusFilter, workdayMap]);

  const selectedPerson = selectedEmpId ? personMap.get(selectedEmpId) : null;
  const selectedPersonLogs = selectedPerson
    ? [...selectedPerson.logs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    : [];

  const selectedPersonHolidays = selectedPerson
    ? (paidHolidayMap.get(selectedPerson.employeeId) ?? []).map((key: string) => ({
        date: key,
        name: holidayNameByDate.get(key) || 'Holiday',
      }))
    : [];

  const mergedPersonLogs = selectedPerson
    ? mergePaidHolidayRows(selectedPersonLogs, selectedPersonHolidays)
        .slice()
        .sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime())
    : [];

  const summariesLoaded = !logsLoading && !workdaysLoading && (workdays?.length ?? 0) >= 0;

  const summaryFor = (p: any): MonthlySummaryRow | null => {
    const w = workdayMap.get(p.employeeId);
    if (!w) return null;
    return {
      employeeId: w.employeeId,
      employeeCode: w.employeeCode,
      firstName: w.firstName,
      lastName: w.lastName,
      department: w.department,
      totalWorkingDays: w.totalWorkingDays,
      paidHolidays: w.paidHolidays,
      present: w.present,
      late: w.late,
      lateLop: w.lateLop,
      maxLateAllowance: w.maxLateAllowance,
      halfDay: w.halfDay,
      onLeave: w.onLeave,
      absent: w.absent,
      totalExtraMins: w.totalExtraMins,
      reconciles: w.reconciles,
    };
  };

  const exportAllExcel = async () => {
    if (!personRows.length || !summariesLoaded) return;
    const summaries = personRows.map((p: any) => summaryFor(p)).filter(Boolean) as MonthlySummaryRow[];
    if (!summaries.length) return;
    await exportAllReport({ summaries, year, month });
  };

  const exportSelectedExcel = async () => {
    if (!selectedPerson || !summariesLoaded) return;
    const summary = summaryFor(selectedPerson);
    if (!summary) return;
    await exportEmployeeReport({
      summary,
      logs: mergedPersonLogs,
      paidHolidays: selectedPersonHolidays,
      year,
      month,
    });
  };

  const columns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (p: any) => `${p.firstName || ''} ${p.lastName || ''}`.trim(),
      render: (p: any) => (
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-xl border font-bold text-xs flex items-center justify-center shrink-0"
            style={{
              background: selectedEmpId === p.employeeId ? 'rgba(16,185,129,0.18)' : 'rgba(99,102,241,0.12)',
              borderColor: selectedEmpId === p.employeeId ? 'rgba(16,185,129,0.4)' : 'rgba(99,102,241,0.28)',
              color: selectedEmpId === p.employeeId ? 'var(--success-text)' : '#6366F1',
            }}
          >
            {p.firstName?.[0] || 'E'}
            {p.lastName?.[0] || ''}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {p.firstName} {p.lastName}
            </div>
            <div className="text-[10px] uppercase font-bold tracking-wider font-mono" style={{ color: 'var(--text-secondary)' }}>
              {p.employeeCode}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'department',
      header: 'Department',
      sortable: true,
      sortValue: (p: any) => p.department || '',
      render: (p: any) => (
        <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {p.department}
        </span>
      ),
    },
    {
      key: 'daysWorked',
      header: 'Days Worked',
      sortable: true,
      sortValue: (p: any) => p.daysWorked,
      render: (p: any) => (
        <span className="font-mono text-sm font-black tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {p.daysWorked}
        </span>
      ),
    },
    {
      key: 'totalWorkingDays',
      header: 'Working Days',
      sortable: true,
      sortValue: (p: any) => row(p)?.totalWorkingDays ?? p.daysWorked,
      render: (p: any) => (
        <span className="font-mono text-sm font-black tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {row(p)?.totalWorkingDays ?? p.daysWorked}
        </span>
      ),
    },
    {
      key: 'paidHolidays',
      header: 'Holidays',
      sortable: true,
      sortValue: (p: any) => row(p)?.paidHolidays ?? 0,
      render: (p: any) => {
        const val = row(p)?.paidHolidays ?? 0;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={val ? { background: 'rgba(139,92,246,0.12)', color: '#7C3AED' } : { color: 'var(--text-muted)' }}
          >
            {val}
          </span>
        );
      },
    },
    {
      key: 'present',
      header: 'Present',
      sortable: true,
      sortValue: (p: any) => row(p)?.present ?? p.present,
      render: (p: any) => {
        const val = row(p)?.present ?? p.present;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={val ? { background: 'var(--success-bg)', color: 'var(--success-text)' } : { color: 'var(--text-muted)' }}
          >
            {val}
          </span>
        );
      },
    },
    {
      key: 'late',
      header: 'Late',
      sortable: true,
      sortValue: (p: any) => row(p)?.late ?? p.late,
      render: (p: any) => {
        const w = row(p);
        const late = w?.late ?? p.late;
        const allow = w?.maxLateAllowance;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums whitespace-nowrap"
            style={late ? { background: 'var(--warning-bg)', color: 'var(--warning-text)' } : { color: 'var(--text-muted)' }}
          >
            {late}
            {allow ? <span className="ml-1 text-[9px] opacity-75">/ {allow}</span> : null}
          </span>
        );
      },
    },
    {
      key: 'lateLop',
      header: 'Late → LOP',
      sortable: true,
      sortValue: (p: any) => row(p)?.lateLop ?? 0,
      render: (p: any) => {
        const v = row(p)?.lateLop ?? 0;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={v ? { background: 'var(--danger-bg)', color: 'var(--danger-text)' } : { color: 'var(--text-muted)' }}
          >
            {v}
          </span>
        );
      },
    },
    {
      key: 'halfDay',
      header: 'Half Day',
      sortable: true,
      sortValue: (p: any) => row(p)?.halfDay ?? p.halfDay,
      render: (p: any) => {
        const v = row(p)?.halfDay ?? p.halfDay;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={v ? { background: 'var(--info-bg)', color: 'var(--info-text)' } : { color: 'var(--text-muted)' }}
          >
            {v}
          </span>
        );
      },
    },
    {
      key: 'onLeave',
      header: 'Leave',
      sortable: true,
      sortValue: (p: any) => row(p)?.onLeave ?? p.onLeave,
      render: (p: any) => {
        const v = row(p)?.onLeave ?? p.onLeave;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={v ? { background: 'rgba(99,102,241,0.12)', color: '#6366F1' } : { color: 'var(--text-muted)' }}
          >
            {v}
          </span>
        );
      },
    },
    {
      key: 'absent',
      header: 'Absent',
      sortable: true,
      sortValue: (p: any) => row(p)?.absent ?? p.absent,
      render: (p: any) => {
        const v = row(p)?.absent ?? p.absent;
        return (
          <span
            className="font-mono text-xs font-bold px-2 py-0.5 rounded-md tabular-nums"
            style={v ? { background: 'var(--danger-bg)', color: 'var(--danger-text)' } : { color: 'var(--text-muted)' }}
          >
            {v}
          </span>
        );
      },
    },
    {
      key: 'totalHours',
      header: 'Total Hrs',
      sortable: true,
      sortValue: (p: any) => p.totalMins,
      render: (p: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {fmtHours(p.totalMins)}
        </span>
      ),
    },
    {
      key: 'overtime',
      header: 'Extra Hrs',
      sortable: true,
      sortValue: (p: any) => p.extraMins,
      render: (p: any) => (
        <span
          className="font-mono text-xs font-bold tabular-nums"
          style={{ color: p.extraMins ? '#7C3AED' : 'var(--text-muted)' }}
        >
          {p.extraMins ? `${Math.round((p.extraMins / 60) * 10) / 10}h` : '--'}
        </span>
      ),
    },
  ];

  const detailColumns: Column<any>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (r: any) => new Date(r.date ?? 0).getTime(),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {r.date ? new Date(r.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }) : '--'}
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
      header: 'Hours',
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
      header: 'Extra Hours',
      sortable: true,
      sortValue: (r: any) => Number(r.extraMinutes || 0),
      render: (r: any) => (
        <span
          className="font-mono text-xs font-bold tabular-nums"
          style={{ color: r.extraMinutes ? '#7C3AED' : 'var(--text-muted)' }}
        >
          {r.checkOut && r.extraMinutes ? `${Math.round((r.extraMinutes / 60) * 10) / 10}h` : '--'}
        </span>
      ),
    },
    {
      key: 'checkoutType',
      header: 'Checkout',
      render: (r: any) => (
        <div className="flex items-center gap-1.5">
          <DetailCheckoutBadge type={r.checkoutType} />
          {r.dailyWorkReport?.content && (
            <button
              type="button"
              onClick={() => setReportLog(r)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold cursor-pointer"
              style={{
                background: 'rgba(16,185,129,0.10)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: 'var(--success-text)',
              }}
              title="Read daily work report"
            >
              <FileText size={10} aria-hidden="true" />
              Report
            </button>
          )}
        </div>
      ),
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
      key: 'photo',
      header: 'Photo',
      render: (r: any) => <CheckInPhotoButton log={r} onSelect={setPreviewLog} />,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (r: any) => (r.status || '').toString(),
      render: (r: any) => <DetailStatusBadge row={r} />,
    },
  ];

  const hasFilters = Boolean(searchTerm || deptFilter || focusFilter !== 'all');
  const monthLabel = new Date(0, month - 1).toLocaleString('default', { month: 'long' });
  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Header & KPI Strip */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(99,102,241,0.12)',
                borderColor: 'rgba(99,102,241,0.28)',
                color: '#6366F1',
              }}
            >
              <Users size={24} aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                  Monthly Attendance Report
                </h1>
                <span
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border"
                  style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <CalendarIcon size={11} aria-hidden="true" />
                  {monthLabel} {year}
                </span>
              </div>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Monthly working-day reconciliation, late-to-LOP tracking, paid holidays, and downloadable team spreadsheets.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <MonthYearStepper
              year={year}
              month={month}
              onChange={(y, m) => {
                setYear(y);
                setMonth(m);
                setSelectedEmpId(null);
              }}
            />
            <ExpandButton
              expanded={showFilters}
              onClick={() => setShowFilters((s) => !s)}
              labelCollapsed="Filters"
              labelExpanded="Hide Filters"
              tone="sky"
            />
            <button
              type="button"
              onClick={exportAllExcel}
              disabled={!summariesLoaded || !personRows.length}
              title={summariesLoaded ? `Export all ${personRows.length} matching employee(s)` : 'Loading attendance data...'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              style={{
                background: 'rgba(16,185,129,0.12)',
                borderColor: 'rgba(16,185,129,0.32)',
                color: 'var(--success-text)',
              }}
            >
              <Download size={14} aria-hidden="true" />
              Export All
            </button>
          </div>
        </div>

        {/* Interactive Team KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setFocusFilter('all')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'all' ? 'var(--success-bg)' : 'var(--surface-alt)',
              borderColor: focusFilter === 'all' ? 'var(--success-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--success-text)' }}>
              <span>Present Punches</span>
              <CheckCircle2 size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--success-text)' }}>
              <NumberCounter value={summaryStats.present} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFocusFilter((p) => (p === 'has_late' ? 'all' : 'has_late'))}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'has_late' ? 'var(--warning-bg)' : 'var(--surface-alt)',
              borderColor: focusFilter === 'has_late' ? 'var(--warning-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--warning-text)' }}>
              <span>Late Days</span>
              <ClockIcon size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--warning-text)' }}>
              <NumberCounter value={summaryStats.late} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFocusFilter((p) => (p === 'has_half_day' ? 'all' : 'has_half_day'))}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'has_half_day' ? 'var(--info-bg)' : 'var(--surface-alt)',
              borderColor: focusFilter === 'has_half_day' ? 'var(--info-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--info-text)' }}>
              <span>Half Day</span>
              <AlertCircle size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--info-text)' }}>
              <NumberCounter value={summaryStats.halfDay} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFocusFilter((p) => (p === 'has_leave' ? 'all' : 'has_leave'))}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'has_leave' ? 'rgba(99,102,241,0.12)' : 'var(--surface-alt)',
              borderColor: focusFilter === 'has_leave' ? 'rgba(99,102,241,0.35)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: '#6366F1' }}>
              <span>On Leave</span>
              <CalendarIcon size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: '#6366F1' }}>
              <NumberCounter value={summaryStats.onLeave} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFocusFilter((p) => (p === 'has_absent' ? 'all' : 'has_absent'))}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'has_absent' ? 'var(--danger-bg)' : 'var(--surface-alt)',
              borderColor: focusFilter === 'has_absent' ? 'var(--danger-border)' : 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: 'var(--danger-text)' }}>
              <span>Absent</span>
              <XCircle size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: 'var(--danger-text)' }}>
              <NumberCounter value={summaryStats.absent} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFocusFilter((p) => (p === 'has_extra' ? 'all' : 'has_extra'))}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all active:scale-[0.98]"
            style={{
              background: focusFilter === 'has_extra' ? 'rgba(139,92,246,0.14)' : 'rgba(139,92,246,0.06)',
              borderColor: focusFilter === 'has_extra' ? 'rgba(139,92,246,0.4)' : 'rgba(139,92,246,0.22)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider opacity-85" style={{ color: '#7C3AED' }}>
              <span>Extra Hours</span>
              <Timer size={13} aria-hidden="true" />
            </div>
            <div className="text-xl font-extrabold mt-1" style={{ color: '#7C3AED' }}>
              <NumberCounter value={summaryStats.extraHours} decimals={1} suffix="h" />
            </div>
          </button>
        </div>
      </div>

      {/* Expandable Filter Panel */}
      <ExpandableCard
        title="Filter & Focus Controls"
        subtitle="Filter monthly employee summaries by search query, department, or exception focus"
        icon={SlidersHorizontal}
        tone="sky"
        expanded={showFilters}
        onToggle={setShowFilters}
        rightSlot={
          hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setDeptFilter('');
                setFocusFilter('all');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-xs font-bold cursor-pointer"
              style={{
                background: 'var(--danger-bg)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger-text)',
              }}
            >
              <X size={12} aria-hidden="true" />
              Reset
            </button>
          ) : null
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--text-secondary)' }}>
              Search Employee
            </label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
              <input
                type="text"
                placeholder="Search by employee name, code, or department..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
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

          <div className="md:col-span-3 flex justify-end">
            <span className="text-xs font-semibold py-2" style={{ color: 'var(--text-secondary)' }}>
              Showing <strong style={{ color: 'var(--text-primary)' }}>{personRows.length}</strong> of {allPersonRows.length} employees
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
          <span className="text-[11px] font-bold uppercase tracking-wider mr-1" style={{ color: 'var(--text-secondary)' }}>
            Focus:
          </span>
          {(
            [
              { id: 'all', label: 'All Employees' },
              { id: 'has_late', label: 'With Late' },
              { id: 'has_lop', label: 'With Late → LOP' },
              { id: 'has_absent', label: 'With Absences' },
              { id: 'has_extra', label: 'With Extra Hours' },
            ] as { id: AdminFocusFilter; label: string }[]
          ).map((pill) => {
            const active = focusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFocusFilter(pill.id)}
                className="px-3 py-1 rounded-full border text-xs font-bold cursor-pointer transition-all active:scale-95"
                style={{
                  background: active ? 'rgba(16,185,129,0.12)' : 'var(--surface-alt)',
                  borderColor: active ? 'rgba(16,185,129,0.35)' : 'var(--border)',
                  color: active ? 'var(--success-text)' : 'var(--text-secondary)',
                }}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </ExpandableCard>

      {/* Month Content Area */}
      <DirectionalSlideContainer slideKey={`${year}-${month}`} orderIndex={year * 12 + month} className="space-y-5">
        {logsLoading ? (
          <div
            className="rounded-2xl border p-12 flex flex-col items-center justify-center gap-3 shadow-sm"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <Spinner size="lg" />
            <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Compiling monthly attendance ledger for {monthLabel} {year}...
            </p>
          </div>
        ) : (
          <>
            <div
              className="rounded-2xl border p-4 sm:p-6 shadow-sm"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <div>
                  <h2 className="text-base sm:text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                    Per-Person Monthly Summary
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Click any employee row below to inspect day-by-day check-ins, photos, and paid holidays.
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {selectedPerson && (
                    <button
                      type="button"
                      onClick={exportSelectedExcel}
                      disabled={!summariesLoaded}
                      title="Export the selected employee's summary and day-by-day detail"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{
                        background: 'var(--success-bg)',
                        borderColor: 'var(--success-border)',
                        color: 'var(--success-text)',
                      }}
                    >
                      <Download size={13} aria-hidden="true" />
                      Export Selected
                    </button>
                  )}
                </div>
              </div>

              <DataTable
                columns={columns}
                data={personRows}
                loading={logsLoading}
                keyField="employeeId"
                searchable={false}
                showToolbar={false}
                exportable={false}
                selectable={false}
                onRowClick={(p: any) =>
                  setSelectedEmpId(selectedEmpId === p.employeeId ? null : p.employeeId)
                }
                rowClassName={(p: any) =>
                  selectedEmpId === p.employeeId
                    ? 'cursor-pointer ring-1 ring-emerald-500/60 bg-emerald-500/5'
                    : 'cursor-pointer'
                }
              />
            </div>

            {selectedPerson && (
              <DirectionalSlideContainer slideKey={selectedPerson.employeeId} orderIndex={1}>
                <div
                  className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-center gap-4">
                      <div
                        className="w-11 h-11 rounded-2xl border font-bold text-sm flex items-center justify-center shrink-0"
                        style={{
                          background: 'rgba(16,185,129,0.14)',
                          borderColor: 'rgba(16,185,129,0.3)',
                          color: 'var(--success-text)',
                        }}
                      >
                        {selectedPerson.firstName?.[0] || 'E'}
                        {selectedPerson.lastName?.[0] || ''}
                      </div>
                      <div>
                        <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                          {selectedPerson.firstName} {selectedPerson.lastName}
                          <span className="ml-2 text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                            {selectedPerson.employeeCode}
                          </span>
                        </h3>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {monthLabel} {year} · {selectedPerson.department} · {selectedPerson.daysWorked} day(s) worked · {fmtHours(selectedPerson.totalMins)} total hours
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={exportSelectedExcel}
                        disabled={!summariesLoaded}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-transform active:scale-95 disabled:opacity-50"
                        style={{
                          background: 'var(--success-bg)',
                          borderColor: 'var(--success-border)',
                          color: 'var(--success-text)',
                        }}
                      >
                        <Download size={13} aria-hidden="true" />
                        Export Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedEmpId(null)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-transform active:scale-95"
                        style={{
                          background: 'var(--surface-alt)',
                          borderColor: 'var(--border)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <X size={13} aria-hidden="true" />
                        Close
                      </button>
                    </div>
                  </div>

                  {/* Quick Employee Monthly Strip */}
                  {(() => {
                    const w = row(selectedPerson);
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                        {[
                          { label: 'Working Days', val: w?.totalWorkingDays ?? selectedPerson.daysWorked, color: 'var(--text-primary)' },
                          { label: 'Present', val: w?.present ?? selectedPerson.present, color: 'var(--success-text)' },
                          { label: 'Late', val: w?.late ?? selectedPerson.late, color: 'var(--warning-text)' },
                          { label: 'Late → LOP', val: w?.lateLop ?? 0, color: 'var(--danger-text)' },
                          { label: 'Half Day', val: w?.halfDay ?? selectedPerson.halfDay, color: 'var(--info-text)' },
                          { label: 'Paid Holidays', val: w?.paidHolidays ?? 0, color: '#7C3AED' },
                          { label: 'Absent', val: w?.absent ?? selectedPerson.absent, color: 'var(--danger-text)' },
                        ].map((tile) => (
                          <div
                            key={tile.label}
                            className="rounded-xl border px-3 py-2"
                            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                          >
                            <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                              {tile.label}
                            </div>
                            <div className="text-base font-extrabold font-mono mt-0.5 tabular-nums" style={{ color: tile.color }}>
                              {tile.val}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  <DataTable
                    columns={detailColumns}
                    data={mergedPersonLogs}
                    loading={false}
                    keyField="id"
                    showToolbar={false}
                    selectable={false}
                    exportable={false}
                  />
                </div>
              </DirectionalSlideContainer>
            )}
          </>
        )}
      </DirectionalSlideContainer>

      <CheckInPhotoModal log={previewLog} onClose={() => setPreviewLog(null)} />

      <Modal open={!!reportLog} onClose={() => setReportLog(null)} title="Daily Work Report" size="md">
        {reportLog && (
          <div className="space-y-3 text-xs">
            <div className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
              {reportLog.date ? new Date(reportLog.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '--'}
            </div>
            <p
              className="whitespace-pre-wrap p-3.5 rounded-xl border leading-relaxed"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            >
              {reportLog.dailyWorkReport?.content || 'No work report recorded.'}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

function EmployeeSummary() {
  const { user } = useAuthStore();
  const empId = user?.employee?.id;

  const [year, setYear] = useState(getServerYear());
  const [month, setMonth] = useState(getServerMonth());
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [previewLog, setPreviewLog] = useState<any | null>(null);
  const [reportLog, setReportLog] = useState<any | null>(null);

  const { data: summary, isLoading } = useQuery({
    queryKey: ['attendance-summary', empId, year, month],
    queryFn: () => attendanceApiExt.getMonthlySummary(empId!, year, month),
    enabled: !!empId,
  });

  const presentDays = summary ? summary.present + summary.late + summary.halfDay * 0.5 : 0;
  const totalExpected = summary ? summary.totalDays : 0;
  const attendancePct = totalExpected > 0 ? Math.min(100, Math.round((presentDays / totalExpected) * 100)) : 0;

  const exportMyReport = async () => {
    if (!summary) return;
    await exportEmployeeReport({
      summary: {
        employeeId: empId!,
        firstName: user?.employee?.firstName,
        lastName: user?.employee?.lastName,
        employeeCode: user?.employee?.employeeCode,
        totalWorkingDays: summary.totalDays,
        paidHolidays: summary.paidHolidays ?? summary.holidays,
        present: summary.present,
        late: summary.late,
        lateLop: summary.lateLop ?? 0,
        maxLateAllowance: summary.maxLateAllowance,
        halfDay: summary.halfDay,
        onLeave: summary.onLeave,
        absent: summary.absent,
        holidays: summary.holidays,
        totalOvertimeMins: summary.totalOvertimeMins,
        totalExtraMins: summary.totalExtraMins,
      },
      logs: summary.logs || [],
      permissions: summary.permissions || [],
      year,
      month,
    });
  };

  const detailRows = useMemo(() => {
    const raw = [...(summary?.logs || [])].sort(
      (a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime(),
    );
    if (statusFilter === 'all') return raw;
    return raw.filter((r: any) => r.status === statusFilter);
  }, [summary, statusFilter]);

  const monthLabel = new Date(0, month - 1).toLocaleString('default', { month: 'long' });

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Hero Banner */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-4">
          <div
            className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
            style={{
              background: 'rgba(99,102,241,0.12)',
              borderColor: 'rgba(99,102,241,0.28)',
              color: '#6366F1',
            }}
          >
            <CalendarIcon size={24} aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                Monthly Attendance Report
              </h1>
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border"
                style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                {monthLabel} {year}
              </span>
            </div>
            <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              View your monthly working days, punctuality metrics, paid holidays, and daily check-in breakdown.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MonthYearStepper
            year={year}
            month={month}
            onChange={(y, m) => {
              setYear(y);
              setMonth(m);
            }}
          />
          <button
            type="button"
            onClick={exportMyReport}
            disabled={!summary}
            title="Export your summary and day-by-day detail"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              background: 'rgba(16,185,129,0.12)',
              borderColor: 'rgba(16,185,129,0.32)',
              color: 'var(--success-text)',
            }}
          >
            <Download size={14} aria-hidden="true" />
            Export Report
          </button>
        </div>
      </div>

      {/* Period Content with Directional Slide */}
      <DirectionalSlideContainer slideKey={`${year}-${month}`} orderIndex={year * 12 + month} className="space-y-5">
        {isLoading ? (
          <div
            className="rounded-2xl border p-12 flex flex-col items-center justify-center gap-3 shadow-sm"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <Spinner size="lg" />
            <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Loading attendance summary for {monthLabel} {year}...
            </p>
          </div>
        ) : summary ? (
          <>
            {/* Overview Ring & Metrics */}
            <div
              className="rounded-2xl border p-5 sm:p-6 shadow-sm"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between mb-5 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <h2 className="text-base sm:text-lg font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                  <CalendarIcon size={18} style={{ color: 'var(--success-text)' }} aria-hidden="true" />
                  This Month's Attendance
                </h2>
                <span
                  className="text-xs font-bold px-2.5 py-1 rounded-full border"
                  style={{
                    background: 'var(--success-bg)',
                    borderColor: 'var(--success-border)',
                    color: 'var(--success-text)',
                  }}
                >
                  <NumberCounter value={attendancePct} suffix="% Attendance" />
                </span>
              </div>

              <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
                <div className="relative flex-shrink-0">
                  <RingChart value={presentDays} max={totalExpected} color="var(--success)" />
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-lg font-extrabold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {presentDays}
                    </span>
                    <span className="text-[10px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      / {totalExpected} days
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 flex-1 w-full">
                  {[
                    { label: 'Working Days', value: summary.totalDays, decimals: 0, suffix: '', dot: 'var(--info)' },
                    { label: 'Present', value: summary.present + summary.late, decimals: 0, suffix: '', dot: 'var(--success)' },
                    { label: 'Late', value: summary.late, decimals: 0, suffix: '', dot: 'var(--warning)' },
                    { label: 'Late LOP', value: summary.lateLop ?? 0, decimals: 0, suffix: '', dot: 'var(--danger)' },
                    { label: 'Half Day', value: summary.halfDay, decimals: 0, suffix: '', dot: 'var(--info)' },
                    { label: 'On Leave', value: summary.onLeave, decimals: 0, suffix: '', dot: '#6366F1' },
                    { label: 'Absent', value: summary.absent, decimals: 0, suffix: '', dot: 'var(--danger)' },
                    { label: 'Paid Holidays', value: summary.paidHolidays ?? summary.holidays ?? 0, decimals: 0, suffix: '', dot: '#8B5CF6' },
                    { label: 'Permission', value: summary.permissions?.length ?? 0, decimals: 0, suffix: '', dot: 'var(--info)' },
                    { label: 'Extra Hours', value: Math.round(((summary.totalExtraMins ?? 0) / 60) * 10) / 10, decimals: 1, suffix: 'h', dot: '#7C3AED' },
                  ].map((tile) => (
                    <div
                      key={tile.label}
                      className="rounded-xl border px-3.5 py-2.5"
                      style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: tile.dot }} />
                        <span className="text-[11px] font-bold uppercase tracking-wider truncate" style={{ color: 'var(--text-secondary)' }}>
                          {tile.label}
                        </span>
                      </div>
                      <div className="text-lg font-extrabold font-mono mt-1" style={{ color: 'var(--text-primary)' }}>
                        <NumberCounter value={Number(tile.value || 0)} decimals={tile.decimals} suffix={tile.suffix} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Daily Breakdown Table */}
            <div
              className="rounded-2xl border p-4 sm:p-6 shadow-sm"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <div>
                  <h2 className="text-base sm:text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                    Daily Attendance Breakdown
                  </h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Showing {detailRows.length} of {summary.logs?.length ?? 0} day records
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'present', label: 'Present' },
                    { id: 'late', label: 'Late' },
                    { id: 'half_day', label: 'Half Day' },
                    { id: 'on_leave', label: 'On Leave' },
                    { id: 'absent', label: 'Absent' },
                    { id: 'paid_holiday', label: 'Holiday' },
                  ].map((pill) => {
                    const active = statusFilter === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setStatusFilter(pill.id)}
                        className="px-3 py-1 rounded-full border text-xs font-bold cursor-pointer transition-all active:scale-95"
                        style={{
                          background: active ? 'rgba(16,185,129,0.12)' : 'var(--surface-alt)',
                          borderColor: active ? 'rgba(16,185,129,0.35)' : 'var(--border)',
                          color: active ? 'var(--success-text)' : 'var(--text-secondary)',
                        }}
                      >
                        {pill.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <DataTable
                columns={[
                  {
                    key: 'date',
                    header: 'Date',
                    sortable: true,
                    sortValue: (r: any) => new Date(r.date ?? 0).getTime(),
                    render: (r: any) => (
                      <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {r.date ? new Date(r.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }) : '--'}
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
                    header: 'Hours',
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
                    header: 'Extra Hours',
                    sortable: true,
                    sortValue: (r: any) => Number(r.extraMinutes || 0),
                    render: (r: any) => (
                      <span
                        className="font-mono text-xs font-bold tabular-nums"
                        style={{ color: r.extraMinutes ? '#7C3AED' : 'var(--text-muted)' }}
                      >
                        {r.checkOut && r.extraMinutes ? `${Math.round((r.extraMinutes / 60) * 10) / 10}h` : '--'}
                      </span>
                    ),
                  },
                  {
                    key: 'checkoutType',
                    header: 'Checkout',
                    render: (r: any) => (
                      <div className="flex items-center gap-1.5">
                        <DetailCheckoutBadge type={r.checkoutType} />
                        {r.dailyWorkReport?.content && (
                          <button
                            type="button"
                            onClick={() => setReportLog(r)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold cursor-pointer"
                            style={{
                              background: 'rgba(16,185,129,0.10)',
                              borderColor: 'rgba(16,185,129,0.28)',
                              color: 'var(--success-text)',
                            }}
                          >
                            <FileText size={10} aria-hidden="true" />
                            Report
                          </button>
                        )}
                      </div>
                    ),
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
                    key: 'photo',
                    header: 'Photo',
                    render: (r: any) => <CheckInPhotoButton log={r} onSelect={setPreviewLog} />,
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    sortable: true,
                    sortValue: (r: any) => (r.status || '').toString(),
                    render: (r: any) => <DetailStatusBadge row={r} />,
                  },
                ]}
                data={detailRows}
                loading={false}
                keyField="id"
                showToolbar={false}
                selectable={false}
                exportable={false}
              />
            </div>
          </>
        ) : (
          <div
            className="text-center p-12 rounded-2xl border shadow-sm"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
          >
            No summary data found for this period.
          </div>
        )}
      </DirectionalSlideContainer>

      <CheckInPhotoModal
        log={previewLog}
        onClose={() => setPreviewLog(null)}
        employeeLabel={
          user?.employee
            ? `${user.employee.firstName || ''} ${user.employee.lastName || ''}`.trim() +
              (user.employee.employeeCode ? ` (${user.employee.employeeCode})` : '')
            : undefined
        }
      />

      <Modal open={!!reportLog} onClose={() => setReportLog(null)} title="Daily Work Report" size="md">
        {reportLog && (
          <div className="space-y-3 text-xs">
            <div className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
              {reportLog.date ? new Date(reportLog.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '--'}
            </div>
            <p
              className="whitespace-pre-wrap p-3.5 rounded-xl border leading-relaxed"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            >
              {reportLog.dailyWorkReport?.content || 'No work report recorded.'}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function SummaryPage() {
  return useIsAdmin() ? <AdminSummary /> : <EmployeeSummary />;
}

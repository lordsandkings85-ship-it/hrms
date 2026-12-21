import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../store/useAuthStore';
import { attendanceApiExt, attendanceApi, leaveApi } from '../../../api/client';
import { Calendar as CalendarIcon, CheckCircle, XCircle, Clock as ClockIcon, AlertCircle, Search, Users, Download } from 'lucide-react';
import { Spinner } from '../../../components/ui/Spinner';
import { RingChart } from '../../../components/ui/RingChart';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { getServerYear, getServerMonth } from '../../../utils/serverTime';
import { fmtTime12 } from '../../../utils/formatDate';
import { CheckInPhotoButton, CheckInPhotoModal } from '../../../components/attendance/CheckInPhotoModal';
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
  return !!user?.isSuperAdmin || !!user?.role?.isSystem || ['admin','hr','human resource','manager'].some(r => role.includes(r));
}

function AdminSummary() {
  const [year, setYear] = useState(getServerYear());
  const [month, setMonth] = useState(getServerMonth());
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState<string | null>(null);
  const [previewLog, setPreviewLog] = useState<any | null>(null);

  const { data: logs, isLoading: logsLoading } = useQuery({
    queryKey: ['attendance-monthly-report', year, month],
    queryFn: async () => { const r = await attendanceApi.listMonthly(year, month); return Array.isArray(r) ? r : []; },
  });

  const { data: workdays, isLoading: workdaysLoading } = useQuery({
    queryKey: ['attendance-monthly-workdays', year, month],
    queryFn: async () => { const r = await attendanceApi.monthlyWorkdays(year, month); return Array.isArray(r) ? r : []; },
  });

  const workdayMap = useMemo(() => {
    return new Map((workdays || []).map((w: any) => [w.employeeId, w]));
  }, [workdays]);

  const { data: holidays } = useQuery({
    queryKey: ['holidays-list', year, month],
    queryFn: () => leaveApi.listHolidays(),
  });

  const holidayDateSet = useMemo(() => {
    return new Set(
      (holidays || []).map((h: any) => {
        const d = new Date(h.date);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })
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

  // Backend-derived paid-holiday dates per employee (local "YYYY-MM-DD") — the
  // authoritative working-day-aware day set for rendering the individual days.
  const paidHolidayMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const w of workdays || []) {
      if (Array.isArray(w.paidHolidayDates)) m.set(w.employeeId, w.paidHolidayDates);
    }
    return m;
  }, [workdays]);

  const filtered = (logs || []).filter((log: any) => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return true;
    const name = ((log.employee?.firstName || '') + ' ' + (log.employee?.lastName || '')).toLowerCase();
    const code = (log.employee?.employeeCode || '').toLowerCase();
    return name.includes(term) || code.includes(term);
  });

  // Dedupe by employee+day so multiple punches on the same day count once.
  // Late/half_day take priority over present for the same day.
  const uniqueByDay = new Map<string, any>();
  for (const log of filtered) {
    // Weekly-off punches are attendance evidence, not working-day attendance.
    // The backend annotates them from the employee's workweek + Saturday rule.
    if (log.offDayWorked || log.isWeeklyOff) continue;
    const d = new Date(log.date);
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // If it's a holiday and log is absent with no punch, skip it
    if (holidayDateSet.has(dateKey) && log.status === 'absent' && !log.checkIn) {
      continue;
    }
    const key = `${log.employeeId}-${dateKey}`;
    const existing = uniqueByDay.get(key);
    if (!existing) uniqueByDay.set(key, log);
    else if ((log.status === 'late' || log.status === 'half_day') && existing.status === 'present') uniqueByDay.set(key, log);
  }
  const uniqueLogs = Array.from(uniqueByDay.values());

  const summaryStats = {
    present: uniqueLogs.filter((l: any) => l.status === 'present').length,
    absent: uniqueLogs.filter((l: any) => l.status === 'absent').length,
    late: uniqueLogs.filter((l: any) => l.status === 'late').length,
    halfDay: uniqueLogs.filter((l: any) => l.status === 'half_day').length,
    onLeave: uniqueLogs.filter((l: any) => l.status === 'on_leave').length,
    totalExtraMins: filtered.reduce((s: number, l: any) => s + (l.extraMinutes || 0), 0),
    total: filtered.length,
  };

  // ---- Per-person aggregation: one row per employee ----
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

  const personMap = new Map<string, PersonRow>();
  for (const log of filtered) {
    if (!log.employeeId) continue;
    const d = new Date(log.date);
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (holidayDateSet.has(dateKey) && log.status === 'absent' && !log.checkIn) {
      continue;
    }
    let row = personMap.get(log.employeeId);
    if (!row) {
      row = {
        employeeId: log.employeeId,
        firstName: log.employee?.firstName,
        lastName: log.employee?.lastName,
        employeeCode: log.employee?.employeeCode,
        department: log.employee?.department?.name || '--',
        logs: [],
        daysWorked: 0, present: 0, late: 0, halfDay: 0, onLeave: 0, absent: 0,
        totalMins: 0, extraMins: 0,
      };
      personMap.set(log.employeeId, row);
    }
    row.logs.push(log);
    row.extraMins += log.extraMinutes || 0;
    if (log.checkIn && log.checkOut) {
      const a = new Date(log.checkIn).getTime();
      const b = new Date(log.checkOut).getTime();
      if (!isNaN(a) && !isNaN(b) && b > a) row.totalMins += Math.round((b - a) / 60000);
    }
  }
  for (const dayLog of uniqueLogs) {
    const row = personMap.get(dayLog.employeeId);
    if (!row) continue;
    if (dayLog.status === 'present') {
      row.present++;
      row.daysWorked++;
    } else if (dayLog.status === 'late') {
      row.late++;
      row.daysWorked++;
    } else if (dayLog.status === 'half_day') {
      row.halfDay++;
      row.daysWorked += 0.5;
    } else if (dayLog.status === 'on_leave') {
      row.onLeave++;
    } else if (dayLog.status === 'absent') {
      row.absent++;
    }
  }
  // Bring in active employees that have no logged attendance rows this month
  // (working-day totals/absences still apply to them from the backend summary).
  // The search term must apply here too — otherwise typing a name ADDS every
  // zero-log employee back to the table and to the export.
  const search = searchTerm.trim().toLowerCase();
  const matchesSearch = (first?: string, last?: string, code?: string) => {
    if (!search) return true;
    return (
      `${first || ''} ${last || ''}`.toLowerCase().includes(search) ||
      (code || '').toLowerCase().includes(search)
    );
  };
  for (const w of workdays || []) {
    if (!w?.employeeId || personMap.has(w.employeeId)) continue;
    if (!matchesSearch(w.firstName, w.lastName, w.employeeCode)) continue;
    personMap.set(w.employeeId, {
      employeeId: w.employeeId,
      firstName: w.firstName,
      lastName: w.lastName,
      employeeCode: w.employeeCode,
      department: w.department || '--',
      logs: [],
      daysWorked: 0, present: 0, late: 0, halfDay: 0, onLeave: 0, absent: 0,
      totalMins: 0, extraMins: 0,
    });
  }
  const personRows = Array.from(personMap.values()).sort((a, b) =>
    `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));

  const row = (p: any) => workdayMap.get(p.employeeId);

  const fmtHours = (mins: number) => {
    if (!mins) return '--';
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  };

  const selectedPerson = selectedEmpId ? personMap.get(selectedEmpId) : null;
  const selectedPersonLogs = selectedPerson
    ? [...selectedPerson.logs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    : [];

  // Paid holidays the employee did not punch on render as explicit "Paid Holiday"
  // rows (with the holiday name) in both the day detail and the report export.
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

  // Every export must run off the backend summary. The old code fell back to the
  // frontend-derived p.* counts when workdayMap had not loaded, which silently
  // relabelled "days worked" as "Total Working Days" and counted absent differently.
  // The button is disabled while either query is in flight instead.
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
    await exportEmployeeReport({ summary, logs: mergedPersonLogs, paidHolidays: selectedPersonHolidays, year, month });
  };

  // ---- Per-person summary columns ----
  const columns: Column<any>[] = [
    { key: 'employee', header: 'Employee', render: (p: any) => (
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-full bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 font-bold text-xs flex items-center justify-center shrink-0">
          {p.firstName?.[0] || 'E'}{p.lastName?.[0] || ''}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-[var(--text-primary)] truncate">{p.firstName} {p.lastName}</div>
          <div className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider font-mono">{p.employeeCode}</div>
        </div>
      </div>
    )},
    { key: 'department', header: 'Department', render: (p: any) => (
      <span className="text-xs font-semibold text-[var(--text-muted)]">{p.department}</span>
    )},
    { key: 'daysWorked', header: 'Days Worked', render: (p: any) => (
      <span className="font-mono text-sm font-black text-slate-900 dark:text-white">{p.daysWorked}</span>
    )},
    { key: 'totalWorkingDays', header: 'Total Working Days', render: (p: any) => (
      <span className="font-mono text-sm font-black text-slate-900 dark:text-white">{row(p)?.totalWorkingDays ?? p.daysWorked}</span>
    )},
    { key: 'paidHolidays', header: 'Paid Holidays', render: (p: any) => (
      <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${(row(p)?.paidHolidays ?? 0) ? 'bg-purple-500/10 text-purple-500' : 'text-slate-400'}`}>{row(p)?.paidHolidays ?? 0}</span>
    )},
    { key: 'present', header: 'Present', render: (p: any) => (
      <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${(row(p)?.present ?? p.present) ? 'bg-emerald-500/10 text-emerald-500' : 'text-slate-400'}`}>{row(p)?.present ?? p.present}</span>
    )},
    { key: 'late', header: 'Late', render: (p: any) => {
      const w = row(p);
      const late = w?.late ?? p.late;
      const allow = w?.maxLateAllowance;
      return (
        <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${late ? 'bg-amber-500/10 text-amber-500' : 'text-slate-400'}`}>
          {late}{allow ? <span className="ml-1 text-[9px] opacity-70">/ {allow}</span> : null}
        </span>
      );
    }},
    { key: 'lateLop', header: 'Late → LOP', render: (p: any) => {
      const v = row(p)?.lateLop ?? 0;
      return <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${v ? 'bg-rose-500/10 text-rose-500' : 'text-slate-400'}`}>{v}</span>;
    }},
    { key: 'halfDay', header: 'Half Day', render: (p: any) => (
      <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${(row(p)?.halfDay ?? p.halfDay) ? 'bg-blue-500/10 text-blue-500' : 'text-slate-400'}`}>{row(p)?.halfDay ?? p.halfDay}</span>
    )},
    { key: 'onLeave', header: 'On Leave', render: (p: any) => (
      <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${(row(p)?.onLeave ?? p.onLeave) ? 'bg-indigo-500/10 text-indigo-500' : 'text-slate-400'}`}>{row(p)?.onLeave ?? p.onLeave}</span>
    )},
    { key: 'absent', header: 'Absent', render: (p: any) => (
      <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${(row(p)?.absent ?? p.absent) ? 'bg-rose-500/10 text-rose-500' : 'text-slate-400'}`}>{row(p)?.absent ?? p.absent}</span>
    )},
    { key: 'totalHours', header: 'Total Hours', render: (p: any) => (
      <span className="font-mono text-xs font-bold text-[var(--text-primary)]">{fmtHours(p.totalMins)}</span>
    )},
    { key: 'overtime', header: 'Extra Hours', render: (p: any) => (
      <span className={`font-mono text-xs font-bold ${p.extraMins ? 'text-purple-500' : 'text-slate-400'}`}>
        {p.extraMins ? `${Math.round(p.extraMins / 60 * 10) / 10}h` : '--'}
      </span>
    )},
  ];

  // ---- Detail panel columns (per-day punches of the selected person) ----
  const detailColumns: Column<any>[] = [
    { key: 'date', header: 'Date', render: (row: any) => (
      <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
        {row.date ? new Date(row.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }) : '--'}
      </span>
    )},
    { key: 'checkIn', header: 'Check In', render: (row: any) => (
      <span className="font-mono text-xs text-emerald-500">
        {row.checkIn ? fmtTime12(row.checkIn) : '--'}
      </span>
    )},
    { key: 'checkOut', header: 'Check Out', render: (row: any) => (
      <span className="font-mono text-xs text-rose-500">
        {row.checkOut ? fmtTime12(row.checkOut) : '--'}
      </span>
    )},
    { key: 'hours', header: 'Hours', render: (row: any) => (
      <span className="font-mono text-xs font-bold text-[var(--text-primary)]">{fmtDuration(row.checkIn, row.checkOut)}</span>
    )},
    { key: 'extra', header: 'Extra Hours', render: (row: any) => (
      <span className={`font-mono text-xs font-bold ${row.extraMinutes ? 'text-purple-500' : 'text-slate-400'}`}>
        {row.checkOut && row.extraMinutes ? `${Math.round((row.extraMinutes / 60) * 10) / 10}h` : '--'}
      </span>
    )},
    { key: 'checkoutType', header: 'Checkout', render: (row: any) => (
      <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase ${row.checkoutType === 'NO_WORK' ? 'bg-amber-500/10 text-amber-500' : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)]'}`}>
        {row.checkoutType === 'NO_WORK' ? 'No Work' : 'Normal'}
      </span>
    )},
    { key: 'method', header: 'Method', render: (row: any) => (
      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 capitalize">{row.method || 'WEB'}</span>
    )},
    { key: 'photo', header: 'Photo', render: (row: any) => (
      <CheckInPhotoButton log={row} onSelect={setPreviewLog} />
    )},
    { key: 'status', header: 'Status', render: (row: any) => {
      const map: Record<string, string> = {
        present: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
        late: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
        absent: 'bg-red-500/10 text-red-500 border-red-500/20',
        half_day: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
        on_leave: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20',
        paid_holiday: 'bg-purple-500/10 text-purple-500 border-purple-500/20',
      };
      const label = row.offDayWorked
        ? 'Weekly Off Worked'
        : row.permission
          ? 'Present / Permission'
          : row.status === 'late' && row.lateLop
            ? 'Late / Half LOP'
            : row.status === 'paid_holiday'
              ? 'Paid Holiday'
              : (row.status || '').replace('_', ' ');
      const tone = row.offDayWorked
        ? map.present
        : row.permission
          ? map.present
          : row.status === 'late' && row.lateLop
            ? map.late
            : (map[row.status] || '');
      return <span className={`text-[10px] px-2 py-0.5 rounded-md border font-bold uppercase tracking-wider ${tone}`}>{label}{row.holiday && row.status === 'paid_holiday' ? ` · ${row.holiday}` : ''}</span>;
    }},
  ];

  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto animate-fade">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row justify-between items-center gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <Users size={24} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white font-display">Monthly Attendance Report</h1>
            <p className="text-sm text-slate-500">Team attendance summary and overview.</p>
          </div>
        </div>
        <div className="flex gap-3">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}
            className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {Array.from({length: 12}).map((_, i) => (
              <option key={i+1} value={i+1}>{new Date(0, i).toLocaleString('default', { month: 'long' })}</option>
            ))}
          </select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}
            className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {[...Array(5)].map((_, i) => (
              <option key={i} value={getServerYear() - i}>{getServerYear() - i}</option>
            ))}
          </select>
        </div>
      </div>

      {logsLoading ? (
        <div className="flex justify-center p-12"><Spinner size="lg" /></div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-500/10 flex items-center justify-center text-emerald-500 shrink-0">
                <CheckCircle size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">Present</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{summaryStats.present}</h2>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-500/10 flex items-center justify-center text-amber-500 shrink-0">
                <ClockIcon size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">Late</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{summaryStats.late}</h2>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-blue-50 dark:bg-blue-500/10 flex items-center justify-center text-blue-500 shrink-0">
                <AlertCircle size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">Half Day</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{summaryStats.halfDay}</h2>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-indigo-50 dark:bg-indigo-500/10 flex items-center justify-center text-indigo-500 shrink-0">
                <CalendarIcon size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">On Leave</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{summaryStats.onLeave}</h2>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-rose-50 dark:bg-rose-500/10 flex items-center justify-center text-rose-500 shrink-0">
                <XCircle size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">Absent</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{summaryStats.absent}</h2>
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-purple-50 dark:bg-purple-500/10 flex items-center justify-center text-purple-500 shrink-0">
                <ClockIcon size={24} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-500 uppercase tracking-wider">Extra Hours</p>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">{Math.round(summaryStats.totalExtraMins / 60 * 10) / 10}</h2>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Per-Person Summary</h3>
              <div className="flex items-center gap-3">
                {selectedEmpId && (
                  <span className="text-[10px] uppercase font-bold text-indigo-500 bg-indigo-500/10 px-2 py-1 rounded">Click a row to view daily details</span>
                )}
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input type="text" placeholder="Search employee..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 w-64" />
                </div>
                {selectedPerson && (
                  <button onClick={exportSelectedExcel} disabled={!summariesLoaded}
                    title="Export the selected employee's summary and day-by-day detail"
                    className="px-4 py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg hover:bg-emerald-500/20 transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed">
                    <Download size={14} /> Export Selected
                  </button>
                )}
                <button onClick={exportAllExcel} disabled={!summariesLoaded || !personRows.length}
                  title={summariesLoaded ? `Export all ${personRows.length} matching employee(s)` : 'Loading attendance data...'}
                  className="px-4 py-2 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 rounded-lg hover:bg-indigo-500/20 transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed">
                  <Download size={14} /> Export All
                </button>
              </div>
            </div>
            <DataTable columns={columns} data={personRows} loading={logsLoading} keyField="employeeId"
              exportable={false}
              onRowClick={(p: any) => setSelectedEmpId(selectedEmpId === p.employeeId ? null : p.employeeId)}
              rowClassName={(p: any) => selectedEmpId === p.employeeId ? 'cursor-pointer ring-1 ring-indigo-400' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50'} />
          </div>

          {selectedPerson && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm animate-fade">
              <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 font-bold text-sm flex items-center justify-center shrink-0">
                    {selectedPerson.firstName?.[0] || 'E'}{selectedPerson.lastName?.[0] || ''}
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                      {selectedPerson.firstName} {selectedPerson.lastName}
                      <span className="ml-2 text-xs font-mono text-slate-400">{selectedPerson.employeeCode}</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Attendance details for {new Date(0, month - 1).toLocaleString('default', { month: 'long' })} {year}
                      · {selectedPerson.daysWorked} day(s) worked · {fmtHours(selectedPerson.totalMins)} total hours
                    </p>
                  </div>
                </div>
                <button onClick={() => setSelectedEmpId(null)}
                  className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:text-rose-500 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors">
                  Close
                </button>
              </div>
              <DataTable columns={detailColumns} data={mergedPersonLogs} loading={false} keyField="id" showToolbar={false} selectable={false} />
            </div>
          )}
        </>
      )}
      <CheckInPhotoModal log={previewLog} onClose={() => setPreviewLog(null)} />
    </div>
  );
}

function EmployeeSummary() {
  const { user } = useAuthStore();
  const empId = user?.employee?.id;

  const [year, setYear] = useState(getServerYear());
  const [month, setMonth] = useState(getServerMonth());
  const [previewLog, setPreviewLog] = useState<any | null>(null);

  const { data: summary, isLoading } = useQuery({
    queryKey: ['attendance-summary', empId, year, month],
    queryFn: () => attendanceApiExt.getMonthlySummary(empId!, year, month),
    enabled: !!empId,
  });

  const presentDays = summary ? summary.present + summary.late + (summary.halfDay * 0.5) : 0;
  const totalExpected = summary ? summary.totalDays : 0;

  // The employee's own report: one summary row plus every day's punches. Same file shape
  // as the admin's "Export Selected", built from the summary this view already fetched.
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

  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto animate-fade">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row justify-between items-center gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <CalendarIcon size={24} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white font-display">Monthly Attendance Report</h1>
            <p className="text-sm text-slate-500">View your comprehensive attendance analytics.</p>
          </div>
        </div>
        <div className="flex gap-3">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}
            className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {Array.from({length: 12}).map((_, i) => (
              <option key={i+1} value={i+1}>{new Date(0, i).toLocaleString('default', { month: 'long' })}</option>
            ))}
          </select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}
            className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {[...Array(5)].map((_, i) => (
              <option key={i} value={getServerYear() - i}>{getServerYear() - i}</option>
            ))}
          </select>
          <button onClick={exportMyReport} disabled={!summary}
            title="Export your summary and day-by-day detail"
            className="px-4 py-2 rounded-xl bg-indigo-500 text-white text-sm font-bold hover:bg-indigo-600 transition-colors flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
            <Download size={15} /> Export Report
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center p-12"><Spinner size="lg" /></div>
      ) : summary ? (
        <>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <CalendarIcon size={18} className="text-indigo-500" /> This Month's Attendance
              </h3>
              <span className="text-xs font-bold text-slate-500">
                {new Date(0, month - 1).toLocaleString('default', { month: 'long' })} {year}
              </span>
            </div>
            <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
              <div className="relative flex-shrink-0">
                <RingChart value={presentDays} max={totalExpected} color="var(--success)" />
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono text-lg font-bold text-slate-900 dark:text-white">{presentDays}</span>
                  <span className="text-[10px] text-slate-500">/ {totalExpected} days</span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-8 gap-y-3 flex-1 w-full">
                {[
                  { label: 'Total Working Days', value: summary.totalDays, color: 'var(--info)' },
                  { label: 'Present', value: summary.present + summary.late, color: 'var(--success)' },
                  { label: 'Late', value: summary.late, color: 'var(--warning)' },
                  { label: 'Late LOP', value: summary.lateLop ?? 0, color: 'var(--danger)' },
                  { label: 'Half Day', value: summary.halfDay, color: 'var(--info)' },
                  { label: 'On Leave', value: summary.onLeave, color: 'var(--primary)' },
                  { label: 'Absent', value: summary.absent, color: 'var(--danger)' },
                  { label: 'Paid Holidays', value: summary.paidHolidays ?? summary.holidays ?? 0, color: '#8b5cf6' },
                  { label: 'Permission', value: summary.permissions?.length ?? 0, color: 'var(--info)' },
                  { label: 'Extra Hours', value: `${Math.round(((summary.totalExtraMins ?? 0) / 60) * 10) / 10} h`, color: 'var(--warning)' },
                ].map(row => (
                  <div key={row.label} className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: row.color }} />
                    <span className="text-xs flex-1 text-slate-500">{row.label}</span>
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{row.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Daily Attendance Breakdown</h3>
              <span className="text-xs font-semibold text-slate-500">
                {summary.logs?.length ?? 0} record(s) found
              </span>
            </div>
            <DataTable
              columns={[
                { key: 'date', header: 'Date', render: (row: any) => (
                  <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                    {row.date ? new Date(row.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' }) : '--'}
                  </span>
                )},
                { key: 'checkIn', header: 'Check In', render: (row: any) => (
                  <span className="font-mono text-xs text-emerald-500 font-semibold">
                    {row.checkIn ? fmtTime12(row.checkIn) : '--'}
                  </span>
                )},
                { key: 'checkOut', header: 'Check Out', render: (row: any) => (
                  <span className="font-mono text-xs text-rose-500 font-semibold">
                    {row.checkOut ? fmtTime12(row.checkOut) : '--'}
                  </span>
                )},
                { key: 'hours', header: 'Hours', render: (row: any) => (
                  <span className="font-mono text-xs font-bold text-[var(--text-primary)]">{fmtDuration(row.checkIn, row.checkOut)}</span>
                )},
                { key: 'extra', header: 'Extra Hours', render: (row: any) => (
                  <span className={`font-mono text-xs font-bold ${row.extraMinutes ? 'text-purple-500' : 'text-slate-400'}`}>
                    {row.checkOut && row.extraMinutes ? `${Math.round((row.extraMinutes / 60) * 10) / 10}h` : '--'}
                  </span>
                )},
                { key: 'checkoutType', header: 'Checkout', render: (row: any) => (
                  <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase ${row.checkoutType === 'NO_WORK' ? 'bg-amber-500/10 text-amber-500' : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)]'}`}>
                    {row.checkoutType === 'NO_WORK' ? 'No Work' : 'Normal'}
                  </span>
                )},
                { key: 'method', header: 'Method', render: (row: any) => (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 capitalize">{row.method || 'WEB'}</span>
                )},
                { key: 'photo', header: 'Photo', render: (row: any) => (
                  <CheckInPhotoButton log={row} onSelect={setPreviewLog} />
                )},
                { key: 'status', header: 'Status', render: (row: any) => {
                  const map: Record<string, string> = {
                    present: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
                    late: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
                    absent: 'bg-red-500/10 text-red-500 border-red-500/20',
                    half_day: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
                    on_leave: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20',
                    paid_holiday: 'bg-purple-500/10 text-purple-500 border-purple-500/20',
                  };
                  const label = row.offDayWorked
                    ? 'Weekly Off Worked'
                    : row.permission
                      ? 'Present / Permission'
                      : row.status === 'late' && row.lateLop
                        ? 'Late / Half LOP'
                        : row.status === 'paid_holiday'
                          ? 'Paid Holiday'
                          : (row.status || '').replace('_', ' ');
                  const tone = row.offDayWorked
                    ? map.present
                    : row.permission
                      ? map.present
                      : row.status === 'late' && row.lateLop
                        ? map.late
                        : (map[row.status] || '');
                  return <span className={`text-[10px] px-2 py-0.5 rounded-md border font-bold uppercase tracking-wider ${tone}`}>{label}{row.holiday && row.status === 'paid_holiday' ? ` · ${row.holiday}` : ''}</span>;
                }},
              ]}
              data={[...(summary.logs || [])].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime())}
              loading={false}
              keyField="id"
              showToolbar={false}
              selectable={false}
            />
          </div>
        </>
      ) : (
        <div className="text-center p-12 text-slate-500 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          No summary data found for this period.
        </div>
      )}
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
    </div>
  );
}

export default function SummaryPage() {
  return useIsAdmin() ? <AdminSummary /> : <EmployeeSummary />;
}

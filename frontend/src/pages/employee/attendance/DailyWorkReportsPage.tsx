import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Search,
  Send,
  Calendar,
  Users,
  Clock,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  X,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { attendanceApiExt, employeesApi, organizationApi } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { useToast } from '../../../components/ui/ToastProvider';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { Modal } from '../../../components/ui/Modal';
import { Spinner } from '../../../components/ui/Spinner';
import { fmtTime12 } from '../../../utils/formatDate';
import { getServerDate } from '../../../utils/serverTime';
import { PersonalMailCard } from '../../../components/attendance/PersonalMailCard';
import {
  ExpandButton,
  ExpandableCard,
  NumberCounter,
} from '../../../components/ui/MotionPrimitives';

function useIsAdmin() {
  const { user } = useAuthStore();
  const role = user?.role?.name?.toLowerCase() || '';
  return (
    !!user?.isSuperAdmin ||
    !!user?.role?.isSystem ||
    ['admin', 'hr', 'human resource', 'manager'].some((r) => role.includes(r))
  );
}

const fmtDay = (value?: string | null) =>
  value
    ? new Date(value).toLocaleDateString('en-IN', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '--';

const fmtMins = (mins?: number | null) => {
  if (!mins) return '--';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
};

const CHECKOUT_LABEL: Record<string, string> = {
  NORMAL: 'Normal',
  NO_WORK: 'No Work',
};

function CheckoutBadge({ type }: { type?: string | null }) {
  const t = type || 'NORMAL';
  const isNoWork = t === 'NO_WORK';
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full border font-bold uppercase tracking-wider"
      style={{
        background: isNoWork ? 'var(--warning-bg)' : 'var(--success-bg)',
        borderColor: isNoWork ? 'var(--warning-border)' : 'var(--success-border)',
        color: isNoWork ? 'var(--warning-text)' : 'var(--success-text)',
      }}
    >
      {isNoWork ? <AlertCircle size={10} aria-hidden="true" /> : <CheckCircle2 size={10} aria-hidden="true" />}
      {CHECKOUT_LABEL[t] || t}
    </span>
  );
}

function AdminWorkReports() {
  const { user } = useAuthStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showMailModal, setShowMailModal] = useState(false);
  const employeeId = searchParams.get('employeeId') || '';
  const setEmployeeId = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('employeeId', id);
    else next.delete('employeeId');
    setSearchParams(next);
  };

  const [search, setSearch] = useState('');
  const [empMenuSearch, setEmpMenuSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [checkoutType, setCheckoutType] = useState('');
  const [showFilters, setShowFilters] = useState(true);
  const [showEmployeePanel, setShowEmployeePanel] = useState(true);
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const [resendCc, setResendCc] = useState('');

  const openReportModal = (r: any) => {
    setSelectedReport(r);
    const match = typeof r?.emailSentTo === 'string' ? /Cc:\s*(.+)$/i.exec(r.emailSentTo) : null;
    setResendCc(match?.[1]?.trim() || 'chidambaram.ms@gmail.com, mickyrocky@gmail.com');
  };

  const { data: employeesData } = useQuery({
    queryKey: ['employees-work-reports-filter'],
    queryFn: () => employeesApi.list({ pageSize: 200 }),
  });
  const { data: departments = [] } = useQuery({
    queryKey: ['departments-work-reports-filter'],
    queryFn: () => organizationApi.listDepartments(),
  });

  const employees = useMemo(() => {
    const raw = Array.isArray(employeesData?.items) ? employeesData.items : [];
    return raw
      .filter((e: any) => !e.status || e.status.toLowerCase() !== 'ex-employee')
      .slice()
      .sort((a: any, b: any) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
  }, [employeesData]);

  const sidebarEmployees = useMemo(() => {
    const term = empMenuSearch.trim().toLowerCase();
    return employees.filter((e: any) => {
      if (departmentId && e.departmentId !== departmentId && e.department?.id !== departmentId) {
        return false;
      }
      if (!term) return true;
      const fullName = `${e.firstName} ${e.lastName}`.toLowerCase();
      return (
        fullName.includes(term) ||
        (e.employeeCode || '').toLowerCase().includes(term) ||
        (e.department?.name || '').toLowerCase().includes(term)
      );
    });
  }, [employees, departmentId, empMenuSearch]);

  const selectedEmployee = useMemo(
    () => employees.find((e: any) => e.id === employeeId) || null,
    [employees, employeeId],
  );

  const { data: reports, isLoading } = useQuery({
    queryKey: ['daily-work-reports-admin', search, from, to, employeeId, departmentId, checkoutType],
    queryFn: () =>
      attendanceApiExt.listDailyReports({
        search: search || undefined,
        from: from || undefined,
        to: to || undefined,
        employeeId: employeeId || undefined,
        departmentId: departmentId || undefined,
        checkoutType: checkoutType || undefined,
      }),
  });

  const reportList = useMemo(() => (Array.isArray(reports) ? reports : []), [reports]);

  const stats = useMemo(() => {
    let normal = 0;
    let noWork = 0;
    let extraMins = 0;
    const empSet = new Set<string>();
    for (const r of reportList) {
      if (r.employeeId) empSet.add(r.employeeId);
      if (r.attendanceLog?.checkoutType === 'NO_WORK') noWork++;
      else normal++;
      extraMins += Number(r.attendanceLog?.extraMinutes || 0);
    }
    return {
      total: reportList.length,
      uniqueEmps: empSet.size,
      normal,
      noWork,
      extraHours: Math.round((extraMins / 60) * 10) / 10,
    };
  }, [reportList]);

  const hasFilters = Boolean(search || from || to || employeeId || departmentId || checkoutType);

  const resetAllFilters = () => {
    setSearch('');
    setFrom('');
    setTo('');
    setDepartmentId('');
    setCheckoutType('');
    setEmployeeId('');
  };

  const columns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (r: any) => `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(),
      render: (r: any) => (
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-xl border font-bold text-xs flex items-center justify-center shrink-0"
            style={{
              background: 'rgba(16,185,129,0.1)',
              borderColor: 'rgba(16,185,129,0.28)',
              color: '#059669',
            }}
          >
            {r.employee?.firstName?.[0] || 'E'}
            {r.employee?.lastName?.[0] || ''}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {r.employee?.firstName} {r.employee?.lastName}
            </div>
            <div className="text-[11px] uppercase font-bold tracking-wider font-mono" style={{ color: 'var(--text-secondary)' }}>
              {r.employee?.employeeCode}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'department',
      header: 'Department',
      sortable: true,
      sortValue: (r: any) => r.employee?.department?.name || '',
      render: (r: any) => (
        <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {r.employee?.department?.name || '--'}
        </span>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (r: any) => new Date(r.date || 0).getTime(),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
          {fmtDay(r.date)}
        </span>
      ),
    },
    {
      key: 'report',
      header: 'Daily Work Report',
      render: (r: any) => (
        <button
          type="button"
          onClick={() => openReportModal(r)}
          className="text-left text-xs max-w-[380px] whitespace-pre-wrap line-clamp-3 cursor-pointer hover:underline"
          style={{ color: 'var(--text-primary)' }}
          title="Click to read full report"
        >
          {r.content}
        </button>
      ),
    },
    {
      key: 'worked',
      header: 'Worked',
      sortable: true,
      sortValue: (r: any) => Number(r.attendanceLog?.workedMinutes || 0),
      render: (r: any) => <span className="font-mono text-xs font-bold">{fmtMins(r.attendanceLog?.workedMinutes)}</span>,
    },
    {
      key: 'extra',
      header: 'Extra',
      sortable: true,
      sortValue: (r: any) => Number(r.attendanceLog?.extraMinutes || 0),
      render: (r: any) => (
        <span
          className="font-mono text-xs font-bold"
          style={{ color: r.attendanceLog?.extraMinutes ? '#7C3AED' : 'var(--text-secondary)' }}
        >
          {r.attendanceLog?.extraMinutes ? `${Math.round(r.attendanceLog.extraMinutes / 6) / 10}h` : '--'}
        </span>
      ),
    },
    {
      key: 'checkoutType',
      header: 'Checkout',
      sortable: true,
      sortValue: (r: any) => r.attendanceLog?.checkoutType || 'NORMAL',
      render: (r: any) => <CheckoutBadge type={r.attendanceLog?.checkoutType} />,
    },
    {
      key: 'out',
      header: 'Check Out',
      sortable: true,
      sortValue: (r: any) => (r.attendanceLog?.checkOut ? new Date(r.attendanceLog.checkOut).getTime() : 0),
      render: (r: any) => (
        <span className="font-mono text-xs font-semibold" style={{ color: 'var(--danger-text)' }}>
          {r.attendanceLog?.checkOut ? fmtTime12(r.attendanceLog.checkOut) : '--'}
        </span>
      ),
    },
    {
      key: 'emailStatus',
      header: 'Email Status',
      render: (r: any) => (
        <div className="flex items-center gap-1.5">
          <EmailStatusPill report={r} />
          <ResendEmailButton reportId={r.id} queryKey={['daily-work-reports-admin']} />
        </div>
      ),
    },
  ];

  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Header & KPI Strip */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(16,185,129,0.12)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: '#059669',
              }}
            >
              <FileText size={24} aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                Daily Work Reports
              </h1>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Review daily task logs, checkout summaries, and no-work checkout flags submitted by employees.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {user?.employee?.id && (
              <button
                type="button"
                onClick={() => setShowMailModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer"
                style={{
                  background: 'rgba(13,148,136,0.1)',
                  borderColor: 'rgba(13,148,136,0.3)',
                  color: '#0D9488',
                }}
              >
                <Mail size={13} />
                My Personal Mail
              </button>
            )}
            <ExpandButton
              expanded={showEmployeePanel}
              onClick={() => setShowEmployeePanel((s) => !s)}
              labelCollapsed="Show Employee List"
              labelExpanded="Hide Employee List"
              tone="violet"
            />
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
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer"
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

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setCheckoutType('')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: checkoutType === '' ? 'rgba(16,185,129,0.10)' : 'var(--surface-alt)',
              borderColor: checkoutType === '' ? 'rgba(16,185,129,0.35)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Total Reports
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--text-primary)' }}>
              <NumberCounter value={stats.total} />
            </div>
          </button>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(14,165,233,0.08)', borderColor: 'rgba(14,165,233,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Employees
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#0284C7' }}>
              <NumberCounter value={stats.uniqueEmps} />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCheckoutType(checkoutType === 'NORMAL' ? '' : 'NORMAL')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: checkoutType === 'NORMAL' ? 'rgba(16,185,129,0.14)' : 'var(--surface-alt)',
              borderColor: checkoutType === 'NORMAL' ? 'rgba(16,185,129,0.4)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Normal Checkouts
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#059669' }}>
              <NumberCounter value={stats.normal} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setCheckoutType(checkoutType === 'NO_WORK' ? '' : 'NO_WORK')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: checkoutType === 'NO_WORK' ? 'rgba(245,158,11,0.16)' : 'var(--surface-alt)',
              borderColor: checkoutType === 'NO_WORK' ? 'rgba(245,158,11,0.4)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              No-Work Flags
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#D97706' }}>
              <NumberCounter value={stats.noWork} />
            </div>
          </button>

          <div className="rounded-xl border px-3.5 py-2.5 col-span-2 sm:col-span-1" style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Extra Hours Logged
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
              <NumberCounter value={stats.extraHours} decimals={1} suffix="h" />
            </div>
          </div>
        </div>

        {/* Expandable Filter Toolbar */}
        <div className="expandable-grid" data-expanded={showFilters ? 'true' : 'false'}>
          <div className="expandable-inner">
            <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
              <div className="relative flex-1 min-w-[220px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                <input
                  type="text"
                  placeholder="Search employee or report text…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border rounded-xl text-xs focus:outline-none"
                  style={inputStyle}
                />
              </div>

              <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <Calendar size={14} aria-hidden="true" />
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border rounded-xl px-2.5 py-2 text-xs" style={inputStyle} />
                <span>–</span>
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border rounded-xl px-2.5 py-2 text-xs" style={inputStyle} />
              </div>

              <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="border rounded-xl px-3 py-2 text-xs" style={inputStyle}>
                <option value="">All Employees</option>
                {employees.map((e: any) => (
                  <option key={e.id} value={e.id}>
                    {e.firstName} {e.lastName} ({e.employeeCode})
                  </option>
                ))}
              </select>

              <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="border rounded-xl px-3 py-2 text-xs" style={inputStyle}>
                <option value="">All Departments</option>
                {(Array.isArray(departments) ? departments : []).map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select value={checkoutType} onChange={(e) => setCheckoutType(e.target.value)} className="border rounded-xl px-3 py-2 text-xs" style={inputStyle}>
                <option value="">All Checkouts</option>
                <option value="NORMAL">Normal</option>
                <option value="NO_WORK">No Work</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split Layout */}
      <div className={`grid grid-cols-1 gap-6 items-start ${showEmployeePanel ? 'lg:grid-cols-[270px_minmax(0,1fr)]' : ''}`}>
        {showEmployeePanel && (
          <aside
            className="rounded-2xl border p-4 shadow-sm space-y-3 lg:sticky lg:top-4"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                <Users size={14} style={{ color: '#059669' }} aria-hidden="true" />
                <span>
                  Employees (<NumberCounter value={sidebarEmployees.length} duration={300} />)
                </span>
              </div>
              {employeeId && (
                <button
                  type="button"
                  onClick={() => setEmployeeId('')}
                  className="text-[11px] font-bold hover:underline cursor-pointer"
                  style={{ color: '#059669' }}
                >
                  Show All
                </button>
              )}
            </div>

            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
              <input
                type="text"
                placeholder="Filter employees…"
                value={empMenuSearch}
                onChange={(e) => setEmpMenuSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border rounded-xl text-xs focus:outline-none"
                style={inputStyle}
              />
            </div>

            <div className="space-y-1 max-h-[540px] overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => setEmployeeId('')}
                className="w-full text-left px-3 py-2 rounded-xl text-xs font-bold transition-colors flex items-center justify-between cursor-pointer border"
                style={{
                  background: !employeeId ? '#059669' : 'transparent',
                  borderColor: !employeeId ? '#059669' : 'transparent',
                  color: !employeeId ? '#FFFFFF' : 'var(--text-primary)',
                }}
              >
                <span>All Employees</span>
                <span className="text-[10px] font-mono opacity-80">{employees.length}</span>
              </button>

              {sidebarEmployees.map((emp: any) => {
                const active = employeeId === emp.id;
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => setEmployeeId(emp.id)}
                    className="w-full text-left px-2.5 py-2 rounded-xl transition-colors flex items-center gap-2.5 cursor-pointer border"
                    style={{
                      background: active ? 'rgba(16,185,129,0.14)' : 'transparent',
                      borderColor: active ? 'rgba(16,185,129,0.35)' : 'transparent',
                      color: active ? '#059669' : 'var(--text-primary)',
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 border"
                      style={{
                        background: active ? '#059669' : 'var(--surface-alt)',
                        borderColor: active ? '#059669' : 'var(--border)',
                        color: active ? '#FFFFFF' : 'var(--text-secondary)',
                      }}
                    >
                      {emp.firstName?.[0] || 'E'}
                      {emp.lastName?.[0] || ''}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate" style={{ color: active ? '#059669' : 'var(--text-primary)' }}>
                        {emp.firstName} {emp.lastName}
                      </div>
                      <div className="text-[10px] truncate font-mono opacity-75" style={{ color: 'var(--text-secondary)' }}>
                        {emp.employeeCode}
                        {emp.department?.name ? ` · ${emp.department.name}` : ''}
                      </div>
                    </div>
                  </button>
                );
              })}

              {sidebarEmployees.length === 0 && (
                <div className="py-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  No matching employees
                </div>
              )}
            </div>
          </aside>
        )}

        <div
          className="rounded-2xl border p-5 sm:p-6 shadow-sm min-h-[320px] space-y-4"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          {selectedEmployee && (
            <div
              className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs"
              style={{
                background: 'rgba(16,185,129,0.1)',
                borderColor: 'rgba(16,185,129,0.28)',
              }}
            >
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Showing reports for{' '}
                <span className="font-bold" style={{ color: '#059669' }}>
                  {selectedEmployee.firstName} {selectedEmployee.lastName} ({selectedEmployee.employeeCode})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEmployeeId('')}
                className="text-xs font-bold hover:underline shrink-0 cursor-pointer"
                style={{ color: '#059669' }}
              >
                Clear filter
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 flex justify-center">
              <Spinner />
            </div>
          ) : (
            <DataTable
              columns={columns}
              data={reportList}
              loading={false}
              keyField="id"
              emptyTitle="No daily work reports"
              emptyMessage="No reports match your selected employee or date range."
            />
          )}
        </div>
      </div>

      {/* Report Reader Modal */}
      <Modal open={!!selectedReport} onClose={() => setSelectedReport(null)} title="Employee Daily Work Report">
        {selectedReport && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                  {selectedReport.employee?.firstName} {selectedReport.employee?.lastName} ({selectedReport.employee?.employeeCode})
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  {selectedReport.employee?.department?.name || '--'} · {fmtDay(selectedReport.date)}
                </div>
              </div>
              <CheckoutBadge type={selectedReport.attendanceLog?.checkoutType} />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl border" style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}>
                <div className="text-[10px] uppercase font-bold opacity-70" style={{ color: 'var(--text-secondary)' }}>Worked</div>
                <div className="text-sm font-mono font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {fmtMins(selectedReport.attendanceLog?.workedMinutes)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border" style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.22)' }}>
                <div className="text-[10px] uppercase font-bold opacity-70" style={{ color: 'var(--text-secondary)' }}>Extra</div>
                <div className="text-sm font-mono font-bold mt-0.5" style={{ color: '#7C3AED' }}>
                  {selectedReport.attendanceLog?.extraMinutes ? `${Math.round(selectedReport.attendanceLog.extraMinutes / 6) / 10}h` : '--'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border" style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}>
                <div className="text-[10px] uppercase font-bold opacity-70" style={{ color: 'var(--text-secondary)' }}>Check Out</div>
                <div className="text-sm font-mono font-bold mt-0.5" style={{ color: 'var(--danger-text)' }}>
                  {selectedReport.attendanceLog?.checkOut ? fmtTime12(selectedReport.attendanceLog.checkOut) : '--'}
                </div>
              </div>
            </div>

            <p
              className="whitespace-pre-wrap p-4 rounded-xl border text-sm leading-relaxed"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            >
              {selectedReport.content}
            </p>

            {selectedReport.emailStatus && (
              <div
                className="p-3 rounded-xl border space-y-2"
                style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                    <Mail size={13} /> Email Delivery
                  </span>
                  <div className="flex items-center gap-2">
                    <EmailStatusPill report={selectedReport} />
                    <ResendEmailButton
                      reportId={selectedReport.id}
                      cc={resendCc}
                      queryKey={['daily-work-reports-admin']}
                    />
                  </div>
                </div>
                {selectedReport.emailSentFrom && (
                  <div style={{ color: 'var(--text-secondary)' }}>From: {selectedReport.emailSentFrom}</div>
                )}
                {selectedReport.emailSentTo && (
                  <div style={{ color: 'var(--text-secondary)' }}>{selectedReport.emailSentTo}</div>
                )}
                {selectedReport.emailError && (
                  <div className="text-rose-500 font-medium">Error: {selectedReport.emailError}</div>
                )}
                <div className="pt-1">
                  <label className="block text-[10px] font-bold uppercase opacity-70 mb-1" style={{ color: 'var(--text-secondary)' }}>
                    Edit CC for Resend (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={resendCc}
                    onChange={(e) => setResendCc(e.target.value)}
                    placeholder="chidambaram.ms@gmail.com, mickyrocky@gmail.com"
                    className="w-full px-2.5 py-1.5 rounded-lg border text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
            )}

            {selectedReport.attendanceLog?.noWorkReason && (
              <div
                className="p-3 rounded-xl border font-semibold"
                style={{
                  background: 'var(--warning-bg)',
                  borderColor: 'var(--warning-border)',
                  color: 'var(--warning-text)',
                }}
              >
                No Work Reason: {selectedReport.attendanceLog.noWorkReason}
              </div>
            )}
          </div>
        )}
      </Modal>
      <Modal open={showMailModal} onClose={() => setShowMailModal(false)} title="My Personal Mail Connection" size="lg">
        <PersonalMailCard onChanged={() => setShowMailModal(false)} />
      </Modal>
    </div>
  );
}

function EmployeeWorkReports() {
  const { user } = useAuthStore();
  const { success: toastSuccess, error: toastError } = useToast();
  const queryClient = useQueryClient();
  const myEmpId = user?.employee?.id || '';
  const [content, setContent] = useState('');

  const { data: reports, isLoading } = useQuery({
    queryKey: ['my-daily-work-reports', myEmpId],
    queryFn: () => attendanceApiExt.myDailyReports({}),
    enabled: !!myEmpId,
  });

  const reportList = useMemo(() => (Array.isArray(reports) ? reports : []), [reports]);

  const stats = useMemo(() => {
    let extraMins = 0;
    let workedMins = 0;
    for (const r of reportList) {
      extraMins += Number(r.attendanceLog?.extraMinutes || 0);
      workedMins += Number(r.attendanceLog?.workedMinutes || 0);
    }
    return {
      total: reportList.length,
      workedHours: Math.round((workedMins / 60) * 10) / 10,
      extraHours: Math.round((extraMins / 60) * 10) / 10,
    };
  }, [reportList]);

  const submitMutation = useMutation({
    mutationFn: () =>
      attendanceApiExt.submitDailyReport({
        employeeId: myEmpId,
        content,
        date: getServerDate(),
      }),
    onSuccess: () => {
      toastSuccess('Work report saved');
      setContent('');
      queryClient.invalidateQueries({ queryKey: ['my-daily-work-reports', myEmpId] });
    },
    onError: (err: any) => toastError(err.message || 'Failed to save work report'),
  });

  const columns: Column<any>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (r: any) => new Date(r.date || 0).getTime(),
      render: (r: any) => <span className="font-mono text-xs font-bold">{fmtDay(r.date)}</span>,
    },
    {
      key: 'report',
      header: 'Work Report',
      render: (r: any) => (
        <p className="text-xs max-w-[480px] whitespace-pre-wrap" style={{ color: 'var(--text-primary)' }}>
          {r.content}
        </p>
      ),
    },
    {
      key: 'worked',
      header: 'Worked',
      sortable: true,
      sortValue: (r: any) => Number(r.attendanceLog?.workedMinutes || 0),
      render: (r: any) => <span className="font-mono text-xs font-bold">{fmtMins(r.attendanceLog?.workedMinutes)}</span>,
    },
    {
      key: 'extra',
      header: 'Extra',
      sortable: true,
      sortValue: (r: any) => Number(r.attendanceLog?.extraMinutes || 0),
      render: (r: any) => (
        <span className="font-mono text-xs font-bold" style={{ color: r.attendanceLog?.extraMinutes ? '#7C3AED' : 'var(--text-secondary)' }}>
          {r.attendanceLog?.extraMinutes ? `${Math.round(r.attendanceLog.extraMinutes / 6) / 10}h` : '--'}
        </span>
      ),
    },
    { key: 'checkoutType', header: 'Checkout', render: (r: any) => <CheckoutBadge type={r.attendanceLog?.checkoutType} /> },
    {
      key: 'status',
      header: 'Status',
      render: (r: any) => (
        <span
          className="text-[10px] px-2.5 py-0.5 rounded-full border font-bold uppercase tracking-wider"
          style={{
            background: r.status === 'amended' ? 'var(--warning-bg)' : 'var(--success-bg)',
            borderColor: r.status === 'amended' ? 'var(--warning-border)' : 'var(--success-border)',
            color: r.status === 'amended' ? 'var(--warning-text)' : 'var(--success-text)',
          }}
        >
          {r.status === 'amended' ? 'Amended' : 'Submitted'}
        </span>
      ),
    },
    {
      key: 'emailStatus',
      header: 'Mail Delivery',
      render: (r: any) => (
        <div className="flex items-center gap-1.5">
          <EmailStatusPill report={r} />
          <ResendEmailButton reportId={r.id} queryKey={['my-daily-work-reports', myEmpId]} />
        </div>
      ),
    },
  ];

  return (
    <div className="page-container max-w-6xl space-y-6">
      {/* Header + Stats */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-4">
          <div
            className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
            style={{
              background: 'rgba(16,185,129,0.12)',
              borderColor: 'rgba(16,185,129,0.28)',
              color: '#059669',
            }}
          >
            <FileText size={24} aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
              My Daily Work Reports
            </h1>
            <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Submit today&apos;s summary or review reports recorded at checkout.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Reports Submitted
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#059669' }}>
              <NumberCounter value={stats.total} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(14,165,233,0.08)', borderColor: 'rgba(14,165,233,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Total Hours Logged
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#0284C7' }}>
              <NumberCounter value={stats.workedHours} decimals={1} suffix="h" />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Extra Working Hours
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
              <NumberCounter value={stats.extraHours} decimals={1} suffix="h" />
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Submit Card */}
      <ExpandableCard
        title="Submit / Amend Today's Report"
        subtitle="Record tasks completed, outcomes, or blockers for today"
        icon={Sparkles}
        tone="emerald"
        defaultExpanded
      >
        <div className="space-y-3">
          <textarea
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Describe the work you completed today…"
            className="w-full text-sm px-3.5 py-2.5 rounded-xl border focus:outline-none resize-none"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => submitMutation.mutate()}
              disabled={content.trim().length < 3 || submitMutation.isPending}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
              style={{ background: '#059669', color: '#FFFFFF' }}
            >
              <Send size={14} aria-hidden="true" />
              {submitMutation.isPending ? 'Saving…' : 'Save Report'}
            </button>
          </div>
        </div>
      </ExpandableCard>

      {/* Personal Mail Auto-Send Connection */}
      <PersonalMailCard />

      {/* Submitted History */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm min-h-[240px] space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <Clock size={16} style={{ color: '#0284C7' }} aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
            Report History
          </h2>
        </div>

        {isLoading ? (
          <div className="py-12 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={reportList}
            loading={false}
            keyField="id"
            showToolbar={false}
            selectable={false}
            emptyTitle="No reports submitted"
            emptyMessage="Your submitted work reports will appear here."
          />
        )}
      </div>
    </div>
  );
}

function EmailStatusPill({ report }: { report: any }) {
  const status = report?.emailStatus;
  if (!status) {
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-full border font-semibold opacity-70" style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
        Not Sent
      </span>
    );
  }
  const tone =
    status === 'SENT'
      ? { bg: 'var(--success-bg)', border: 'var(--success-border)', text: 'var(--success-text)', label: 'Sent' }
      : status === 'FAILED'
        ? { bg: 'var(--danger-bg)', border: 'var(--danger-border)', text: 'var(--danger-text)', label: 'Failed' }
        : { bg: 'var(--warning-bg)', border: 'var(--warning-border)', text: 'var(--warning-text)', label: 'Skipped' };

  return (
    <span
      title={report.emailError || report.emailSentTo || status}
      className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border font-bold uppercase tracking-wider"
      style={{ background: tone.bg, borderColor: tone.border, color: tone.text }}
    >
      <Mail size={10} />
      {tone.label}
    </span>
  );
}

function ResendEmailButton({
  reportId,
  cc,
  queryKey,
}: {
  reportId: string;
  cc?: string;
  queryKey: any[];
}) {
  const { success: toastSuccess, error: toastError } = useToast();
  const qc = useQueryClient();
  const resend = useMutation({
    mutationFn: () => attendanceApiExt.resendDailyReportEmail(reportId, cc),
    onSuccess: () => {
      toastSuccess('Daily work report emailed successfully.');
      qc.invalidateQueries({ queryKey });
    },
    onError: (e: any) => {
      toastError(e?.message || 'Could not email daily work report');
      qc.invalidateQueries({ queryKey });
    },
  });
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        resend.mutate();
      }}
      disabled={resend.isPending}
      title="Send / Resend Daily Work Report email"
      className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] hover:border-emerald-500/40 disabled:opacity-50 cursor-pointer"
      style={{ color: 'var(--text-primary)' }}
    >
      <RefreshCw size={10} className={resend.isPending ? 'animate-spin' : ''} />
      {resend.isPending ? 'Sending' : 'Send'}
    </button>
  );
}

export default function DailyWorkReportsPage() {
  return useIsAdmin() ? <AdminWorkReports /> : <EmployeeWorkReports />;
}

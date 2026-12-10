import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Search, Send, Calendar, Users } from 'lucide-react';
import { attendanceApiExt, employeesApi, organizationApi } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { useToast } from '../../../components/ui/ToastProvider';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { Modal } from '../../../components/ui/Modal';
import { Spinner } from '../../../components/ui/Spinner';
import { fmtTime12 } from '../../../utils/formatDate';
import { getServerDate } from '../../../utils/serverTime';

function useIsAdmin() {
  const { user } = useAuthStore();
  const role = user?.role?.name?.toLowerCase() || '';
  return !!user?.isSuperAdmin || !!user?.role?.isSystem || ['admin', 'hr', 'human resource', 'manager'].some((r) => role.includes(r));
}

const fmtDay = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '--';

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
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-md border font-bold uppercase tracking-wider ${
      t === 'NO_WORK'
        ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
        : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
    }`}>
      {CHECKOUT_LABEL[t] || t}
    </span>
  );
}

function AdminWorkReports() {
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [selectedReport, setSelectedReport] = useState<any | null>(null);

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
    const active = raw.filter((e: any) => !e.status || e.status === 'ACTIVE');
    const base = active.length ? active : raw;
    return base.slice().sort((a: any, b: any) =>
      `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
    );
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
    [employees, employeeId]
  );

  const { data: reports, isLoading } = useQuery({
    queryKey: ['daily-work-reports-admin', search, from, to, employeeId, departmentId, checkoutType],
    queryFn: () => attendanceApiExt.listDailyReports({
      search: search || undefined,
      from: from || undefined,
      to: to || undefined,
      employeeId: employeeId || undefined,
      departmentId: departmentId || undefined,
      checkoutType: checkoutType || undefined,
    }),
  });

  const columns: Column<any>[] = [
    {
      key: 'employee', header: 'Employee', render: (r: any) => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 font-bold text-xs flex items-center justify-center shrink-0">
            {r.employee?.firstName?.[0] || 'E'}{r.employee?.lastName?.[0] || ''}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--text-primary)] truncate">{r.employee?.firstName} {r.employee?.lastName}</div>
            <div className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider font-mono">{r.employee?.employeeCode}</div>
          </div>
        </div>
      ),
    },
    { key: 'department', header: 'Department', render: (r: any) => <span className="text-xs font-semibold text-[var(--text-muted)]">{r.employee?.department?.name || '--'}</span> },
    { key: 'date', header: 'Date', render: (r: any) => <span className="font-mono text-xs font-bold">{fmtDay(r.date)}</span> },
    {
      key: 'report', header: 'Daily Work Report', render: (r: any) => (
        <button
          type="button"
          onClick={() => setSelectedReport(r)}
          className="text-left text-xs text-[var(--text-primary)] hover:text-indigo-500 max-w-[420px] whitespace-pre-wrap line-clamp-3"
          title="Click to read full report"
        >
          {r.content}
        </button>
      ),
    },
    { key: 'hours', header: 'Worked', render: (r: any) => <span className="font-mono text-xs font-bold">{fmtMins(r.attendanceLog?.workedMinutes)}</span> },
    { key: 'extra', header: 'Extra', render: (r: any) => <span className={`font-mono text-xs font-bold ${r.attendanceLog?.extraMinutes ? 'text-purple-500' : 'text-slate-400'}`}>{r.attendanceLog?.extraMinutes ? `${Math.round(r.attendanceLog.extraMinutes / 6) / 10}h` : '--'}</span> },
    { key: 'checkoutType', header: 'Checkout', render: (r: any) => <CheckoutBadge type={r.attendanceLog?.checkoutType} /> },
    {
      key: 'out', header: 'Check Out', render: (r: any) => (
        <span className="font-mono text-xs text-rose-500">{r.attendanceLog?.checkOut ? fmtTime12(r.attendanceLog.checkOut) : '--'}</span>
      ),
    },
  ];

  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto">
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-5">
          <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500">
            <FileText size={28} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">Daily Work Reports</h1>
            <p className="text-sm text-[var(--text-muted)] mt-1 font-medium">Reports submitted by employees at checkout.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Search employee or content…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-xs text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/50 w-64"
            />
          </div>
          <div className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
            <Calendar size={14} />
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg px-2 py-1.5 text-xs text-[var(--text-primary)]" />
            <span>–</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg px-2 py-1.5 text-xs text-[var(--text-primary)]" />
          </div>
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)]">
            <option value="">All Employees</option>
            {employees.map((e: any) => (
              <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>
            ))}
          </select>
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)]">
            <option value="">All Departments</option>
            {(Array.isArray(departments) ? departments : []).map((d: any) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <select value={checkoutType} onChange={(e) => setCheckoutType(e.target.value)} className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)]">
            <option value="">All Checkouts</option>
            <option value="NORMAL">Normal</option>
            <option value="NO_WORK">No Work</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-6 items-start">
        <aside className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-4 shadow-sm space-y-3 lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              <Users size={14} className="text-indigo-500" />
              <span>Employees ({sidebarEmployees.length})</span>
            </div>
            {employeeId && (
              <button
                type="button"
                onClick={() => setEmployeeId('')}
                className="text-[11px] font-semibold text-indigo-500 hover:text-indigo-400"
              >
                Show All
              </button>
            )}
          </div>

          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Filter employees…"
              value={empMenuSearch}
              onChange={(e) => setEmpMenuSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/50"
            />
          </div>

          <div className="space-y-1 max-h-[540px] overflow-y-auto pr-1">
            <button
              type="button"
              onClick={() => setEmployeeId('')}
              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center justify-between ${
                !employeeId
                  ? 'bg-indigo-600/15 text-indigo-500 border border-indigo-500/30'
                  : 'text-[var(--text-primary)] hover:bg-[var(--surface-alt)] border border-transparent'
              }`}
            >
              <span>All Employees</span>
              <span className="text-[10px] font-mono opacity-75">{employees.length}</span>
            </button>

            {sidebarEmployees.map((emp: any) => {
              const active = employeeId === emp.id;
              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => setEmployeeId(emp.id)}
                  className={`w-full text-left px-2.5 py-2 rounded-xl transition-colors flex items-center gap-2.5 ${
                    active
                      ? 'bg-indigo-600/15 text-indigo-500 border border-indigo-500/30'
                      : 'text-[var(--text-primary)] hover:bg-[var(--surface-alt)] border border-transparent'
                  }`}
                >
                  <div className={`w-7 h-7 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 border ${
                    active
                      ? 'bg-indigo-500/20 text-indigo-500 border-indigo-500/30'
                      : 'bg-[var(--surface-alt)] text-[var(--text-muted)] border-[var(--border)]'
                  }`}>
                    {emp.firstName?.[0] || 'E'}{emp.lastName?.[0] || ''}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{emp.firstName} {emp.lastName}</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate font-mono">
                      {emp.employeeCode}{emp.department?.name ? ` · ${emp.department.name}` : ''}
                    </div>
                  </div>
                </button>
              );
            })}

            {sidebarEmployees.length === 0 && (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">No matching employees</div>
            )}
          </div>
        </aside>

        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-sm min-h-[300px] space-y-4">
          {selectedEmployee && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs">
              <div className="font-semibold text-[var(--text-primary)]">
                Showing reports for{' '}
                <span className="text-indigo-500 font-bold">
                  {selectedEmployee.firstName} {selectedEmployee.lastName} ({selectedEmployee.employeeCode})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEmployeeId('')}
                className="text-xs font-semibold text-indigo-500 hover:underline shrink-0"
              >
                Clear filter
              </button>
            </div>
          )}
          {isLoading ? (
            <div className="py-12 flex justify-center"><Spinner /></div>
          ) : (
            <DataTable columns={columns} data={Array.isArray(reports) ? reports : []} loading={false} keyField="id" />
          )}
        </div>
      </div>

      <Modal open={!!selectedReport} onClose={() => setSelectedReport(null)} title="Employee Daily Work Report">
        {selectedReport && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-bold text-sm text-[var(--text-primary)]">
                  {selectedReport.employee?.firstName} {selectedReport.employee?.lastName} ({selectedReport.employee?.employeeCode})
                </div>
                <div className="text-[var(--text-muted)]">
                  {selectedReport.employee?.department?.name || '--'} · {fmtDay(selectedReport.date)}
                </div>
              </div>
              <CheckoutBadge type={selectedReport.attendanceLog?.checkoutType} />
            </div>
            <div className="flex gap-4 text-[11px] text-[var(--text-muted)]">
              <span>Worked: <strong className="text-[var(--text-primary)]">{fmtMins(selectedReport.attendanceLog?.workedMinutes)}</strong></span>
              <span>Extra: <strong className="text-purple-500">{selectedReport.attendanceLog?.extraMinutes ? `${Math.round(selectedReport.attendanceLog.extraMinutes / 6) / 10}h` : '--'}</strong></span>
              <span>Out: <strong className="text-[var(--text-primary)]">{selectedReport.attendanceLog?.checkOut ? fmtTime12(selectedReport.attendanceLog.checkOut) : '--'}</strong></span>
            </div>
            <p className="whitespace-pre-wrap bg-[var(--surface-alt)] p-3 rounded-lg border border-[var(--border)] text-[var(--text-primary)]">
              {selectedReport.content}
            </p>
            {selectedReport.attendanceLog?.noWorkReason && (
              <div className="bg-amber-500/10 text-amber-600 dark:text-amber-400 p-2.5 rounded-lg">
                No Work Reason: {selectedReport.attendanceLog.noWorkReason}
              </div>
            )}
          </div>
        )}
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

  const submitMutation = useMutation({
    mutationFn: () => attendanceApiExt.submitDailyReport({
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
    { key: 'date', header: 'Date', render: (r: any) => <span className="font-mono text-xs font-bold">{fmtDay(r.date)}</span> },
    {
      key: 'report', header: 'Work Report', render: (r: any) => (
        <p className="text-xs text-[var(--text-primary)] max-w-[480px] whitespace-pre-wrap">{r.content}</p>
      ),
    },
    { key: 'hours', header: 'Worked', render: (r: any) => <span className="font-mono text-xs font-bold">{fmtMins(r.attendanceLog?.workedMinutes)}</span> },
    { key: 'extra', header: 'Extra', render: (r: any) => <span className={`font-mono text-xs font-bold ${r.attendanceLog?.extraMinutes ? 'text-purple-500' : 'text-slate-400'}`}>{r.attendanceLog?.extraMinutes ? `${Math.round(r.attendanceLog.extraMinutes / 6) / 10}h` : '--'}</span> },
    { key: 'checkoutType', header: 'Checkout', render: (r: any) => <CheckoutBadge type={r.attendanceLog?.checkoutType} /> },
    {
      key: 'status', header: 'Status', render: (r: any) => (
        <span className={`text-[10px] px-2 py-0.5 rounded-md border font-bold uppercase tracking-wider ${
          r.status === 'amended' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
        }`}>{r.status === 'amended' ? 'Amended' : 'Submitted'}</span>
      ),
    },
  ];

  return (
    <div className="p-6 space-y-6 max-w-[1200px] mx-auto">
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-sm flex items-center gap-5">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500">
          <FileText size={28} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">My Daily Work Reports</h1>
          <p className="text-sm text-[var(--text-muted)] mt-1 font-medium">A record of the work reports you submitted at checkout.</p>
        </div>
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-[var(--text-primary)]">Submit / amend today's report</h3>
        <textarea
          rows={4}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Describe the work you completed today…"
          className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 rounded-lg border border-[var(--border)] focus:outline-none resize-none"
        />
        <button
          onClick={() => submitMutation.mutate()}
          disabled={content.trim().length < 3 || submitMutation.isPending}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-bold transition-colors disabled:opacity-50"
        >
          <Send size={15} /> {submitMutation.isPending ? 'Saving…' : 'Save Report'}
        </button>
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-sm min-h-[240px]">
        {isLoading ? (
          <div className="py-12 flex justify-center"><Spinner /></div>
        ) : (
          <DataTable columns={columns} data={Array.isArray(reports) ? reports : []} loading={false} keyField="id" showToolbar={false} selectable={false} />
        )}
      </div>
    </div>
  );
}

export default function DailyWorkReportsPage() {
  return useIsAdmin() ? <AdminWorkReports /> : <EmployeeWorkReports />;
}

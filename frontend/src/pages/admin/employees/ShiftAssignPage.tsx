import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock3, Loader2, Check, CalendarDays, Search, Users, Building2, ArrowRight } from 'lucide-react';
import { employeesApi, shiftsApi } from '../../../api/client';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { getServerNow } from '../../../utils/serverTime';
import { useToast } from '../../../components/ui/ToastProvider';
import { fmtDate, fmt24To12 } from '../../../utils/formatDate';
import { ExpandableCard, NumberCounter } from '../../../components/ui/MotionPrimitives';

const formatTime12 = fmt24To12;

function currentAssignment(row: any) {
  const list = row?.shiftAssignment ?? [];
  return list.find((sa: any) => !sa.effectiveTo || new Date(sa.effectiveTo) > getServerNow()) || list[0];
}

export default function ShiftAssignPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [assignStatus, setAssignStatus] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [empId, setEmpId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [assignCardOpen, setAssignCardOpen] = useState(true);
  const queryClient = useQueryClient();
  const { success, error } = useToast();

  const { data: employees, isLoading } = useQuery({
    queryKey: ['employees-list'],
    queryFn: () => employeesApi.list({ pageSize: 200 }),
  });

  const { data: shifts } = useQuery({ queryKey: ['admin-shifts'], queryFn: shiftsApi.list });

  const assign = useMutation({
    mutationFn: () => shiftsApi.assign({ shiftId, employeeId: empId, effectiveFrom }),
    onSuccess: () => {
      success('Shift assigned');
      setEmpId('');
      setShiftId('');
      setEffectiveFrom(new Date().toISOString().slice(0, 10));
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      queryClient.invalidateQueries({ queryKey: ['admin-shift-assignments'] });
    },
    onError: (e: any) => error(e.message || 'Failed to assign shift'),
  });

  const allEmployees = useMemo(() => {
    const raw = Array.isArray(employees) ? employees : (employees as any)?.items ?? [];
    return raw.filter((e: any) => !e.status || e.status.toLowerCase() !== 'ex-employee');
  }, [employees]);

  const departmentOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of allEmployees) {
      if (e.department?.name) set.add(e.department.name);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allEmployees]);

  const stats = useMemo(() => {
    let assigned = 0;
    let unassigned = 0;
    for (const e of allEmployees) {
      if (currentAssignment(e)?.shift) assigned++;
      else unassigned++;
    }
    return {
      total: allEmployees.length,
      assigned,
      unassigned,
      shiftsCount: (shifts ?? []).length,
    };
  }, [allEmployees, shifts]);

  const empList = useMemo(() => {
    return allEmployees.filter((e: any) => {
      if (deptFilter && e.department?.name !== deptFilter) return false;
      const hasShift = Boolean(currentAssignment(e)?.shift);
      if (assignStatus === 'assigned' && !hasShift) return false;
      if (assignStatus === 'unassigned' && hasShift) return false;
      if (!searchTerm.trim()) return true;
      const q = searchTerm.toLowerCase();
      return (
        `${e.firstName} ${e.lastName}`.toLowerCase().includes(q) ||
        `${e.employeeCode || e.employeeId || ''}`.toLowerCase().includes(q) ||
        `${e.department?.name || ''}`.toLowerCase().includes(q)
      );
    });
  }, [allEmployees, deptFilter, assignStatus, searchTerm]);

  const canAssign = empId && shiftId && effectiveFrom;

  const columns: Column<any>[] = [
    {
      key: 'name',
      header: 'Employee',
      sortable: true,
      sortValue: (row: any) => `${row.firstName || ''} ${row.lastName || ''}`.trim(),
      render: (row: any) => (
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-xl border flex items-center justify-center text-xs font-bold shrink-0"
            style={{
              background: 'rgba(16,185,129,0.1)',
              borderColor: 'rgba(16,185,129,0.25)',
              color: '#059669',
            }}
          >
            {row.firstName?.[0] || 'E'}
            {row.lastName?.[0] || ''}
          </div>
          <div>
            <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
              {row.firstName} {row.lastName}
            </div>
            <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              {row.employeeCode || row.employeeId || 'N/A'}
              {row.company?.displayName ? ` · ${row.company.displayName}` : ''}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Department & Role',
      sortable: true,
      sortValue: (row: any) => row.department?.name || '',
      render: (row: any) => (
        <div>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            {row.department?.name || '—'}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {row.designation?.title || '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'currentShift',
      header: 'Current Shift',
      sortable: true,
      sortValue: (row: any) => currentAssignment(row)?.shift?.name || 'zzz',
      render: (row: any) => {
        const ca = currentAssignment(row);
        return ca?.shift ? (
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border text-xs" style={{ background: 'rgba(14,165,233,0.1)', borderColor: 'rgba(14,165,233,0.28)' }}>
            <span className="font-bold" style={{ color: '#0284C7' }}>{ca.shift.name}</span>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {formatTime12(ca.shift.startTime)} – {formatTime12(ca.shift.endTime)}
            </span>
          </div>
        ) : (
          <span
            className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border"
            style={{
              background: 'var(--warning-bg)',
              borderColor: 'var(--warning-border)',
              color: 'var(--warning-text)',
            }}
          >
            Not assigned
          </span>
        );
      },
    },
    {
      key: 'effectiveFrom',
      header: 'Effective From',
      sortable: true,
      sortValue: (row: any) => {
        const ca = currentAssignment(row);
        return ca?.effectiveFrom ? new Date(ca.effectiveFrom).getTime() : 0;
      },
      render: (row: any) => {
        const ca = currentAssignment(row);
        return (
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            {ca?.effectiveFrom ? fmtDate(ca.effectiveFrom) : '—'}
          </span>
        );
      },
    },
    {
      key: 'quickAction',
      header: '',
      render: (row: any) => (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEmpId(row.id);
              const ca = currentAssignment(row);
              if (ca?.shiftId) setShiftId(ca.shiftId);
              setAssignCardOpen(true);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer"
            style={{
              background: 'rgba(16,185,129,0.1)',
              borderColor: 'rgba(16,185,129,0.28)',
              color: '#059669',
            }}
          >
            <span>Reassign</span>
            <ArrowRight size={11} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="page-container max-w-7xl space-y-6">
      {/* Header + KPIs */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(16,185,129,0.12)',
                borderColor: 'rgba(16,185,129,0.28)',
                color: '#059669',
              }}
            >
              <Clock3 size={24} aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                Shift Assignment
              </h1>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Assign work shifts, inspect active schedules, and balance team coverage.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => setAssignStatus('all')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: assignStatus === 'all' ? 'rgba(16,185,129,0.10)' : 'var(--surface-alt)',
              borderColor: assignStatus === 'all' ? 'rgba(16,185,129,0.35)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Active Staff
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: 'var(--text-primary)' }}>
              <NumberCounter value={stats.total} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setAssignStatus('assigned')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: assignStatus === 'assigned' ? 'rgba(14,165,233,0.12)' : 'var(--surface-alt)',
              borderColor: assignStatus === 'assigned' ? 'rgba(14,165,233,0.35)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Assigned
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#0284C7' }}>
              <NumberCounter value={stats.assigned} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setAssignStatus('unassigned')}
            className="text-left rounded-xl border px-3.5 py-2.5 cursor-pointer"
            style={{
              background: assignStatus === 'unassigned' ? 'rgba(245,158,11,0.12)' : 'var(--surface-alt)',
              borderColor: assignStatus === 'unassigned' ? 'rgba(245,158,11,0.35)' : 'var(--border)',
            }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Unassigned
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#D97706' }}>
              <NumberCounter value={stats.unassigned} />
            </div>
          </button>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.22)' }}
          >
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Configured Shifts
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
              <NumberCounter value={stats.shiftsCount} />
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Quick Assign Card */}
      <ExpandableCard
        title="Assign Shift to Employee"
        subtitle="Choose an employee, shift schedule, and effective start date"
        icon={Users}
        tone="emerald"
        expanded={assignCardOpen}
        onToggle={setAssignCardOpen}
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <label className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
              Employee
            </span>
            <select
              value={empId}
              onChange={(e) => setEmpId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="">Select employee…</option>
              {allEmployees.map((e: any) => (
                <option key={e.id} value={e.id}>
                  {e.firstName} {e.lastName} ({e.employeeCode || e.employeeId || '—'})
                  {e.company?.displayName ? ` — ${e.company.displayName}` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
              Shift
            </span>
            <select
              value={shiftId}
              onChange={(e) => setShiftId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="">Select shift…</option>
              {(shifts ?? []).map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({formatTime12(s.startTime)} – {formatTime12(s.endTime)})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
              Effective From
            </span>
            <input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => assign.mutate()}
            disabled={!canAssign || assign.isPending}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer shadow-sm disabled:opacity-50"
            style={{ background: '#059669', color: '#FFFFFF' }}
          >
            {assign.isPending ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
            {assign.isPending ? 'Assigning…' : 'Assign Shift'}
          </button>
        </div>
      </ExpandableCard>

      {/* Assignments Table Card */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-2.5">
            <CalendarDays size={18} style={{ color: '#0284C7' }} aria-hidden="true" />
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Employee Shift Roster
            </h2>
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold border"
              style={{
                background: 'rgba(14,165,233,0.1)',
                borderColor: 'rgba(14,165,233,0.25)',
                color: '#0284C7',
              }}
            >
              <NumberCounter value={empList.length} />
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
              <input
                type="text"
                placeholder="Search name, code, dept…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 pr-3 py-2 rounded-xl border text-xs w-56 focus:outline-none"
                style={{
                  background: 'var(--surface-alt)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <div className="inline-flex items-center gap-1.5">
              <Building2 size={14} className="opacity-60" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border text-xs focus:outline-none"
                style={{
                  background: 'var(--surface-alt)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="">All Departments</option>
                {departmentOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <DataTable
          columns={columns}
          data={empList}
          loading={isLoading}
          keyField="id"
          searchable={false}
          selectable={false}
          emptyTitle="No matching employees"
          emptyMessage="Try clearing your search or department filter."
        />
      </div>
    </div>
  );
}

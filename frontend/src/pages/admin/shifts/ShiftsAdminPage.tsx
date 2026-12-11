import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, Plus, Loader2, Check, Users, X, Trash2, Zap, CalendarCheck2 } from 'lucide-react';
import { shiftsApi } from '../../../api/client';
import { DataTable, Column } from '../../../components/ui/DataTable';
import { StatusBadge } from '../../../components/ui/AdminSection';
import { useToast } from '../../../components/ui/ToastProvider';
import { useEmployeeList } from '../payroll/sections/shared';
import { fmtDate, fmt24To12 } from '../../../utils/formatDate';
import ShiftTypesSection from './sections/ShiftTypesSection';
import {
  DirectionalSlideContainer,
  ExpandableCard,
  NumberCounter,
} from '../../../components/ui/MotionPrimitives';

type TabKey = 'types' | 'shifts';

const formatTime12 = fmt24To12;

const TABS: { key: TabKey; label: string; icon: any; color: string }[] = [
  { key: 'types', label: 'Shift Types', icon: Zap, color: '#7C3AED' },
  { key: 'shifts', label: 'Shifts & Assignments', icon: Clock, color: '#059669' },
];

export default function ShiftsAdminPage() {
  const [tab, setTab] = useState<TabKey>('shifts');
  const { data: shifts, isLoading } = useQuery({ queryKey: ['admin-shifts'], queryFn: shiftsApi.list });
  const { data: shiftTypes } = useQuery({
    queryKey: ['admin-shift-types'],
    queryFn: () => import('../../../api/client').then((m) => m.shiftTypesApi.list()),
  });
  const { data: assignments, isLoading: loadingAssignments } = useQuery({
    queryKey: ['admin-shift-assignments'],
    queryFn: shiftsApi.listAssignments,
  });
  const { data: requests } = useQuery({
    queryKey: ['admin-shift-requests'],
    queryFn: shiftsApi.listChangeRequests,
  });
  const employees = useEmployeeList();
  const [name, setName] = useState('');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('18:00');
  const [selectedShiftTypeId, setSelectedShiftTypeId] = useState('');
  const [assignShift, setAssignShift] = useState<Record<string, string>>({});
  const [assignEmp, setAssignEmp] = useState('');
  const [effFrom, setEffFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const queryClient = useQueryClient();
  const { success, error } = useToast();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-shifts'] });
    queryClient.invalidateQueries({ queryKey: ['admin-shift-assignments'] });
    queryClient.invalidateQueries({ queryKey: ['admin-shift-requests'] });
    queryClient.invalidateQueries({ queryKey: ['admin-shift-types'] });
    queryClient.invalidateQueries({ queryKey: ['shifts-list'] });
    queryClient.invalidateQueries({ queryKey: ['employees-list'] });
  };

  const selectedType = (shiftTypes ?? []).find((t: any) => t.id === selectedShiftTypeId);

  const handleTypeSelect = (typeId: string) => {
    setSelectedShiftTypeId(typeId);
    const t = (shiftTypes ?? []).find((ty: any) => ty.id === typeId);
    if (t) {
      setStart(t.defaultStartTime);
      setEnd(t.defaultEndTime);
    }
  };

  const create = useMutation({
    mutationFn: () =>
      shiftsApi.create({
        name,
        startTime: start,
        endTime: end,
        type: selectedType?.isFlexible ? 'flexible' : 'fixed',
        ...(selectedShiftTypeId && { shiftTypeId: selectedShiftTypeId }),
      }),
    onSuccess: () => {
      success('Shift created');
      setName('');
      setSelectedShiftTypeId('');
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to create shift'),
  });

  const assign = useMutation({
    mutationFn: () =>
      shiftsApi.assign({
        shiftId: assignShift[assignEmp] || Object.values(assignShift)[0] || '',
        employeeId: assignEmp,
        effectiveFrom: effFrom,
      }),
    onSuccess: () => {
      success('Shift assigned');
      setAssignEmp('');
      setAssignShift({});
      setEffFrom(new Date().toISOString().slice(0, 10));
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to assign shift'),
  });

  const decideApprove = useMutation({
    mutationFn: (id: string) => shiftsApi.approveChangeRequest(id),
    onSuccess: () => {
      success('Request approved');
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to approve request'),
  });

  const decideReject = useMutation({
    mutationFn: (id: string) => shiftsApi.rejectChangeRequest(id),
    onSuccess: () => {
      success('Request rejected');
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to reject request'),
  });

  const removeShift = useMutation({
    mutationFn: (id: string) => shiftsApi.remove(id),
    onSuccess: () => {
      success('Shift deleted');
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to delete shift'),
  });

  const removeAssignment = useMutation({
    mutationFn: (id: string) => shiftsApi.removeAssignment(id),
    onSuccess: () => {
      success('Assignment removed');
      invalidate();
    },
    onError: (e: any) => error(e.message || 'Failed to remove assignment'),
  });

  const pendingRequests = useMemo(
    () => (requests ?? []).filter((r: any) => r.status === 'pending').length,
    [requests],
  );

  const shiftColumns: Column<any>[] = [
    {
      key: 'name',
      header: 'Shift',
      sortable: true,
      sortValue: (r: any) => r.name || '',
      render: (r: any) => (
        <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
          {r.name}
        </span>
      ),
    },
    {
      key: 'startTime',
      header: 'Start',
      sortable: true,
      render: (r: any) => <span className="font-mono text-xs">{formatTime12(r.startTime)}</span>,
    },
    {
      key: 'endTime',
      header: 'End',
      sortable: true,
      render: (r: any) => <span className="font-mono text-xs">{formatTime12(r.endTime)}</span>,
    },
    {
      key: 'type',
      header: 'Type',
      sortable: true,
      sortValue: (r: any) => r.shiftType?.name || r.type || '',
      render: (r: any) =>
        r.shiftType ? (
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border"
            style={{
              background: 'rgba(139,92,246,0.1)',
              borderColor: 'rgba(139,92,246,0.25)',
              color: '#7C3AED',
            }}
          >
            {r.shiftType.name}
          </span>
        ) : (
          <span className="text-xs capitalize" style={{ color: 'var(--text-secondary)' }}>
            {r.type}
          </span>
        ),
    },
    {
      key: 'actions',
      header: '',
      render: (r: any) => (
        <div className="flex gap-1.5 justify-end">
          <button
            type="button"
            onClick={() => {
              if (confirm(`Delete shift "${r.name}"? This removes its assignments and change requests.`)) {
                removeShift.mutate(r.id);
              }
            }}
            disabled={removeShift.isPending}
            title="Delete shift"
            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const assignmentColumns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (r: any) => `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(),
      render: (r: any) => (
        <div>
          <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
            {r.employee?.firstName} {r.employee?.lastName || ''}{' '}
            <span className="font-mono text-xs uppercase opacity-75" style={{ color: 'var(--text-secondary)' }}>
              ({r.employee?.employeeCode || '—'})
            </span>
          </span>
          {r.employee?.company?.displayName && (
            <span className="block text-[11px] font-semibold" style={{ color: '#0284C7' }}>
              {r.employee.company.displayName}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Department',
      sortable: true,
      sortValue: (r: any) => r.employee?.department?.name || '',
      render: (r: any) => <span className="text-xs">{r.employee?.department?.name || '—'}</span>,
    },
    {
      key: 'shift',
      header: 'Shift',
      sortable: true,
      sortValue: (r: any) => r.shift?.name || '',
      render: (r: any) => (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-xl border text-xs" style={{ background: 'rgba(16,185,129,0.1)', borderColor: 'rgba(16,185,129,0.25)' }}>
          <span className="font-bold" style={{ color: '#059669' }}>
            {r.shift?.name || '—'}
          </span>
          {r.shift?.startTime && (
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {formatTime12(r.shift.startTime)} – {formatTime12(r.shift.endTime)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'effectiveFrom',
      header: 'Effective From',
      sortable: true,
      sortValue: (r: any) => new Date(r.effectiveFrom || 0).getTime(),
      render: (r: any) => <span className="text-xs font-mono">{fmtDate(r.effectiveFrom)}</span>,
    },
    {
      key: 'actions',
      header: '',
      render: (r: any) => (
        <div className="flex gap-1.5 justify-end">
          <button
            type="button"
            onClick={() => {
              if (confirm(`Remove this assignment for ${r.employee?.firstName || ''} ${r.employee?.lastName || ''}?`)) {
                removeAssignment.mutate(r.id);
              }
            }}
            disabled={removeAssignment.isPending}
            title="Remove assignment"
            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const requestColumns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (r: any) => `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(),
      render: (r: any) => (
        <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
          {r.employee?.firstName} {r.employee?.lastName || ''}
        </span>
      ),
    },
    {
      key: 'shift',
      header: 'Requested Shift',
      render: (r: any) => <span className="text-xs">{r.requestedShift?.name || r.requestedShiftId || '—'}</span>,
    },
    {
      key: 'from',
      header: 'Effective From',
      sortable: true,
      sortValue: (r: any) => new Date(r.effectiveFrom || 0).getTime(),
      render: (r: any) => <span className="text-xs font-mono">{fmtDate(r.effectiveFrom)}</span>,
    },
    { key: 'status', header: 'Status', render: (r: any) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      render: (r: any) => (
        <div className="flex gap-1.5 justify-end">
          <button
            type="button"
            onClick={() => decideApprove.mutate(r.id)}
            disabled={r.status !== 'pending'}
            className="p-1.5 rounded-lg text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-30 cursor-pointer"
            title="Approve request"
          >
            <Check size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => decideReject.mutate(r.id)}
            disabled={r.status !== 'pending'}
            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
            title="Reject request"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const activeTabIndex = Math.max(0, TABS.findIndex((t) => t.key === tab));
  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-7xl space-y-6">
      {/* Header + KPI Strip */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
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
              <CalendarCheck2 size={24} aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                Shifts &amp; Roster Assignment
              </h1>
              <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Define shift types, configure shift schedules, assign employees, and review shift change requests.
              </p>
            </div>
          </div>

          {/* Tab Switcher */}
          <div
            role="tablist"
            aria-label="Shift administration tabs"
            className="flex gap-1.5 p-1 rounded-xl border self-start md:self-auto"
            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
          >
            {TABS.map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.key)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all"
                  style={{
                    background: active ? t.color : 'transparent',
                    color: active ? '#FFFFFF' : 'var(--text-secondary)',
                  }}
                >
                  <t.icon size={14} aria-hidden="true" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Active Assignments
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#059669' }}>
              <NumberCounter value={(assignments ?? []).length} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(14,165,233,0.08)', borderColor: 'rgba(14,165,233,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Shifts Defined
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#0284C7' }}>
              <NumberCounter value={(shifts ?? []).length} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Shift Types
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#7C3AED' }}>
              <NumberCounter value={(shiftTypes ?? []).length} />
            </div>
          </div>

          <div className="rounded-xl border px-3.5 py-2.5" style={{ background: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.24)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Pending Requests
            </div>
            <div className="text-lg font-extrabold mt-0.5" style={{ color: '#D97706' }}>
              <NumberCounter value={pendingRequests} />
            </div>
          </div>
        </div>
      </div>

      <DirectionalSlideContainer slideKey={tab} orderIndex={activeTabIndex}>
        {tab === 'types' ? (
          <ShiftTypesSection />
        ) : (
          <div className="space-y-6">
            {/* Assign Shift + Current Assignments */}
            <ExpandableCard
              title="Assign Shift & Active Roster"
              subtitle="Select an employee, shift, and effective date to assign"
              icon={Users}
              tone="emerald"
              badge={<NumberCounter value={(assignments ?? []).length} suffix=" assigned" />}
              defaultExpanded
            >
              <div className="space-y-6">
                <div
                  className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end p-4 rounded-xl border"
                  style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                >
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Employee
                    </span>
                    <select
                      value={assignEmp}
                      onChange={(e) => setAssignEmp(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    >
                      <option value="">Select employee…</option>
                      {employees.map((e: any) => (
                        <option key={e.id} value={e.id}>
                          {e.firstName} {e.lastName} ({e.employeeCode || '—'})
                          {e.company?.displayName ? ` — ${e.company.displayName}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Shift
                    </span>
                    <select
                      value={assignShift[assignEmp] || ''}
                      onChange={(e) => setAssignShift({ ...assignShift, [assignEmp]: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    >
                      <option value="">Select shift…</option>
                      {(shifts ?? []).map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({formatTime12(s.startTime)} – {formatTime12(s.endTime)})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Effective From
                    </span>
                    <input
                      type="date"
                      value={effFrom}
                      onChange={(e) => setEffFrom(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => assign.mutate()}
                    disabled={!assignEmp || !assignShift[assignEmp] || assign.isPending}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                    style={{ background: '#059669', color: '#FFFFFF' }}
                  >
                    {assign.isPending ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                    Assign Shift
                  </button>
                </div>

                <DataTable
                  columns={assignmentColumns}
                  data={assignments ?? []}
                  loading={loadingAssignments}
                  keyField="id"
                  selectable={false}
                  emptyTitle="No assignments"
                  emptyMessage="Assign a shift to an employee to see it here."
                />
              </div>
            </ExpandableCard>

            {/* Define Shifts */}
            <ExpandableCard
              title="Define Shift Templates"
              subtitle="Create shift schedules from shift types or custom timings"
              icon={Clock}
              tone="sky"
              badge={<NumberCounter value={(shifts ?? []).length} suffix=" shifts" />}
              defaultExpanded
            >
              <div className="space-y-5">
                <div
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end p-4 rounded-xl border"
                  style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                >
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Shift Type
                    </span>
                    <select
                      value={selectedShiftTypeId}
                      onChange={(e) => handleTypeSelect(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    >
                      <option value="">Manual</option>
                      {(shiftTypes ?? [])
                        .filter((t: any) => t.isActive)
                        .map((t: any) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Shift Name
                    </span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Shift 1"
                      className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      Start Time
                    </span>
                    <input
                      type="time"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-sm font-mono focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80" style={{ color: 'var(--text-secondary)' }}>
                      End Time
                    </span>
                    <input
                      type="time"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border text-sm font-mono focus:outline-none"
                      style={{ ...inputStyle, background: 'var(--surface)' }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => create.mutate()}
                    disabled={!name.trim() || create.isPending}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                    style={{ background: '#0284C7', color: '#FFFFFF' }}
                  >
                    {create.isPending ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                    Create Shift
                  </button>
                </div>

                <DataTable
                  columns={shiftColumns}
                  data={shifts ?? []}
                  loading={isLoading}
                  keyField="id"
                  showToolbar={false}
                  selectable={false}
                  emptyTitle="No shifts"
                  emptyMessage="Define a shift to get started."
                />
              </div>
            </ExpandableCard>

            {/* Shift Change Requests */}
            <ExpandableCard
              title="Shift Change Requests"
              subtitle="Approve or reject employee shift change applications"
              icon={CalendarCheck2}
              tone="amber"
              badge={<NumberCounter value={pendingRequests} suffix=" pending" />}
              defaultExpanded={pendingRequests > 0}
            >
              <DataTable
                columns={requestColumns}
                data={requests ?? []}
                loading={isLoading}
                keyField="id"
                showToolbar={false}
                selectable={false}
                emptyTitle="No change requests"
                emptyMessage="No shift change requests pending."
              />
            </ExpandableCard>
          </div>
        )}
      </DirectionalSlideContainer>
    </div>
  );
}

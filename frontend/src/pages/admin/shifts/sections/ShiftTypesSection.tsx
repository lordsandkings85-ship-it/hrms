import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Loader2, Check, Pencil, Trash2, X, Zap, Clock } from 'lucide-react';
import { shiftTypesApi } from '../../../../api/client';
import { DataTable, Column } from '../../../../components/ui/DataTable';
import { useToast } from '../../../../components/ui/ToastProvider';
import { fmt24To12 } from '../../../../utils/formatDate';
import { ExpandableCard, NumberCounter } from '../../../../components/ui/MotionPrimitives';

const formatTime12 = fmt24To12;

export default function ShiftTypesSection() {
  const { data: types, isLoading } = useQuery({ queryKey: ['admin-shift-types'], queryFn: shiftTypesApi.list });
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin-shift-types'] });

  const [name, setName] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('18:00');
  const [isFlexible, setIsFlexible] = useState(false);
  const [graceMinutes, setGraceMinutes] = useState(10);
  const [coreHoursStart, setCoreHoursStart] = useState('10:00');
  const [coreHoursEnd, setCoreHoursEnd] = useState('16:00');
  const [overtimeThresholdMinutes, setOvertimeThresholdMinutes] = useState(480);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<any>({});

  const create = useMutation({
    mutationFn: () =>
      shiftTypesApi.create({
        name,
        defaultStartTime: startTime,
        defaultEndTime: endTime,
        isFlexible,
        graceMinutes,
        overtimeThresholdMinutes,
        ...(isFlexible && { coreHoursStart, coreHoursEnd }),
      }),
    onSuccess: () => {
      toastSuccess('Shift type created');
      setName('');
      setStartTime('09:00');
      setEndTime('18:00');
      setIsFlexible(false);
      setGraceMinutes(10);
      setOvertimeThresholdMinutes(480);
      invalidate();
    },
    onError: (e: any) => toastError(e.message || 'Failed to create'),
  });

  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => shiftTypesApi.update(id, data),
    onSuccess: () => {
      toastSuccess('Shift type updated');
      setEditingId(null);
      invalidate();
    },
    onError: (e: any) => toastError(e.message || 'Failed to update'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => shiftTypesApi.remove(id),
    onSuccess: (r: any) => {
      toastSuccess(r.message || 'Shift type deleted');
      invalidate();
    },
    onError: (e: any) => toastError(e.message || 'Failed to delete'),
  });

  const columns: Column<any>[] = [
    {
      key: 'name',
      header: 'Shift Type',
      sortable: true,
      render: (r) => <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{r.name}</span>,
    },
    {
      key: 'startTime',
      header: 'Default Hours',
      render: (r) => (
        <span className="font-mono text-xs">
          {formatTime12(r.defaultStartTime)} – {formatTime12(r.defaultEndTime)}
        </span>
      ),
    },
    {
      key: 'flexible',
      header: 'Mode',
      sortable: true,
      sortValue: (r) => (r.isFlexible ? 'flexible' : 'fixed'),
      render: (r) =>
        r.isFlexible ? (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 w-fit"
            style={{
              background: 'var(--success-bg)',
              borderColor: 'var(--success-border)',
              color: 'var(--success-text)',
            }}
          >
            <Zap size={10} aria-hidden="true" /> Flexible
          </span>
        ) : (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 w-fit"
            style={{
              background: 'var(--info-bg)',
              borderColor: 'var(--info-border)',
              color: 'var(--info-text)',
            }}
          >
            <Clock size={10} aria-hidden="true" /> Fixed
          </span>
        ),
    },
    {
      key: 'graceMinutes',
      header: 'Grace',
      sortable: true,
      render: (r) => <span className="text-xs font-mono">{r.graceMinutes}m</span>,
    },
    {
      key: 'coreHours',
      header: 'Core Hours',
      render: (r) =>
        r.coreHoursStart && r.coreHoursEnd ? (
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            {formatTime12(r.coreHoursStart)} – {formatTime12(r.coreHoursEnd)}
          </span>
        ) : (
          <span className="text-xs opacity-60">—</span>
        ),
    },
    {
      key: 'overtimeThresholdMinutes',
      header: 'OT Threshold',
      sortable: true,
      render: (r) => <span className="text-xs font-mono">{r.overtimeThresholdMinutes}m</span>,
    },
    {
      key: 'shifts',
      header: 'Shifts',
      sortable: true,
      sortValue: (r) => r._count?.shifts ?? 0,
      render: (r) => <span className="text-xs font-bold font-mono">{r._count?.shifts ?? 0}</span>,
    },
    {
      key: 'actions',
      header: '',
      render: (r) => (
        <div className="flex gap-1.5 justify-end">
          <button
            type="button"
            onClick={() => {
              setEditingId(r.id);
              setEditForm({
                name: r.name,
                defaultStartTime: r.defaultStartTime,
                defaultEndTime: r.defaultEndTime,
                isFlexible: r.isFlexible,
                graceMinutes: r.graceMinutes,
                coreHoursStart: r.coreHoursStart || '',
                coreHoursEnd: r.coreHoursEnd || '',
                overtimeThresholdMinutes: r.overtimeThresholdMinutes,
              });
            }}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer"
            style={{ color: '#0284C7' }}
            title="Edit shift type"
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (confirm(`Delete shift type "${r.name}"?`)) remove.mutate(r.id);
            }}
            disabled={remove.isPending}
            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
            title="Delete shift type"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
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
    <div className="space-y-6">
      <ExpandableCard
        title="Create Shift Type"
        subtitle="Define default shift timing, grace period, and flexible core hours"
        icon={Zap}
        tone="violet"
        defaultExpanded
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <label className="space-y-1.5">
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. General"
                className="w-full px-3 py-2 border rounded-xl text-sm focus:outline-none"
                style={inputStyle}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Start Time</span>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 border rounded-xl text-sm font-mono focus:outline-none"
                style={inputStyle}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>End Time</span>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-3 py-2 border rounded-xl text-sm font-mono focus:outline-none"
                style={inputStyle}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Grace (min)</span>
              <input
                type="number"
                value={graceMinutes}
                onChange={(e) => setGraceMinutes(Number(e.target.value))}
                min={0}
                max={60}
                className="w-full px-3 py-2 border rounded-xl text-sm focus:outline-none"
                style={inputStyle}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-end">
            <label
              className="flex items-center gap-2.5 p-3 border rounded-xl cursor-pointer col-span-2 md:col-span-1"
              style={inputStyle}
            >
              <input
                type="checkbox"
                checked={isFlexible}
                onChange={(e) => setIsFlexible(e.target.checked)}
                className="w-4 h-4 accent-emerald-700"
              />
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Flexible Mode</div>
                <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>Core hours window</div>
              </div>
            </label>

            {isFlexible && (
              <>
                <label className="space-y-1.5">
                  <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Core Start</span>
                  <input
                    type="time"
                    value={coreHoursStart}
                    onChange={(e) => setCoreHoursStart(e.target.value)}
                    className="w-full px-3 py-2 border rounded-xl text-sm font-mono focus:outline-none"
                    style={inputStyle}
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>Core End</span>
                  <input
                    type="time"
                    value={coreHoursEnd}
                    onChange={(e) => setCoreHoursEnd(e.target.value)}
                    className="w-full px-3 py-2 border rounded-xl text-sm font-mono focus:outline-none"
                    style={inputStyle}
                  />
                </label>
              </>
            )}

            <label className="space-y-1.5">
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>OT Threshold (min)</span>
              <input
                type="number"
                value={overtimeThresholdMinutes}
                onChange={(e) => setOvertimeThresholdMinutes(Number(e.target.value))}
                min={0}
                className="w-full px-3 py-2 border rounded-xl text-sm focus:outline-none"
                style={inputStyle}
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => create.mutate()}
              disabled={!name.trim() || create.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
              style={{ background: '#7C3AED', color: '#FFFFFF' }}
            >
              {create.isPending ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
              Create Type
            </button>
          </div>
        </div>
      </ExpandableCard>

      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-4"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
            Shift Type Catalog
          </h3>
          <span
            className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold border"
            style={{ background: 'rgba(139,92,246,0.1)', borderColor: 'rgba(139,92,246,0.25)', color: '#7C3AED' }}
          >
            <NumberCounter value={(types ?? []).length} />
          </span>
        </div>

        {editingId && (
          <div
            className="p-4 border rounded-xl space-y-3"
            style={{ background: 'rgba(14,165,233,0.08)', borderColor: 'rgba(14,165,233,0.3)' }}
          >
            <p className="text-xs font-bold" style={{ color: '#0284C7' }}>Edit Shift Type</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" style={inputStyle} placeholder="Name" />
              <input type="time" value={editForm.defaultStartTime} onChange={(e) => setEditForm({ ...editForm, defaultStartTime: e.target.value })} className="px-3 py-2 border rounded-xl text-sm font-mono" style={inputStyle} />
              <input type="time" value={editForm.defaultEndTime} onChange={(e) => setEditForm({ ...editForm, defaultEndTime: e.target.value })} className="px-3 py-2 border rounded-xl text-sm font-mono" style={inputStyle} />
              <input type="number" value={editForm.graceMinutes} onChange={(e) => setEditForm({ ...editForm, graceMinutes: Number(e.target.value) })} className="px-3 py-2 border rounded-xl text-sm" style={inputStyle} placeholder="Grace (min)" />
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-center">
              <label className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                <input type="checkbox" checked={editForm.isFlexible} onChange={(e) => setEditForm({ ...editForm, isFlexible: e.target.checked })} className="w-4 h-4 accent-emerald-700" />
                Flexible
              </label>
              {editForm.isFlexible && (
                <>
                  <input type="time" value={editForm.coreHoursStart} onChange={(e) => setEditForm({ ...editForm, coreHoursStart: e.target.value })} className="px-3 py-2 border rounded-xl text-sm font-mono" style={inputStyle} />
                  <input type="time" value={editForm.coreHoursEnd} onChange={(e) => setEditForm({ ...editForm, coreHoursEnd: e.target.value })} className="px-3 py-2 border rounded-xl text-sm font-mono" style={inputStyle} />
                </>
              )}
              <input type="number" value={editForm.overtimeThresholdMinutes} onChange={(e) => setEditForm({ ...editForm, overtimeThresholdMinutes: Number(e.target.value) })} className="px-3 py-2 border rounded-xl text-sm" style={inputStyle} placeholder="OT Threshold" />
            </div>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="px-3 py-1.5 border rounded-xl text-xs font-bold cursor-pointer"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                <X size={12} className="inline mr-1" aria-hidden="true" />Cancel
              </button>
              <button
                type="button"
                onClick={() => update.mutate({ id: editingId, data: editForm })}
                disabled={!editForm.name?.trim() || update.isPending}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                style={{ background: '#0284C7', color: '#FFFFFF' }}
              >
                {update.isPending ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Check size={12} aria-hidden="true" />} Save
              </button>
            </div>
          </div>
        )}

        <DataTable
          columns={columns}
          data={types ?? []}
          loading={isLoading}
          keyField="id"
          showToolbar={false}
          selectable={false}
          emptyTitle="No shift types"
          emptyMessage="Create a shift type to get started."
        />
      </div>
    </div>
  );
}

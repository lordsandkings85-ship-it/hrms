import { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { FileText, Award, History, Loader2, Download, Eye, Search, Plus, ArrowUpRight, X } from 'lucide-react';
import { payrollApi, payrollApiExt, employeeServicesApi } from '../../../../api/client';
import { DataTable, Column } from '../../../../components/ui/DataTable';
import { useToast } from '../../../../components/ui/ToastProvider';
import { fmtINR, SectionCard, EmployeeSelect } from './shared';
import { MONTHS } from './shared';
import { generatePayslipPDF } from '../../../../utils/payslipPDF';
import { useAuthStore } from '../../../../store/useAuthStore';
import { fmtDate, sortPayslipsNewestFirst } from '../../../../utils/formatDate';
import { PayslipPreviewModal } from '../../../../components/payroll/PayslipPreviewModal';
import { NumberCounter } from '../../../../components/ui/MotionPrimitives';

async function downloadPayslip(payslip: any) {
  const { user } = useAuthStore.getState();
  const fullPayslip = await payrollApiExt.getPayslipDetail(payslip.id);
  await generatePayslipPDF({
    payslip: fullPayslip,
    employee: fullPayslip.employee,
    company: fullPayslip.employee?.company || user?.company,
  });
}

export function PayslipSection() {
  const [employeeId, setEmployeeId] = useState('');
  const [previewingPayslipId, setPreviewingPayslipId] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['admin-payslips', employeeId],
    queryFn: () => payrollApi.getPayslips(employeeId),
    enabled: !!employeeId,
  });
  const columns: Column<any>[] = [
    { key: 'period', header: 'Month / Year', render: (r: any) => <span className="font-semibold text-[var(--text-primary)]">{r.payrollCycle?.month}/{r.payrollCycle?.year}</span> },
    { key: 'gross', header: 'Gross Pay', render: (r: any) => <span className="font-mono font-semibold">{fmtINR(r.grossPay)}</span> },
    { key: 'net', header: 'Net Pay', render: (r: any) => <span className="font-mono font-bold text-emerald-500">{fmtINR(r.netPay)}</span> },
    { key: 'tds', header: 'TDS', render: (r: any) => <span className="font-mono text-[var(--text-muted)]">{fmtINR(r.breakdown?.tdsMonthly)}</span> },
    {
      key: 'actions', header: 'Actions', render: (r: any) => (
        <div className="flex items-center gap-1.5">
          <button onClick={() => setPreviewingPayslipId(r.id)} className="p-1.5 text-[var(--text-muted)] hover:text-slate-900 dark:hover:text-white hover:bg-slate-500/10 rounded-lg transition-colors" title="View Payslip">
            <Eye size={14} />
          </button>
          <button onClick={() => downloadPayslip(r)} className="p-1.5 text-[var(--text-muted)] hover:text-indigo-500 hover:bg-indigo-500/10 rounded-lg transition-colors" title="Download PDF">
            <Download size={14} />
          </button>
        </div>
      ),
    },
  ];
  return (
    <SectionCard title="Employee Payslips" icon={FileText} right={<div className="w-72"><EmployeeSelect value={employeeId} onChange={setEmployeeId} label="Select employee to view payslips…" /></div>}>
      {employeeId ? (
        <>
          <DataTable columns={columns} data={sortPayslipsNewestFirst(data)} loading={isLoading} keyField="id" emptyTitle="No payslips" emptyMessage="No payslips generated for this employee." />
          <PayslipPreviewModal
            open={!!previewingPayslipId}
            onClose={() => setPreviewingPayslipId(null)}
            payslipId={previewingPayslipId}
            title="Employee Salary Slip"
          />
        </>
      ) : (
        <div className="h-48 flex items-center justify-center text-[var(--text-muted)] text-sm font-medium border border-dashed border-[var(--border)] rounded-xl bg-[var(--surface-alt)]">
          Select an employee to view their payslips
        </div>
      )}
    </SectionCard>
  );
}

export function StructureSection({ initialEmployeeId }: { initialEmployeeId?: string }) {
  const [employeeId, setEmployeeId] = useState(initialEmployeeId ?? '');
  const queryClient = useQueryClient();
  const { success, error } = useToast();
  const { data: structure, isLoading } = useQuery({
    queryKey: ['admin-salary-structure', employeeId],
    queryFn: () => payrollApi.getSalaryStructure(employeeId),
    enabled: !!employeeId,
  });
  const [form, setForm] = useState({ basic: 0, hra: 0, da: 0, conveyance: 0, medical: 0, specialAllowance: 0, effectiveFrom: '', ctc: 0, deductionType: 'none' as 'none' | 'pf' | 'esi' | 'pt', deductionAmount: 0 });
  const updateMutation = useMutation({
    mutationFn: () => {
      const { ctc, deductionType, deductionAmount, ...base } = form;
      const deductions = {
        pfDeduction: structure?.pfDeduction ?? 0,
        esiDeduction: structure?.esiDeduction ?? 0,
        ptDeduction: structure?.ptDeduction ?? 0,
      };
      if (deductionType !== 'none') {
        deductions.pfDeduction = deductionType === 'pf' ? deductionAmount : 0;
        deductions.esiDeduction = deductionType === 'esi' ? deductionAmount : 0;
        deductions.ptDeduction = deductionType === 'pt' ? deductionAmount : 0;
      }
      return payrollApi.setSalaryStructure(employeeId, { ...base, ...deductions });
    },
    onSuccess: () => { success('Salary structure saved'); queryClient.invalidateQueries({ queryKey: ['admin-salary-structure', employeeId] }); },
    onError: (e: any) => error(e.message || 'Failed to save structure'),
  });
  const load = (s: any) => {
    if (!s) return;
    const gross =
      (s.basic ?? 0) + (s.hra ?? 0) + (s.da ?? 0) + (s.conveyance ?? 0) +
      (s.medical ?? 0) + (s.specialAllowance ?? 0);
    const pf = s.pfDeduction || 0;
    const esi = s.esiDeduction || 0;
    const pt = s.ptDeduction || 0;
    setForm({
      basic: s.basic ?? 0, hra: s.hra ?? 0, da: s.da ?? 0, conveyance: s.conveyance ?? 0,
      medical: s.medical ?? 0, specialAllowance: s.specialAllowance ?? 0,
      effectiveFrom: s.effectiveFrom ? String(s.effectiveFrom).slice(0, 10) : '',
      ctc: Math.round(gross * 12),
      deductionType: pf > 0 ? 'pf' : esi > 0 ? 'esi' : pt > 0 ? 'pt' : 'none',
      deductionAmount: pf > 0 ? pf : esi > 0 ? esi : pt,
    });
  };
  useEffect(() => {
    load(structure);
  }, [structure]);
  const fields: { key: keyof typeof form; label: string }[] = [
    { key: 'basic', label: 'Basic Pay' },
    { key: 'hra', label: 'HRA' },
    { key: 'da', label: 'DA' },
    { key: 'conveyance', label: 'Conveyance' },
    { key: 'medical', label: 'Medical' },
    { key: 'specialAllowance', label: 'Special Allowance' },
  ];
  const grossMonthly = fields.reduce((s, f) => s + Number(form[f.key] || 0), 0);

  const computeSplitFromCtc = (annualCtc: number) => {
    if (!annualCtc || annualCtc <= 0) return null;
    const monthlyCTC = annualCtc / 12;
    const basic = Math.round(monthlyCTC * 0.5);
    const hra = Math.round(monthlyCTC * 0.25);
    const da = Math.round(monthlyCTC * 0.05);
    const conveyance = Math.round(monthlyCTC * 0.05);
    const medical = Math.round(monthlyCTC * 0.05);
    const specialAllowance = Math.max(0, Math.round(monthlyCTC - basic - hra - da - conveyance - medical));
    return { basic, hra, da, conveyance, medical, specialAllowance };
  };

  const handleCtcChange = (v: number) => {
    setForm({ ...form, ctc: v });
    const split = computeSplitFromCtc(v);
    if (split) setForm({ ...form, ctc: v, ...split });
  };

  return (
    <SectionCard title="Salary Structure" icon={Award} right={<div className="w-72"><EmployeeSelect value={employeeId} onChange={setEmployeeId} label="Select employee to edit salary…" /></div>}>
      {employeeId ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 py-2 border-b border-[var(--border)] text-sm">
              <div>
                <span className="font-semibold text-[var(--text-muted)]">Annual CTC</span>
                <p className="text-[10px] text-[var(--text-muted)]/70 mt-0.5">Enter CTC to auto-split the structure</p>
              </div>
              <input
                type="number"
                min={0}
                placeholder="e.g. 500000"
                value={form.ctc || ''}
                onChange={(e) => handleCtcChange(Number(e.target.value))}
                className="w-40 px-3 py-1.5 bg-[var(--surface-alt)] border border-indigo-500/40 rounded-lg text-sm font-mono text-right focus:outline-none focus:border-indigo-500"
              />
            </div>
            {fields.map((f) => (
              <div key={f.key} className="flex items-center justify-between gap-3 py-2 border-b border-[var(--border)] text-sm">
                <span className="font-semibold text-[var(--text-muted)]">{f.label}</span>
                <input
                  type="number"
                  value={form[f.key] || ''}
                  onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
                  className="w-32 px-3 py-1.5 bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg text-sm font-mono text-right focus:outline-none focus:border-indigo-500"
                />
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 py-2 text-sm font-black text-[var(--text-primary)]">
              <span>Gross Monthly Total</span>
              <span className="font-mono text-indigo-500">{fmtINR(grossMonthly)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-2 text-sm font-semibold text-[var(--text-muted)]">
              <span>Annual Equivalent</span>
              <span className="font-mono">{fmtINR(grossMonthly * 12)}</span>
            </div>
            {form.deductionType !== 'none' && (
              <div className="flex items-center justify-between gap-3 py-2 text-sm font-semibold text-rose-500">
                <span>Deduction ({form.deductionType.toUpperCase()})</span>
                <span className="font-mono">− {fmtINR(form.deductionAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 py-2 text-sm font-black text-emerald-500 border-t border-[var(--border)]">
              <span>Net Monthly Salary</span>
              <span className="font-mono">{fmtINR(form.deductionType !== 'none' ? grossMonthly - form.deductionAmount : grossMonthly)}</span>
            </div>
          </div>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-[var(--text-primary)]">Deduction</label>
              <select
                value={form.deductionType}
                onChange={(e) => setForm({ ...form, deductionType: e.target.value as any })}
                className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm focus:outline-none focus:border-indigo-500"
              >
                <option value="none">No Deduction</option>
                <option value="pf">Provident Fund (PF)</option>
                <option value="esi">ESI</option>
                <option value="pt">Professional Tax (PT)</option>
              </select>
              {form.deductionType !== 'none' && (
                <input
                  type="number"
                  min={0}
                  placeholder="Deduction amount per month"
                  value={form.deductionAmount || ''}
                  onChange={(e) => setForm({ ...form, deductionAmount: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm font-mono text-right focus:outline-none focus:border-indigo-500"
                />
              )}
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-[var(--text-primary)]">Effective From</label>
              <input type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm focus:outline-none focus:border-indigo-500" />
            </div>
            <button
              onClick={() => updateMutation.mutate()}
              disabled={updateMutation.isPending}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
            >
              {updateMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : null} Save Structure
            </button>
          </div>
        </div>
      ) : (
        <div className="h-48 flex items-center justify-center text-[var(--text-muted)] text-sm font-medium border border-dashed border-[var(--border)] rounded-xl bg-[var(--surface-alt)]">
          Select an employee to edit their salary structure
        </div>
      )}
    </SectionCard>
  );
}

const REVISION_REASON_META: Record<string, { label: string; badge: string }> = {
  annual_appraisal: { label: 'Annual Appraisal', badge: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20' },
  promotion: { label: 'Promotion', badge: 'bg-purple-500/10 text-purple-500 border-purple-500/20' },
  market_correction: { label: 'Market Correction', badge: 'bg-amber-500/10 text-amber-500 border-amber-500/20' },
  performance_bonus: { label: 'Performance Bonus', badge: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' },
  joining: { label: 'Joining Salary', badge: 'bg-sky-500/10 text-sky-500 border-sky-500/20' },
  salary_structure_update: { label: 'Structure Update', badge: 'bg-slate-500/10 text-[var(--text-muted)] border-[var(--border)]' },
};

export function HistorySection() {
  const { success: toastSuccess, error: toastError } = useToast();
  const queryClient = useQueryClient();
  const [employeeId, setEmployeeId] = useState('');
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    employeeId: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    revisedCtc: '',
    previousCtc: '',
    reason: 'annual_appraisal',
    remarks: '',
  });

  const { data: rawRevisions, isLoading } = useQuery({
    queryKey: ['admin-salary-revisions', employeeId || 'all'],
    queryFn: () =>
      employeeId
        ? payrollApi.getSalaryRevisions(employeeId)
        : payrollApi.getAllSalaryRevisions(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      employeeServicesApi.createSalaryRevision({
        employeeId: form.employeeId,
        effectiveFrom: form.effectiveFrom,
        revisedCtc: Number(form.revisedCtc),
        ...(form.previousCtc !== '' ? { previousCtc: Number(form.previousCtc) } : {}),
        reason: form.reason,
        ...(form.remarks.trim() ? { remarks: form.remarks.trim() } : {}),
      }),
    onSuccess: () => {
      toastSuccess('Salary revision recorded');
      queryClient.invalidateQueries({ queryKey: ['admin-salary-revisions'] });
      queryClient.invalidateQueries({ queryKey: ['salary-structure'] });
      setAddOpen(false);
      setForm({
        employeeId: '',
        effectiveFrom: new Date().toISOString().slice(0, 10),
        revisedCtc: '',
        previousCtc: '',
        reason: 'annual_appraisal',
        remarks: '',
      });
    },
    onError: (e: any) => toastError(e?.message || 'Failed to record salary revision'),
  });

  const rows = useMemo(() => {
    const list = Array.isArray(rawRevisions) ? rawRevisions : [];
    const normalized = list.map((r: any) => {
      const revised = Number(r.revisedCtc ?? r.revisedCTC ?? r.newCtc ?? r.newSalary ?? r.ctc ?? r.salary ?? 0);
      const previous = Number(r.previousCtc ?? r.previousCTC ?? 0);
      const diff = Number.isFinite(Number(r.incrementAmount)) ? Number(r.incrementAmount) : revised - previous;
      const pct = Number.isFinite(Number(r.incrementPercent))
        ? Number(r.incrementPercent)
        : previous > 0
          ? Math.round((diff / previous) * 1000) / 10
          : 0;
      return { ...r, _revised: revised, _previous: previous, _diff: diff, _pct: pct };
    });
    const q = search.trim().toLowerCase();
    if (!q) return normalized;
    return normalized.filter((r: any) => {
      const empName = [r.employee?.firstName, r.employee?.lastName].filter(Boolean).join(' ').toLowerCase();
      const empCode = String(r.employee?.employeeCode || '').toLowerCase();
      const reasonLabel = (REVISION_REASON_META[r.reason]?.label || r.reason || '').toLowerCase();
      const remarks = String(r.remarks || '').toLowerCase();
      return empName.includes(q) || empCode.includes(q) || reasonLabel.includes(q) || remarks.includes(q);
    });
  }, [rawRevisions, search]);

  const stats = useMemo(() => {
    const uniqueEmps = new Set(rows.map((r: any) => r.employeeId)).size;
    const positiveDiffs = rows.filter((r: any) => r._previous > 0 && r._diff > 0);
    const avgPct =
      positiveDiffs.length > 0
        ? Math.round((positiveDiffs.reduce((s: number, r: any) => s + r._pct, 0) / positiveDiffs.length) * 10) / 10
        : 0;
    const latestDate = rows[0]?.effectiveFrom || rows[0]?.createdAt;
    return { total: rows.length, uniqueEmps, avgPct, latestDate };
  }, [rows]);

  const columns: Column<any>[] = [
    ...(!employeeId
      ? [
          {
            key: 'employee',
            header: 'Employee',
            sortable: true,
            sortValue: (r: any) =>
              [r.employee?.firstName, r.employee?.lastName].filter(Boolean).join(' ').trim() || r.employeeId || '',
            render: (r: any) => {
              const name = [r.employee?.firstName, r.employee?.lastName].filter(Boolean).join(' ').trim() || r.employeeId;
              const meta = [r.employee?.employeeCode, r.employee?.department?.name].filter(Boolean).join(' · ');
              return (
                <div>
                  <div className="font-semibold text-[var(--text-primary)] text-sm">{name}</div>
                  {meta && <div className="text-[11px] text-[var(--text-muted)]">{meta}</div>}
                </div>
              );
            },
          },
        ]
      : []),
    {
      key: 'date',
      header: 'Effective Date',
      sortable: true,
      sortValue: (r: any) => new Date(r.effectiveFrom || r.createdAt || r.date || 0).getTime(),
      render: (r: any) => (
        <div>
          <div className="font-semibold text-[var(--text-primary)]">{fmtDate(r.effectiveFrom || r.createdAt || r.date)}</div>
          {r.createdAt && <div className="text-[11px] text-[var(--text-muted)]">Logged {fmtDate(r.createdAt)}</div>}
        </div>
      ),
    },
    {
      key: 'previous',
      header: 'Previous Monthly',
      sortable: true,
      sortValue: (r: any) => Number(r._previous ?? 0),
      render: (r: any) => (
        <span className="font-mono text-xs text-[var(--text-muted)]">
          {r._previous > 0 ? fmtINR(r._previous) : '—'}
        </span>
      ),
    },
    {
      key: 'revised',
      header: 'Revised Monthly',
      sortable: true,
      sortValue: (r: any) => Number(r._revised ?? 0),
      render: (r: any) => (
        <span className="font-mono font-bold text-emerald-500">
          {fmtINR(r._revised)}
        </span>
      ),
    },
    {
      key: 'change',
      header: 'Change',
      sortable: true,
      sortValue: (r: any) => Number(r._diff ?? 0),
      render: (r: any) => {
        if (r._previous <= 0) {
          return (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/10 text-sky-500 border border-sky-500/20">
              Initial
            </span>
          );
        }
        if (r._diff === 0) {
          return <span className="text-xs text-[var(--text-muted)]">No change</span>;
        }
        const positive = r._diff > 0;
        return (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
              positive
                ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                : 'bg-rose-500/10 text-rose-500 border-rose-500/20'
            }`}
          >
            {positive ? <ArrowUpRight size={11} /> : null}
            {positive ? '+' : ''}
            {fmtINR(r._diff)} ({positive ? '+' : ''}{r._pct}%)
          </span>
        );
      },
    },
    {
      key: 'reason',
      header: 'Reason & Remarks',
      render: (r: any) => {
        const meta = REVISION_REASON_META[r.reason] || {
          label: String(r.reason || 'Revision').replace(/_/g, ' '),
          badge: 'bg-[var(--surface-alt)] text-[var(--text-muted)] border-[var(--border)]',
        };
        return (
          <div className="space-y-1">
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${meta.badge}`}>
              {meta.label}
            </span>
            {r.remarks && <div className="text-xs text-[var(--text-muted)] max-w-xs truncate" title={r.remarks}>{r.remarks}</div>}
          </div>
        );
      },
    },
  ];

  return (
    <SectionCard
      title="Salary Revision History"
      icon={History}
      right={
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, reason…"
              className="pl-8 pr-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500 w-52"
            />
          </div>
          <div className="w-64">
            <EmployeeSelect value={employeeId} onChange={setEmployeeId} label="All Employees" />
          </div>
          <button
            onClick={() => {
              setForm((prev) => ({ ...prev, employeeId: employeeId || prev.employeeId }));
              setAddOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-opacity hover:opacity-90"
            style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
          >
            <Plus size={14} /> Add Revision
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="p-3.5 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)]">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Revisions Shown</div>
          <div className="text-lg font-black text-[var(--text-primary)] font-mono mt-0.5"><NumberCounter value={stats.total} /></div>
        </div>
        <div className="p-3.5 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)]">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Employees Covered</div>
          <div className="text-lg font-black text-[var(--text-primary)] font-mono mt-0.5"><NumberCounter value={stats.uniqueEmps} /></div>
        </div>
        <div className="p-3.5 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)]">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Avg Increment</div>
          <div className="text-lg font-black text-emerald-500 font-mono mt-0.5">
            {stats.avgPct > 0 ? <NumberCounter value={stats.avgPct} decimals={1} prefix="+" suffix="%" /> : '—'}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)]">
          <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Latest Effective</div>
          <div className="text-lg font-black text-[var(--text-primary)] mt-0.5">{stats.latestDate ? fmtDate(stats.latestDate) : '—'}</div>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={rows}
        loading={isLoading}
        keyField="id"
        emptyTitle="No salary revisions"
        emptyMessage={employeeId ? 'No salary revisions recorded for this employee yet.' : 'No salary revisions recorded yet.'}
      />

      {addOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setAddOpen(false)}>
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 shadow-2xl w-full max-w-md space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h3 className="text-base font-bold text-[var(--text-primary)]">Record Salary Revision</h3>
              <button onClick={() => setAddOpen(false)} className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-[var(--text-primary)]">Employee</label>
                <EmployeeSelect value={form.employeeId} onChange={(v) => setForm({ ...form, employeeId: v })} label="Select employee…" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-primary)]">Effective From</label>
                  <input
                    type="date"
                    value={form.effectiveFrom}
                    onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-primary)]">Reason</label>
                  <select
                    value={form.reason}
                    onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
                  >
                    <option value="annual_appraisal">Annual Appraisal</option>
                    <option value="promotion">Promotion</option>
                    <option value="market_correction">Market Correction</option>
                    <option value="performance_bonus">Performance Bonus</option>
                    <option value="joining">Joining Salary</option>
                    <option value="salary_structure_update">Structure Update</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-primary)]">Previous Monthly (₹)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="Auto from current"
                    value={form.previousCtc}
                    onChange={(e) => setForm({ ...form, previousCtc: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm font-mono text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-primary)]">Revised Monthly (₹)</label>
                  <input
                    type="number"
                    min={1}
                    placeholder="e.g. 30000"
                    value={form.revisedCtc}
                    onChange={(e) => setForm({ ...form, revisedCtc: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm font-mono text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-[var(--text-primary)]">Remarks</label>
                <input
                  type="text"
                  placeholder="Optional note or appraisal cycle"
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setAddOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                disabled={!form.employeeId || !form.effectiveFrom || Number(form.revisedCtc) <= 0 || createMutation.isPending}
                onClick={() => createMutation.mutate()}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
              >
                {createMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : null}
                Save Revision
              </button>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

export const PAYROLL_MONTHS = MONTHS;

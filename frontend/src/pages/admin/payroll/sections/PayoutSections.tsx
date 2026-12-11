import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Wallet, History, PiggyBank, Plus, Loader2, Trash2 } from 'lucide-react';
import { payrollApiExt } from '../../../../api/client';
import { DataTable, Column } from '../../../../components/ui/DataTable';
import { useToast } from '../../../../components/ui/ToastProvider';
import { MONTHS, currentMonthYear, fmtINR, SectionCard, MonthYearControls, EmployeeSelect, useEmployeeList } from './shared';

const TYPE_LABEL: Record<string, string> = {
  arrear: 'Arrear',
  arrears: 'Arrears',
  bonus: 'Bonus',
  incentive: 'Incentive',
  additional: 'Additional',
  other: 'Other',
};

export function PayoutsSection({ type }: { type: 'additional-payout' | 'arrears' | 'bonus' }) {
  const { month: m, year: y } = currentMonthYear();
  const [month, setMonth] = useState(m);
  const [year, setYear] = useState(y);
  const [employeeId, setEmployeeId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const queryClient = useQueryClient();
  const { success, error } = useToast();
  const employees = useEmployeeList();
  const employeeById = useMemo(() => new Map(employees.map((e: any) => [e.id, e])), [employees]);

  const payoutType = type === 'additional-payout' ? 'additional' : type;

  const { data, isLoading } = useQuery({
    queryKey: ['payroll-payouts', month, year],
    queryFn: () => payrollApiExt.getPayouts(month, year),
  });

  const filtered = useMemo(() => {
    const items = Array.isArray(data) ? data : [];
    return items.filter((p: any) => {
      const t = (p.type || 'other').toLowerCase();
      if (payoutType === 'arrears') return t === 'arrears' || t === 'arrear';
      return t === payoutType;
    });
  }, [data, payoutType]);

  const totalPayout = useMemo(
    () => filtered.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0),
    [filtered],
  );

  const addMutation = useMutation({
    mutationFn: () =>
      payrollApiExt.addPayout({
        employeeId,
        month,
        year,
        type: payoutType,
        amount: Number(amount),
        notes: notes || undefined,
      }),
    onSuccess: () => {
      success(`${TYPE_LABEL[payoutType] || 'Payout'} added for ${MONTHS[month - 1]} ${year}`);
      setAmount('');
      setNotes('');
      setEmployeeId('');
      queryClient.invalidateQueries({ queryKey: ['payroll-payouts', month, year] });
    },
    onError: (e: any) => error(e.message || 'Failed to add payout'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => payrollApiExt.deletePayout(id),
    onSuccess: () => {
      success('Payout removed');
      queryClient.invalidateQueries({ queryKey: ['payroll-payouts', month, year] });
    },
    onError: (e: any) => error(e.message || 'Failed to delete payout'),
  });

  const title = type === 'additional-payout' ? 'Additional Salary Payout' : type === 'arrears' ? 'Arrears' : 'Bonus';
  const Icon = type === 'additional-payout' ? Wallet : type === 'arrears' ? History : PiggyBank;

  const columns: Column<any>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (r: any) => {
        const emp = r.employee || employeeById.get(r.employeeId);
        const fullName = emp ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() : (r.employeeName || r.name || 'Employee');
        return (
          <div>
            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{fullName}</div>
            {emp?.employeeCode && (
              <div className="text-[11px] font-mono opacity-75" style={{ color: 'var(--text-secondary)' }}>
                {emp.employeeCode}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'type',
      header: 'Type',
      render: (r: any) => (
        <span
          className="text-[10px] px-2.5 py-0.5 rounded-full border font-bold uppercase tracking-wider"
          style={{
            background: 'var(--info-bg, rgba(37,99,235,0.1))',
            color: 'var(--info-text, #2563EB)',
            borderColor: 'var(--info-border, rgba(37,99,235,0.22))',
          }}
        >
          {TYPE_LABEL[r.type] || r.type}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (r: any) => (
        <span className="font-mono font-bold" style={{ color: 'var(--success-text, #059669)' }}>
          {fmtINR(r.amount)}
        </span>
      ),
    },
    {
      key: 'notes',
      header: 'Notes',
      render: (r: any) => (
        <span className="text-xs opacity-80" style={{ color: 'var(--text-secondary)' }}>
          {r.notes || '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (r: any) => (
        <button
          type="button"
          onClick={() => deleteMutation.mutate(r.id)}
          aria-label="Remove payout"
          className="p-1.5 rounded-lg border cursor-pointer transition-opacity hover:opacity-80"
          style={{
            background: 'var(--danger-bg, rgba(220,38,38,0.08))',
            borderColor: 'var(--danger-border, rgba(220,38,38,0.2))',
            color: 'var(--danger-text, #DC2626)',
          }}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      ),
    },
  ];

  return (
    <SectionCard
      title={title}
      icon={Icon}
      right={
        <div className="flex items-center gap-3 flex-wrap">
          <div
            className="px-3 py-1.5 rounded-xl border text-xs font-semibold"
            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
          >
            Total: <strong className="font-mono" style={{ color: 'var(--success-text, #059669)' }}>{fmtINR(totalPayout)}</strong>
          </div>
          <MonthYearControls month={month} year={year} onMonth={setMonth} onYear={setYear} />
        </div>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div
          className="rounded-2xl border p-5 space-y-4 h-fit"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          <h4 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Plus size={14} aria-hidden="true" style={{ color: 'var(--action-primary)' }} />
            Add {title}
          </h4>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Employee</label>
            <EmployeeSelect value={employeeId} onChange={setEmployeeId} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Amount (₹)</label>
            <input
              type="number"
              min={0}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 rounded-xl border text-sm font-mono focus:outline-none"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional reason or note"
              className="w-full px-3 py-2 rounded-xl border text-sm focus:outline-none"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
          </div>
          <button
            type="button"
            onClick={() => addMutation.mutate()}
            disabled={addMutation.isPending || !employeeId || !amount || Number(amount) <= 0}
            className="w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer transition-opacity hover:opacity-90 flex justify-center items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
          >
            {addMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add Payout
          </button>
        </div>

        <div className="lg:col-span-2">
          <DataTable
            columns={columns}
            data={filtered}
            loading={isLoading}
            keyField="id"
            emptyTitle={`No ${TYPE_LABEL[payoutType] || 'payout'} entries`}
            emptyMessage={`No entries recorded for ${MONTHS[month - 1]} ${year}.`}
          />
        </div>
      </div>
    </SectionCard>
  );
}

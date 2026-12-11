import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { employeesApi } from '../../../../api/client';
import { getServerNow } from '../../../../utils/serverTime';

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function currentMonthYear() {
  const now = getServerNow();
  return { month: now.getMonth() + 1, year: now.getFullYear() };
}

export function fmtINR(n?: number) {
  return `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
}

export function useEmployeeList(): any[] {
  const { data } = useQuery({
    queryKey: ['employees-list-active'],
    queryFn: () => employeesApi.list({ pageSize: 100 }),
    staleTime: 60_000,
  });
  return useMemo(() => {
    const raw = Array.isArray(data) ? data : (data as any)?.items ?? [];
    return raw
      .slice()
      .sort((a: any, b: any) =>
        `${a.firstName || ''} ${a.lastName || ''}`.localeCompare(`${b.firstName || ''} ${b.lastName || ''}`),
      );
  }, [data]);
}

export function EmployeeSelect({ value, onChange, label }: { value: string; onChange: (id: string) => void; label?: string }) {
  const employees = useEmployeeList();
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-3 py-2 rounded-xl border text-sm focus:outline-none w-full"
      style={{
        background: 'var(--surface-alt)',
        borderColor: 'var(--border)',
        color: 'var(--text-primary)',
      }}
    >
      <option value="">{label ?? 'Select employee…'}</option>
      {employees.map((e: any) => (
        <option key={e.id} value={e.id}>
          {e.firstName} {e.lastName} ({e.employeeCode || e.employeeId || '—'})
        </option>
      ))}
    </select>
  );
}

export function MonthYearControls({
  month,
  year,
  onMonth,
  onYear,
}: {
  month: number;
  year: number;
  onMonth: (m: number) => void;
  onYear: (y: number) => void;
}) {
  return (
    <div className="flex gap-2">
      <select
        value={month}
        onChange={(e) => onMonth(Number(e.target.value))}
        aria-label="Select month"
        className="px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer focus:outline-none"
        style={{
          background: 'var(--surface-alt)',
          borderColor: 'var(--border)',
          color: 'var(--text-primary)',
        }}
      >
        {MONTHS.map((n, i) => (
          <option key={n} value={i + 1}>
            {n}
          </option>
        ))}
      </select>
      <select
        value={year}
        onChange={(e) => onYear(Number(e.target.value))}
        aria-label="Select year"
        className="px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer focus:outline-none"
        style={{
          background: 'var(--surface-alt)',
          borderColor: 'var(--border)',
          color: 'var(--text-primary)',
        }}
      >
        {[year - 1, year, year + 1].map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SectionCard({
  title,
  icon: Icon,
  children,
  right,
}: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-2xl border p-5 sm:p-6 shadow-sm"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      <div
        className="flex items-center justify-between mb-5 pb-4 border-b flex-wrap gap-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <h3 className="text-base sm:text-lg font-bold flex items-center gap-2.5" style={{ color: 'var(--text-primary)' }}>
          <span
            className="w-8 h-8 rounded-xl flex items-center justify-center border shrink-0"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--action-primary)',
            }}
          >
            <Icon size={16} aria-hidden="true" />
          </span>
          <span>{title}</span>
        </h3>
        {right}
      </div>
      {children}
    </div>
  );
}

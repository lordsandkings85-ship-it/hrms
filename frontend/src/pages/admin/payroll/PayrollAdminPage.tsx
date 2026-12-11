import { useLocation, useNavigate } from 'react-router-dom';
import { DirectionalSlideContainer } from '../../../components/ui/MotionPrimitives';
import {
  Award,
  BadgeIndianRupee,
  Banknote,
  CalendarClock,
  CalendarRange,
  FileClock,
  FileText,
  History,
  ListChecks,
  PiggyBank,
  Send,
  Tags,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { AttendanceProcessSection, RunPayrollSection, ProcessedSection, SendPayslipsSection } from './sections/ProcessSections';
import { PayoutsSection } from './sections/PayoutSections';
import { PayslipSection, StructureSection, HistorySection } from './sections/EmployeeSections';
import { PayrollCalendarSection, PayrollMastersSection, PayrollHeadsSection } from './sections/LocalConfigSections';
import { isAdminOrHr } from '../../../utils/role';
import { useAuthStore } from '../../../store/useAuthStore';

type TabKey =
  | 'attendance-process'
  | 'additional-payout'
  | 'monthly'
  | 'processed'
  | 'send-payslips'
  | 'payslips'
  | 'structure'
  | 'arrears'
  | 'history'
  | 'bonus'
  | 'calendar'
  | 'masters'
  | 'heads';

type TabGroup = 'salary' | 'revision' | 'setup';

interface TabMeta {
  key: TabKey;
  label: string;
  shortLabel: string;
  subtitle: string;
  group: TabGroup;
  icon: React.ElementType;
  step?: number;
}

const TABS: TabMeta[] = [
  {
    key: 'attendance-process',
    label: 'Attendance Process',
    shortLabel: '1. Attendance',
    subtitle: 'Review monthly worked days, absences, and late LOP penalties before running salary.',
    group: 'salary',
    icon: CalendarClock,
    step: 1,
  },
  {
    key: 'additional-payout',
    label: 'Additional Salary Payout',
    shortLabel: '2. Extra Payouts',
    subtitle: 'Add one-off incentives, reimbursements, or adjustments for the selected pay period.',
    group: 'salary',
    icon: Wallet,
    step: 2,
  },
  {
    key: 'monthly',
    label: 'Run Payroll',
    shortLabel: '3. Run Payroll',
    subtitle: 'Calculate gross pay, statutory deductions, TDS, and generate monthly payslips.',
    group: 'salary',
    icon: FileClock,
    step: 3,
  },
  {
    key: 'processed',
    label: 'View Processed Salary',
    shortLabel: '4. Processed',
    subtitle: 'Inspect processed payroll cycles, net totals, employee payslips, and lock finalized runs.',
    group: 'salary',
    icon: BadgeIndianRupee,
    step: 4,
  },
  {
    key: 'send-payslips',
    label: 'Send Payslips',
    shortLabel: '5. Send / Download',
    subtitle: 'Bulk export ZIP salary slips or email payslips directly to employees.',
    group: 'salary',
    icon: Send,
    step: 5,
  },
  {
    key: 'payslips',
    label: 'Employee Payslips',
    shortLabel: 'Payslips',
    subtitle: 'Look up, preview, and download historical payslips by employee.',
    group: 'salary',
    icon: FileText,
  },
  {
    key: 'structure',
    label: 'Salary Structure',
    shortLabel: 'Structure',
    subtitle: 'Configure employee CTC splits, allowances, and monthly statutory deductions.',
    group: 'revision',
    icon: Award,
  },
  {
    key: 'arrears',
    label: 'Arrears',
    shortLabel: 'Arrears',
    subtitle: 'Manage backdated pay adjustments and arrear disbursements by month.',
    group: 'revision',
    icon: History,
  },
  {
    key: 'bonus',
    label: 'Bonus',
    shortLabel: 'Bonus',
    subtitle: 'Schedule performance bonuses and festive payouts for employees.',
    group: 'revision',
    icon: PiggyBank,
  },
  {
    key: 'history',
    label: 'Salary History',
    shortLabel: 'History',
    subtitle: 'Audit past salary revisions and CTC progression per employee.',
    group: 'revision',
    icon: TrendingUp,
  },
  {
    key: 'calendar',
    label: 'Salary Calendar',
    shortLabel: 'Calendar',
    subtitle: 'Configure monthly payroll run dates and disbursement schedules.',
    group: 'setup',
    icon: CalendarRange,
  },
  {
    key: 'masters',
    label: 'Payroll Masters',
    shortLabel: 'Masters',
    subtitle: 'Enable or adjust PF, ESI, PT, and statutory contribution rules.',
    group: 'setup',
    icon: ListChecks,
  },
  {
    key: 'heads',
    label: 'Salary Heads',
    shortLabel: 'Heads',
    subtitle: 'Define earning and deduction heads used in salary templates.',
    group: 'setup',
    icon: Tags,
  },
];

const TAB_MAP = new Map<string, TabMeta>(TABS.map((t) => [t.key, t]));

const content: Record<TabKey, React.ReactNode> = {
  'attendance-process': <AttendanceProcessSection />,
  'additional-payout': <PayoutsSection type="additional-payout" />,
  monthly: <RunPayrollSection />,
  processed: <ProcessedSection />,
  'send-payslips': <SendPayslipsSection />,
  payslips: <PayslipSection />,
  structure: <StructureSection />,
  arrears: <PayoutsSection type="arrears" />,
  history: <HistorySection />,
  bonus: <PayoutsSection type="bonus" />,
  calendar: <PayrollCalendarSection />,
  masters: <PayrollMastersSection />,
  heads: <PayrollHeadsSection />,
};

export default function PayrollAdminPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const pathParts = location.pathname.split('/');
  const subAction = pathParts.length > 2 && pathParts[2] ? pathParts[2] : 'attendance-process';
  const user = useAuthStore((s) => s.user);

  const activeMeta = TAB_MAP.get(subAction) ?? TABS[0];
  const groupTabs = TABS.filter((t) => t.group === activeMeta.group);
  const ActiveIcon = activeMeta.icon;

  if (!isAdminOrHr(user)) {
    return null;
  }

  const activeIndex = TABS.findIndex((t) => t.key === activeMeta.key);

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {/* Header & Workflow Switcher Card */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border-strong)',
                color: 'var(--action-primary)',
              }}
            >
              <ActiveIcon size={22} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border)',
                    color: 'var(--action-primary)',
                  }}
                >
                  {activeMeta.group === 'salary'
                    ? 'Salary Workflow'
                    : activeMeta.group === 'revision'
                      ? 'Salary Revision'
                      : 'Salary Setup'}
                </span>
                {activeMeta.step && (
                  <span className="text-[11px] font-semibold opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Step {activeMeta.step} of 5
                  </span>
                )}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight mt-1" style={{ color: 'var(--text-primary)' }}>
                {activeMeta.label}
              </h1>
              <p className="text-xs sm:text-sm mt-0.5 opacity-80" style={{ color: 'var(--text-secondary)' }}>
                {activeMeta.subtitle}
              </p>
            </div>
          </div>

          {/* Quick Group Jump */}
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {(
              [
                { group: 'salary', label: 'Monthly Salary', target: '/payroll/attendance-process', icon: Banknote },
                { group: 'revision', label: 'Revisions & Structure', target: '/payroll/structure', icon: TrendingUp },
                { group: 'setup', label: 'Payroll Setup', target: '/payroll/calendar', icon: CalendarRange },
              ] as const
            ).map((g) => {
              const GIcon = g.icon;
              const isCurrentGroup = activeMeta.group === g.group;
              const activeIndex = TABS.findIndex((t) => t.key === activeMeta.key);

  return (
                <button
                  key={g.group}
                  type="button"
                  onClick={() => navigate(g.target)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors"
                  style={{
                    background: isCurrentGroup ? 'var(--surface-active)' : 'var(--surface-alt)',
                    borderColor: isCurrentGroup ? 'var(--border-strong)' : 'var(--border)',
                    color: isCurrentGroup ? 'var(--action-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <GIcon size={13} aria-hidden="true" />
                  <span>{g.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="Salary workflow sections"
          className="flex items-center gap-1.5 flex-wrap pt-4 border-t"
          style={{ borderColor: 'var(--border)' }}
        >
          {groupTabs.map((t) => {
            const TabIcon = t.icon;
            const active = activeMeta.key === t.key;
            const activeIndex = TABS.findIndex((t) => t.key === activeMeta.key);

  return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => navigate(`/payroll/${t.key}`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--action-primary)' : 'var(--surface-alt)',
                  color: active ? 'var(--action-primary-text)' : 'var(--text-secondary)',
                  borderColor: active ? 'transparent' : 'var(--border)',
                }}
              >
                <TabIcon size={13} aria-hidden="true" />
                <span>{t.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Section Content */}
      <DirectionalSlideContainer slideKey={activeMeta.key} orderIndex={activeIndex >= 0 ? activeIndex : 0}>
        {content[activeMeta.key]}
      </DirectionalSlideContainer>
    </div>
  );
}

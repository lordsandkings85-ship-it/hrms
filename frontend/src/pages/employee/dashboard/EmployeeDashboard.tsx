import { useAuthStore } from '../../../store/useAuthStore';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { payrollApi, payrollApiExt, attendanceApiExt, leaveApi, dashboardApi, dashboardSummaryKey, attendanceApi, announcementsApi, notificationApi } from '../../../api/client';
import { Fingerprint, Calendar, Download, Eye, Shield, ArrowRight, TrendingUp, Megaphone, Bell, Clock, User, Banknote, CalendarDays, Receipt, Headphones, Target, ChevronRight, UserMinus, AlertTriangle, CalendarOff } from 'lucide-react';
import { Spinner } from '../../../components/ui/Spinner';
import { RingChart } from '../../../components/ui/RingChart';
import { generatePayslipPDF } from '../../../utils/payslipPDF';
import { PayslipPreviewModal } from '../../../components/payroll/PayslipPreviewModal';
import { StatusBadge } from '../../../components/ui/Badge';
import { useToast } from '../../../components/ui/ToastProvider';
import React, { useState, useEffect, useMemo } from 'react';
import { useServerTime } from '../../../hooks/useServerTime';
import { useShiftRemaining, fmtShiftHM } from '../../../hooks/useShiftRemaining';
import { getServerDate, getServerYear, getServerMonth } from '../../../utils/serverTime';
import { fmtDate, fmt24To12, fmtDateShort, sortPayslipsNewestFirst } from '../../../utils/formatDate';
import { CheckoutDialog } from '../../../components/attendance/CheckoutDialog';
import { CheckInDialog } from '../../../components/attendance/CheckInDialog';

const LiveClock = React.memo(function LiveClock() {
   const { now } = useServerTime();
   const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
   return <span className="font-mono">{time}</span>;
});

export default function EmployeeDashboard() {
   const { user } = useAuthStore();
   const emp = user?.employee;
   const queryClient = useQueryClient();
   const { error: toastError, success: toastSuccess } = useToast();

   const currentYear = getServerYear();
   const currentMonth = getServerMonth();
   const navigate = useNavigate();
   const [previewingPayslipId, setPreviewingPayslipId] = useState<string | null>(null);
   const [checkInOpen, setCheckInOpen] = useState(false);
   const [checkoutOpen, setCheckoutOpen] = useState(false);

   const { data: salaryStructure } = useQuery({
      queryKey: ['salary-structure', emp?.id],
      queryFn: () => payrollApi.getSalaryStructure(emp!.id),
      enabled: !!emp,
   });

   const { data: payslips } = useQuery({
      queryKey: ['payslips', emp?.id],
      queryFn: () => payrollApi.getPayslips(emp!.id),
      enabled: !!emp,
   });

   const { data: summary, isLoading: summaryLoading } = useQuery({
      queryKey: ['attendance-summary-dash', emp?.id, currentYear, currentMonth],
      queryFn: () => attendanceApiExt.getMonthlySummary(emp!.id, currentYear, currentMonth),
      enabled: !!emp,
   });

   const { data: leaveBalances } = useQuery({
      queryKey: ['leave-balances-dash', emp?.id],
      queryFn: () => leaveApi.balances(emp!.id, currentYear),
      enabled: !!emp,
   });

   const uniqueLeaveBalances = useMemo(() => {
      if (!leaveBalances || !leaveBalances.length) return [];
      const map = new Map<string, any>();
      for (const bal of leaveBalances) {
         const key = (bal.leaveType?.name || bal.leaveType?.code || bal.id || '').toLowerCase().trim();
         if (!map.has(key)) {
            map.set(key, { ...bal });
         } else {
            const prev = map.get(key);
            prev.used = Math.max(prev.used ?? 0, bal.used ?? 0);
            prev.allotted = Math.max(prev.allotted ?? 0, bal.allotted ?? 0);
         }
      }
      return Array.from(map.values());
   }, [leaveBalances]);

   const { data: dashboardData } = useQuery({
      queryKey: dashboardSummaryKey(user?.id),
      queryFn: dashboardApi.summary,
      enabled: !!emp,
   });

   const { data: todayLogs } = useQuery({
      queryKey: ['attendance-today', emp?.id],
      queryFn: async () => {
         if (!emp?.id) return [];
         const localISODate = getServerDate();
         const res = await attendanceApi.list(emp.id, localISODate, localISODate);
         return res || [];
      },
      enabled: !!emp,
   });

   const { data: todayStatus } = useQuery({
      queryKey: ['attendance-today-status', emp?.id],
      queryFn: () => attendanceApi.todayStatus(emp!.id),
      enabled: !!emp,
      refetchInterval: 60_000,
   });

   const { data: announcements = [] } = useQuery({
      queryKey: ['announcements'],
      queryFn: () => announcementsApi.list(),
   });

   const { data: unreadData } = useQuery<{ count: number } | number>({
      queryKey: ['notifications', 'unread-count', user?.id],
      queryFn: () => notificationApi.getUnreadCount(),
      enabled: !!user?.id,
      refetchInterval: 30_000,
   });
   const unreadCount = typeof unreadData === 'number' ? unreadData : (unreadData?.count ?? 0);

   const [isCheckingIn, setIsCheckingIn] = useState(false);
   const checkInMutation = useMutation({
      mutationFn: () => attendanceApi.checkIn({ employeeId: emp!.id, method: 'WEB' }),
      onSuccess: () => {
         queryClient.invalidateQueries({ queryKey: ['attendance-today', emp?.id] });
         queryClient.invalidateQueries({ queryKey: ['attendance-today-status', emp?.id] });
         queryClient.invalidateQueries({ queryKey: ['attendance-summary-dash'] });
      },
      onError: (err: any) => toastError(err.response?.data?.message || err.message),
      onSettled: () => setIsCheckingIn(false),
   });

   const handleCheckIn = () => {
      if (checkedIn) return;
      setCheckInOpen(true);
   };

   const checkOutMutation = useMutation({
      mutationFn: (logId: string) => attendanceApi.checkOut(logId),
      onSuccess: () => {
         queryClient.invalidateQueries({ queryKey: ['attendance-today', emp?.id] });
         queryClient.invalidateQueries({ queryKey: ['attendance-today-status', emp?.id] });
         queryClient.invalidateQueries({ queryKey: ['attendance-summary-dash'] });
      },
      onError: (err: any) => toastError(err.response?.data?.message || err.message),
   });

   if (!emp) {
      return (
         <div className="page-container flex flex-col items-center justify-center min-h-[350px] text-center p-8 space-y-4 bg-[var(--surface)] border border-[var(--border)] rounded-2xl">
            <div className="w-12 h-12 rounded-full bg-amber-500/10 text-amber-500 flex items-center justify-center">
               <AlertTriangle size={24} />
            </div>
            <div>
               <h3 className="text-base font-bold text-[var(--text-primary)]">No Employee Record Found</h3>
               <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md">
                  This user account is not linked to an active employee profile in the system.
               </p>
            </div>
            <Link to="/organization/profile" className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors">
               Go to Company & Group Directory
            </Link>
         </div>
      );
   }

   const sortedPayslips = sortPayslipsNewestFirst(payslips);
   const latestPayslip = sortedPayslips[0];
   const latestBreakdown = latestPayslip?.breakdown || {};
   const grossMonthly = salaryStructure
      ? (Number(salaryStructure.basic || 0) + Number(salaryStructure.hra || 0) + Number(salaryStructure.da || 0) +
         Number(salaryStructure.conveyance || 0) + Number(salaryStructure.medical || 0) + Number(salaryStructure.specialAllowance || 0))
      : (latestPayslip ? Number(latestPayslip.grossPay || 0) : 0);

   const presentDays = summary ? summary.present + summary.late + (summary.halfDay * 0.5) : 0;
   const totalExpected = summary ? summary.totalDays : 0;

   // Check if currently checked in (ignore auto-absent rows that have checkIn: null)
   const todayLog = todayLogs?.find((l: any) => !!l.checkIn && !l.checkOut);
   const checkedIn = !!todayLog;

   const fmtMin = (m?: number | null) => {
      return m == null ? '–' : fmtShiftHM(m);
   };
   const worked = todayStatus?.workedMinutes ?? null;
   const required = todayStatus?.requiredMinutes ?? null;
   const liveRemaining = useShiftRemaining(todayStatus) ?? todayStatus?.remainingMinutes ?? null;
   const pct = required && worked != null ? Math.min((worked / required) * 100, 100) : 0;

   // Week-off summary for the "Today's Shift" card. The server-computed rule wins (it is
   // refreshed every minute and knows the company fallback); the auth-store employee record
   // is only a fallback while the status request is still in flight.
   const weekOffLine = useMemo(() => {
      const workDays = emp?.workingDaysPerWeek ?? 5;
      if (workDays === 5) return 'Saturday off: every Saturday';
      if (workDays !== 6) return 'Saturday off: none';

      const saturdayOff = todayStatus?.saturdayOff;
      const configuredRule: string | null = saturdayOff?.configuredRule ?? emp?.saturdayOffRule ?? null;
      const effectiveToday: string | null = saturdayOff?.effectiveToday ?? null;
      const effectiveFrom = saturdayOff?.effectiveFrom ?? emp?.saturdayOffEffectiveFrom ?? null;

      const labelFor = (rule?: string | null) =>
         rule === 'SECOND' ? '2nd Saturday' : rule === 'FOURTH' ? '4th Saturday' : rule === 'NONE' ? 'none' : null;

      const configuredLabel = labelFor(configuredRule);
      const activeLabel = labelFor(effectiveToday);
      const fromText = effectiveFrom && fmtDateShort(effectiveFrom) !== '—' ? fmtDateShort(effectiveFrom) : null;

      // A future effective date keeps the old rule in force, so say what it becomes and when.
      if (configuredLabel && activeLabel && configuredLabel !== activeLabel && fromText) {
         return configuredLabel === 'none'
            ? `Saturday off becomes none from ${fromText}`
            : `Saturday off changes to ${configuredLabel} from ${fromText}`;
      }
      if (configuredLabel) {
         return fromText ? `Saturday off: ${configuredLabel} · from ${fromText}` : `Saturday off: ${configuredLabel}`;
      }
      if (activeLabel) return `Saturday off: ${activeLabel}`;
      return todayStatus ? 'Saturday off: none' : 'Saturday off: as per company policy';
   }, [
      emp?.workingDaysPerWeek,
      emp?.saturdayOffRule,
      emp?.saturdayOffEffectiveFrom,
      todayStatus?.saturdayOff,
   ]);

   return (
      <div className="page-container space-y-6">

         {/* -- Welcome Header ---------------------------- */}
         <div className="section-card p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 relative overflow-hidden glass animate-slideDown shadow-lg">
            {/* Abstract animated background element */}
            <div className="absolute -top-32 -right-32 w-96 h-96 bg-info/10 rounded-full blur-3xl animate-pulse" style={{ animationDuration: '5s' }} />

            <div className="relative z-10 flex items-center gap-4">
               {emp.photoUrl ? (
                  <div className="relative shrink-0">
                     <div className="absolute -inset-0.5 rounded-2xl bg-gradient-to-tr from-indigo-500 via-purple-500 to-pink-500 opacity-60 blur-xs" />
                     <img
                        src={emp.photoUrl}
                        alt={`${emp.firstName} ${emp.lastName}`}
                        className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover shadow-md border-2 border-white dark:border-slate-800 shrink-0"
                     />
                  </div>
               ) : (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl flex items-center justify-center font-display font-black text-xl sm:text-2xl flex-shrink-0 shadow-md ring-2 ring-indigo-500/20" style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}>
                     {emp.firstName[0]}{emp.lastName?.[0] ?? ''}
                  </div>
               )}
               <div>
                  <div className="flex items-center gap-2 flex-wrap">
                     <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink drop-shadow-sm">
                        Welcome, {emp.firstName}!
                     </h1>
                     <StatusBadge status={emp.status} />
                     {unreadCount > 0 && (
                        <Link
                           to="/notifications"
                           className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold hover:scale-105 transition-all shadow-xs"
                           style={{ background: 'var(--danger-bg, #fef2f2)', color: 'var(--danger, #ef4444)', border: '1px solid var(--danger-border, #fecaca)' }}
                        >
                           <Bell size={13} className="animate-bounce" />
                           <span>{unreadCount} unopened notification{unreadCount > 1 ? 's' : ''}</span>
                           <ChevronRight size={13} />
                        </Link>
                     )}
                  </div>
                  <p className="text-sm mt-1 font-medium text-muted">
                     {emp.employeeCode} · {emp.workingDaysPerWeek ?? 5} days/week · <LiveClock />
                  </p>
               </div>
            </div>
            <div className="relative z-10 flex gap-2.5 mt-4 md:mt-0">
               <button onClick={handleCheckIn} disabled={checkInMutation.isPending || checkedIn || isCheckingIn} className="btn-primary text-sm hover:scale-105 transition-transform duration-300 disabled:opacity-50 disabled:cursor-not-allowed">
                  <Fingerprint size={15} /> {isCheckingIn || checkInMutation.isPending ? 'Checking in...' : 'Check In'}
               </button>
               <button
                  onClick={() => {
                      if (todayLog?.id) {
                         setCheckoutOpen(true);
                      } else {
                         toastError('No active check-in session found to check out.');
                      }
                  }}
                  disabled={!checkedIn}
                  className="btn-secondary text-sm hover:scale-105 transition-transform duration-300 border-red-200 text-red-650 hover:bg-red-50 hover:border-red-300 dark:border-red-900/30 dark:text-red-400 dark:hover:bg-red-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
               >
                  <Clock size={15} /> Check Out
               </button>
               <Link to="/leave" className="btn-secondary text-sm hover:scale-105 transition-transform duration-300">
                  <Calendar size={15} /> Apply Leave
               </Link>
</div>
      </div>


      {/* -- Today's Shift & Remaining Hours -------- */}
      <div className="section-card p-5 animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.05s', animationFillMode: 'both' }}>
         <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
               <Clock size={16} /> Today's Shift
            </h2>
            {todayStatus?.todayWeeklyOffLabel && (
               <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'var(--success-bg)', color: 'var(--success-text)' }}>
                  Weekly Off · {todayStatus.todayWeeklyOffLabel}
               </span>
            )}
         </div>
         {todayStatus ? (
            <div className="space-y-3">
               <div className="flex items-center justify-between">
                  <div>
                     <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{todayStatus.shiftName ?? 'No shift assigned'}</p>
                     <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {todayStatus.shiftStartTime && todayStatus.shiftEndTime
                           ? `${fmt24To12(todayStatus.shiftStartTime)} – ${fmt24To12(todayStatus.shiftEndTime)}`
                           : '—'}
                        {todayStatus.isFlexible ? ' · Flexible' : ''}
                     </p>
                  </div>
                  <div className="text-right">
                     <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Required</p>
                     <p className="font-mono text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{fmtMin(required)}</p>
                  </div>
               </div>

               {/* Week-off rule — hidden on the off Saturday itself, where the header badge already says it */}
               {!todayStatus.todayWeeklyOffLabel && (
                  <p className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                     <CalendarOff size={12} className="shrink-0" /> {weekOffLine}
                  </p>
               )}

               <div>
                  <div className="flex justify-between text-[11px] mb-1">
                     <span style={{ color: 'var(--text-muted)' }}>Worked</span>
                     <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {fmtMin(worked)}{required ? ` / ${fmtMin(required)}` : ''}
                     </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-active)' }}>
                     <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, background: liveRemaining === 0 ? 'var(--success)' : 'var(--info)' }}
                     />
                  </div>
               </div>

               <div className="flex flex-wrap gap-2">
                  {checkedIn && liveRemaining != null && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--info-bg)', color: 'var(--info-text)' }}>
                        {liveRemaining > 0 ? `${fmtMin(liveRemaining)} remaining` : 'Shift complete'}
                     </span>
                  )}
                  {todayStatus.lateStatus === 'LATE' && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>
                        Late by {fmtMin(todayStatus.lateMinutes ?? 0)}
                     </span>
                  )}
                  {todayStatus.checkOutMissing && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--warning-bg)', color: 'var(--warning-text)' }}>
                        Check-out pending
                     </span>
                  )}
                  {todayStatus.attendanceStatus && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--surface-active)', color: 'var(--text-secondary)' }}>
                        {String(todayStatus.attendanceStatus).replace(/_/g, ' ')}
                     </span>
                  )}
                  {todayStatus.isWeeklyOff && todayStatus.compOffCredited && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--success-bg)', color: 'var(--success-text)' }}>
                        Weekly-off work credited
                     </span>
                  )}
                  {(todayStatus.extraMinutes ?? 0) > 0 && (
                     <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-500">
                        Extra: +{fmtMin(todayStatus.extraMinutes)}
                     </span>
                  )}
               </div>

               {todayStatus.attendanceStatus === 'OFF_DAY_OR_INCOMPLETE' &&
                  todayStatus.checkOut &&
                  todayStatus.regularizationStatus !== 'pending' && (
                     <Link to="/attendance/correction-request" className="flex items-center gap-1 text-xs font-semibold w-fit cursor-pointer hover:underline" style={{ color: 'var(--warning-text)' }}>
                        <AlertTriangle size={12} /> Shift marked incomplete — raise correction
                     </Link>
                  )}
            </div>
         ) : (
            <p className="text-xs text-center py-6" style={{ color: 'var(--text-muted)' }}>No shift data for today.</p>
         )}
      </div>


      {/* -- Main Grid -------------------------------- */}
         <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">

            {/* Attendance Ring */}
            <div className="section-card p-5 flex flex-col animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.1s', animationFillMode: 'both' }}>
               <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>This Month's Attendance</h2>
                  <Fingerprint size={16} style={{ color: 'var(--text-muted)' }} />
               </div>
               {summaryLoading ? (
                  <div className="flex justify-center py-8"><Spinner /></div>
               ) : summary ? (
                  <div className="flex items-center gap-5">
                     <div className="relative flex-shrink-0">
                        <RingChart value={presentDays} max={totalExpected} color="var(--success)" />
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                           <span className="font-mono text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{presentDays}</span>
                           <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>/ {totalExpected}</span>
                        </div>
                     </div>
                     <div className="space-y-2 flex-1">
                        {[
                           { label: 'Present', value: (summary.present ?? 0) + (summary.late ?? 0), color: 'var(--success)' },
                           { label: 'On Leave', value: summary.onLeave ?? 0, color: 'var(--warning)' },
                           { label: 'Absent', value: summary.absent ?? 0, color: 'var(--danger)' },
                           { label: 'Half Day', value: summary.halfDay ?? 0, color: 'var(--info)' },
                           { label: 'Paid Holidays', value: summary.paidHolidays ?? summary.holidays ?? 0, color: '#8b5cf6' },
                           { label: 'Extra Hours', value: `${Math.round(((summary.totalExtraMins ?? 0) / 60) * 10) / 10} h`, color: '#a855f7' },
                        ].map(row => (
                           <div key={row.label} className="flex items-center gap-2">
                              <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: row.color }} />
                              <span className="text-xs flex-1" style={{ color: 'var(--text-muted)' }}>{row.label}</span>
                              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{row.value}</span>
                           </div>
                        ))}
                     </div>
                  </div>
               ) : (
                  <p className="text-xs text-center py-6" style={{ color: 'var(--text-muted)' }}>No data yet for this month.</p>
               )}
               <Link to="/attendance/summary" className="flex items-center gap-1 text-xs font-semibold mt-4 w-fit transition-colors cursor-pointer hover:underline" style={{ color: 'var(--info)' }}>
                  View details <ArrowRight size={11} />
               </Link>
            </div>

            {/* Leave Balances */}
            <div className="section-card p-5 flex flex-col animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.2s', animationFillMode: 'both' }}>
               <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Leave Balances</h2>
                  <Calendar size={16} style={{ color: 'var(--text-muted)' }} />
               </div>
               {uniqueLeaveBalances && uniqueLeaveBalances.length > 0 ? (
                  <div className="space-y-3 flex-1">
                      {uniqueLeaveBalances.slice(0, 5).map((bal: any) => {
                         const used = bal.used ?? 0;
                         const allotted = bal.allotted ?? 0;
                         const balance = allotted - used;
                         const total = bal.leaveType?.daysPerYear ?? allotted;
                         const pct = total > 0 ? (used / total) * 100 : 0;
                         return (
                            <div key={bal.id}>
                               <div className="flex justify-between mb-1">
                                  <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>{bal.leaveType?.name}</span>
                                  <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{balance} left</span>
                              </div>
                              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface-active)' }}>
                                 <div
                                    className="h-full rounded-full transition-all"
                                    style={{ width: `${100 - pct}%`, background: 'var(--info)' }}
                                 />
                              </div>
                           </div>
                        );
                     })}
                  </div>
               ) : (
                  <p className="text-xs text-center py-6 flex-1 flex items-center justify-center" style={{ color: 'var(--text-muted)' }}>
                     No leave types configured yet.
                  </p>
               )}
               <Link to="/leave" className="flex items-center gap-1 text-xs font-semibold mt-4 w-fit transition-colors" style={{ color: 'var(--info)' }} onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'} onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}>
                  Apply leave <ArrowRight size={11} />
               </Link>
            </div>

            {/* Payslip + CTC */}
            <div className="section-card p-5 flex flex-col md:col-span-2 xl:col-span-1 animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.3s', animationFillMode: 'both' }}>
               <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Payroll</h2>
                  <TrendingUp size={16} style={{ color: 'var(--text-muted)' }} />
               </div>
               {salaryStructure && (
                  <div className="p-4 rounded-xl mb-3" style={{ background: 'var(--surface-active)', border: '1px solid var(--border)' }}>
                     <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>Monthly Gross</p>
                     <p className="font-mono text-2xl font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        ₹{Math.round(grossMonthly).toLocaleString('en-IN')}
                     </p>
                     <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>Annual CTC: ₹{Math.round(grossMonthly * 12).toLocaleString('en-IN')}</p>
                  </div>
               )}
               {latestPayslip ? (
                   <div className="flex items-center justify-between p-3 rounded-xl transition-colors group" style={{ border: '1px solid var(--border)', background: 'var(--surface-hover)' }}>
                      <div>
                         <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            Payslip — {latestPayslip.payrollCycle?.month}/{latestPayslip.payrollCycle?.year}
                         </p>
                         <p className="font-mono text-sm font-bold mt-0.5" style={{ color: 'var(--success)' }}>
                            ₹{Math.round(Number(latestPayslip.netPay || 0)).toLocaleString('en-IN')} net
                         </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                         <button
                            onClick={() => setPreviewingPayslipId(latestPayslip.id)}
                            className="btn-ghost text-xs gap-1 py-1.5 px-2.5"
                            title="Preview Payslip"
                         >
                            <Eye size={13} /> View
                         </button>
                         <button
                            onClick={async () => {
                               const { user } = useAuthStore.getState();
                               const full = await payrollApiExt.getPayslipDetail(latestPayslip.id);
                               await generatePayslipPDF({
                                 payslip: full,
                                 employee: full.employee || user?.employee,
                                 company: full.employee?.company || user?.company,
                               });
                            }}
                            className="btn-ghost text-xs gap-1 py-1.5 px-2.5"
                            title="Download PDF"
                         >
                            <Download size={13} /> Download
                         </button>
                      </div>
                   </div>
               ) : (
                  <p className="text-xs text-center py-4 border border-dashed rounded-xl" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                     No payslips generated yet.
                  </p>
               )}
            </div>

            {/* Company Announcements Board */}
            <div className="section-card p-5 md:col-span-1 xl:col-span-2 animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.4s', animationFillMode: 'both' }}>
               {(() => {
                  const uniqueAnnouncements = (announcements || []).filter((ann: any, index: number, self: any[]) =>
                     index === self.findIndex((a: any) =>
                        a.id === ann.id ||
                        (a.title?.trim().toLowerCase() === ann.title?.trim().toLowerCase() &&
                         a.body?.trim() === ann.body?.trim())
                     )
                  );
                  return (
                     <>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                              <Megaphone size={16} /> Company Announcements
                           </h2>
                           <span className="text-[10px] bg-sky-100 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400 px-2 py-0.5 rounded-full font-bold">
                              {uniqueAnnouncements.length} New
                           </span>
                        </div>
                        <div className="space-y-3">
                           {uniqueAnnouncements.length > 0 ? (
                              uniqueAnnouncements.slice(0, 3).map((ann: any) => (
                                 <div key={ann.id} onClick={() => navigate('/announcements/company')} className="flex gap-3 p-3 rounded-lg border bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer transition-colors">
                                    <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center text-indigo-500 shrink-0">
                                       <Megaphone size={14} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                       <div className="flex items-center gap-2">
                                          <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{ann.title}</p>
                                          {ann.isPinned && (
                                             <span className="text-[9px] bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400 px-1.5 py-0.5 rounded-full font-bold shrink-0">Pinned</span>
                                          )}
                                          {ann.category && (
                                             <span className="text-[9px] bg-violet-100 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400 px-1.5 py-0.5 rounded-full font-bold shrink-0">{ann.category}</span>
                                          )}
                                       </div>
                                       <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">{ann.body?.length > 100 ? ann.body.slice(0, 100) + '…' : ann.body}</p>
                                       <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1.5">{fmtDate(ann.createdAt)}</p>
                                    </div>
                                 </div>
                              ))
                           ) : (
                              <p className="text-xs text-center py-6" style={{ color: 'var(--text-muted)' }}>No announcements yet.</p>
                           )}
                        </div>
                     </>
                  );
               })()}
            </div>

            {/* Compliance Card */}
            <div className="section-card p-5 md:col-span-1 xl:col-span-1 animate-slideUp hover:shadow-xl transition-shadow duration-300" style={{ animationDelay: '0.5s', animationFillMode: 'both' }}>
               <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Compliance & Tax Info</h2>
                  <Shield size={16} style={{ color: 'var(--text-muted)' }} />
               </div>
               <div className="grid grid-cols-2 gap-3">
                  {[
                     { label: 'UAN (PF)', value: emp.uan },
                     { label: 'PF Number', value: emp.pfNumber },
                     { label: 'ESIC', value: emp.esic },
                     { label: 'PAN Card', value: emp.pan },
                  ].map(item => (
                     <div key={item.label} className="p-3 rounded-xl" style={{ background: 'var(--surface-active)' }}>
                        <p className="text-[10px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{item.label}</p>
                        <p className={`text-xs font-mono font-semibold truncate`} style={{ color: item.value ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                           {item.value ?? '— Not provided'}
                        </p>
                        {item.value && (
                           <span className="inline-block mt-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'var(--success-bg)', color: 'var(--success-text)' }}>
                              ? On file
                           </span>
                        )}
                     </div>
                  ))}
               </div>
            </div>

         </div>

         {/* Interactive Payslip Preview Modal */}
         <PayslipPreviewModal
            open={!!previewingPayslipId}
            onClose={() => setPreviewingPayslipId(null)}
            payslipId={previewingPayslipId}
         />
         <CheckInDialog
            open={checkInOpen}
            onClose={() => setCheckInOpen(false)}
            employeeId={emp.id}
            todayStatus={todayStatus}
         />
         <CheckoutDialog
            open={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            logId={todayLog?.id}
            employeeId={emp.id}
            todayStatus={todayStatus}
         />
      </div>
   );
}

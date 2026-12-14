import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Fingerprint, Play, Square, RefreshCw, Send, MapPin, Navigation, AlertTriangle,
  FileText, Clock, Mail
} from 'lucide-react';
import { attendanceApi, attendanceApiExt } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { PageHeader } from '../../../components/ui/PageHeader';
import { useToast } from '../../../components/ui/ToastProvider';
import { getServerNow, getServerDate, getServerYear, getServerMonth, getServerISO } from '../../../utils/serverTime';
import { useShiftRemaining, fmtShiftHM } from '../../../hooks/useShiftRemaining';
import { fmtDateShort, fmtTime12, fmt24To12 } from '../../../utils/formatDate';
import { acquireBestLocation } from '../../../utils/geolocation';
import { CheckInPhotoCapture } from '../../../components/attendance/CheckInPhotoCapture';

type TabKey = 'checkin' | 'regularize';

const SUB_TO_TAB: Record<string, TabKey> = {
  daily: 'checkin',
  regularization: 'regularize'
};

const TAB_TO_SUB: Record<TabKey, string> = {
  checkin: 'daily',
  regularize: 'regularization'
};

export default function MyAttendancePage() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const { sub } = useParams<{ sub?: string }>();
  const navigate = useNavigate();
  const { success: toastSuccess, error: toastError } = useToast();

  const myEmpId = user?.employee?.id || '';
  const initialTab = sub ? SUB_TO_TAB[sub] || 'checkin' : 'checkin';
  const [tab, setTab] = useState<TabKey>(initialTab);

  const [currentYear] = useState(() => getServerYear());
  const [currentMonth] = useState(() => getServerMonth());

  // Regularization state
  const [selectedLogId, setSelectedLogId] = useState('');
  const [regularizeReason, setRegularizeReason] = useState('');
  const [regularizeType, setRegularizeType] = useState<'full_day' | 'regularization'>('full_day');
  const [checkInTime, setCheckInTime] = useState('');
  const [checkOutTime, setCheckOutTime] = useState('');

  // GPS Geolocation state
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  // Check-in photo (live camera or file upload)
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);

  // Checkout / daily work report
  const [showCheckout, setShowCheckout] = useState(false);
  const [reportContent, setReportContent] = useState('');
  const [ccEmails, setCcEmails] = useState('chidambaram.ms@gmail.com, mickyrocky@gmail.com');
  const [ccTouched, setCcTouched] = useState(false);
  const [noWorkReason, setNoWorkReason] = useState('');
  const [nowTick, setNowTick] = useState(() => getServerNow());

  useEffect(() => {
    const t = setInterval(() => setNowTick(getServerNow()), 30_000);
    return () => clearInterval(t);
  }, []);

  // 18:30 is the mandatory No-Work cutoff (server re-checks this in company timezone).
  const noWorkCutoffMinutes = 18 * 60 + 30;
  const currentMinutes = nowTick.getHours() * 60 + nowTick.getMinutes();

  const fetchGPS = useCallback(async () => {
    setGpsLoading(true);
    setGpsError(null);
    const res = await acquireBestLocation();
    if (res.coords) {
      setGpsCoords(res.coords);
      setGpsAccuracy(res.accuracy);
      setGpsError(null);
    } else {
      setGpsError(res.error || 'Location unavailable');
    }
    setGpsLoading(false);
  }, []);

  useEffect(() => { fetchGPS(); }, [fetchGPS]);

  const { data: geofenceConfig } = useQuery({
    queryKey: ['geofence-config', myEmpId],
    queryFn: () => attendanceApiExt.getGeofence(myEmpId || undefined),
    enabled: !!myEmpId,
  });

  const geofenceRadius = geofenceConfig?.geofenceRadius ?? 500;
  const isGeofenceConfigured = !!(geofenceConfig?.geofenceLat && geofenceConfig?.geofenceLng);

  const calcDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371000, dLat = ((lat2 - lat1) * Math.PI) / 180, dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const geoDistance = gpsCoords && isGeofenceConfigured
    ? calcDistance(gpsCoords.lat, gpsCoords.lng, geofenceConfig.geofenceLat, geofenceConfig.geofenceLng)
    : null;
  const isWithinGeofence = geoDistance !== null ? geoDistance <= geofenceRadius : null;

  useEffect(() => {
    if (sub && SUB_TO_TAB[sub]) {
      setTab(SUB_TO_TAB[sub]);
    }
  }, [sub]);

  useEffect(() => {
    setCheckInTime('');
    setCheckOutTime('');
  }, [selectedLogId]);

  const handleTabChange = (t: TabKey) => {
    setTab(t);
    navigate(`/attendance/${TAB_TO_SUB[t]}`);
  };

  // Queries
  const { data: todayLogs } = useQuery({
    queryKey: ['attendance-today', myEmpId],
    queryFn: async () => {
      const localISODate = getServerDate();
      return await attendanceApi.list(myEmpId, localISODate, localISODate) || [];
    },
    enabled: !!myEmpId
  });

  const { data: historyLogs, isLoading: isLoadingHistory } = useQuery({
    queryKey: ['attendance-history', myEmpId],
    queryFn: async () => {
      const formatLocal = (d: Date) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      };
      const firstDay = formatLocal(new Date(currentYear, currentMonth - 1, 1));
      const lastDay = formatLocal(new Date(currentYear, currentMonth, 0));
      return await attendanceApi.list(myEmpId, firstDay, lastDay) || [];
    },
    enabled: !!myEmpId,
    refetchInterval: 30_000
  });

  const { data: todayStatus } = useQuery({
    queryKey: ['attendance-today-status', myEmpId],
    queryFn: () => attendanceApi.todayStatus(myEmpId),
    enabled: !!myEmpId,
    refetchInterval: 60_000
  });

  const isNoWorkAllowed =
    typeof todayStatus?.noWorkAllowed === 'boolean'
      ? todayStatus.noWorkAllowed || currentMinutes >= noWorkCutoffMinutes
      : currentMinutes >= noWorkCutoffMinutes;

  useEffect(() => {
    if (todayStatus?.todayReport?.content && !reportContent) {
      setReportContent(todayStatus.todayReport.content);
    }
  }, [todayStatus?.todayReport?.content]);

  const liveRemaining = useShiftRemaining(todayStatus) ?? todayStatus?.remainingMinutes ?? null;



  // Check check-in status (ignore auto-absent rows with checkIn: null)
  const activeLog = todayLogs?.find((log: any) => !!log.checkIn && !log.checkOut);
  const isCheckedIn = !!activeLog;

  // Mutations
  const checkInMutation = useMutation({
    mutationFn: () => attendanceApi.checkIn({ 
      employeeId: myEmpId, 
      method: 'WEB',
      ...(gpsCoords ? { lat: gpsCoords.lat, lng: gpsCoords.lng } : {}),
      ...(gpsAccuracy != null ? { locationAccuracy: gpsAccuracy } : {}),
      ...(photoDataUrl ? { photoUrl: photoDataUrl } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attendance-today', myEmpId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-history', myEmpId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-summary', myEmpId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-today-status', myEmpId] });
      setPhotoDataUrl(null);
      toastSuccess('Successfully Checked In');
    },
    onError: (err: any) => toastError(err.message || 'Failed to check in'),
  });

  const invalidateAttendance = () => {
    queryClient.invalidateQueries({ queryKey: ['attendance-today', myEmpId] });
    queryClient.invalidateQueries({ queryKey: ['attendance-history', myEmpId] });
    queryClient.invalidateQueries({ queryKey: ['attendance-summary', myEmpId] });
    queryClient.invalidateQueries({ queryKey: ['attendance-today-status', myEmpId] });
    queryClient.invalidateQueries({ queryKey: ['my-daily-work-reports', myEmpId] });
  };

  const { data: mailConfig } = useQuery({
    queryKey: ['my-mail-config'],
    queryFn: () => attendanceApiExt.getMyMailConfig(),
    enabled: Boolean(myEmpId),
  });

  useEffect(() => {
    if (!mailConfig || ccTouched) return;
    if (Array.isArray(mailConfig.effectiveCc)) {
      setCcEmails(mailConfig.effectiveCc.join(', '));
    }
  }, [mailConfig, ccTouched]);

  const checkOutMutation = useMutation({
    mutationFn: ({ logId, report, cc }: { logId: string; report?: string; cc?: string }) =>
      attendanceApi.checkOut(
        logId,
        report?.trim()
          ? { reportContent: report.trim(), ...(cc !== undefined ? { cc } : {}) }
          : undefined,
      ),
    onSuccess: (_data, vars) => {
      invalidateAttendance();
      setShowCheckout(false);
      setReportContent('');
      setCcTouched(false);
      toastSuccess(vars.report?.trim() ? 'Checked out — daily work report saved' : 'Successfully Checked Out');
    },
    onError: (err: any) => toastError(err.message || 'Failed to check out'),
  });

  const noWorkCheckoutMutation = useMutation({
    mutationFn: ({ logId, reason }: { logId: string; reason: string }) =>
      attendanceApi.checkOutNoWork(logId, reason),
    onSuccess: () => {
      invalidateAttendance();
      setShowCheckout(false);
      setNoWorkReason('');
      toastSuccess('No Work checkout recorded. Admin & HR have been notified.');
    },
    onError: (err: any) => toastError(err.message || 'No Work checkout failed'),
  });

  const regularizeMutation = useMutation({
    mutationFn: ({ logId, reason }: { logId: string; reason: string }) => {
      if (regularizeType === 'full_day') {
        return attendanceApi.regularize(logId, {
          employeeId: myEmpId,
          reason,
          type: 'full_day'
        });
      }
      const logDate = historyLogs?.find((l: any) => l.id === logId)?.date || getServerISO();
      const dateStr = new Date(logDate).toISOString().split('T')[0];
      return attendanceApi.regularize(logId, { 
        employeeId: myEmpId, 
        requestedCheckIn: checkInTime ? `${dateStr}T${checkInTime}:00` : null, 
        requestedCheckOut: checkOutTime ? `${dateStr}T${checkOutTime}:00` : null, 
        reason 
      });
    },
    onSuccess: () => {
      toastSuccess('Regularization request submitted successfully!');
      setSelectedLogId('');
      setRegularizeReason('');
      queryClient.invalidateQueries({ queryKey: ['attendance-history', myEmpId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-today-status', myEmpId] });
      handleTabChange('checkin');
    },
    onError: (err: any) => toastError(err.message || 'Failed to submit regularization'),
  });

  const handleRegularizeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLogId || !regularizeReason) {
      toastError('Please fill in all fields');
      return;
    }
    regularizeMutation.mutate({ logId: selectedLogId, reason: regularizeReason });
  };

  return (
    <div className="p-6 space-y-6">
      <PageHeader 
        title="Attendance & Check-in" 
        subtitle="Manage daily shifts, request attendance regularization, and track hours."
        icon={Fingerprint}
      />

      {/* Stats Summary Cards Removed - Now in dedicated View Attendance Page */}

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-[var(--surface-alt)] rounded-xl w-fit flex-wrap">
        {([
          ['checkin', 'Daily Check-in', Play],
          ['regularize', 'Regularization', RefreshCw]
        ] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => handleTabChange(key)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              tab === key ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6">
        {/* Check-in panel */}
        {tab === 'checkin' && (
          <div className="max-w-md mx-auto w-full space-y-4">
            {/* Live GPS Geofence Status Widget */}
            <div className={`rounded-2xl border p-4 flex items-center gap-4 transition-colors ${
              gpsLoading ? 'border-[var(--border)] bg-[var(--surface-alt)]' :
              gpsError ? 'border-red-500/30 bg-red-500/5' :
              isWithinGeofence === true ? 'border-emerald-500/30 bg-emerald-500/5' :
              isWithinGeofence === false ? 'border-amber-500/30 bg-amber-500/5' :
              'border-[var(--border)] bg-[var(--surface-alt)]'
            }`}>
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                gpsLoading ? 'bg-[var(--surface)] text-[var(--text-muted)]' :
                gpsError ? 'bg-red-500/10 text-red-400' :
                isWithinGeofence === true ? 'bg-emerald-500/10 text-emerald-500' :
                isWithinGeofence === false ? 'bg-amber-500/10 text-amber-500' :
                'bg-[var(--surface)] text-[var(--text-muted)]'
              }`}>
                {gpsLoading ? <Navigation size={18} className="animate-pulse" /> : <MapPin size={18} />}
              </div>
              <div className="flex-1 min-w-0">
                {gpsLoading && <p className="text-sm font-semibold text-[var(--text-muted)]">Detecting location...</p>}
                {gpsError && <>
                  <p className="text-sm font-bold text-red-400">Location Unavailable</p>
                  <p className="text-xs text-[var(--text-muted)] truncate">{gpsError}</p>
                </>}
                {!gpsLoading && !gpsError && isWithinGeofence === true && <>
                  <p className="text-sm font-bold text-emerald-500">Inside Geofence ✓</p>
                  <p className="text-xs text-[var(--text-muted)]">{Math.round(geoDistance!)}m from office ({geofenceRadius}m radius){gpsAccuracy != null ? ` · ±${gpsAccuracy}m GPS` : ''}</p>
                </>}
                {!gpsLoading && !gpsError && isWithinGeofence === false && <>
                  <p className="text-sm font-bold text-amber-500">Outside Geofence ⚠</p>
                  <p className="text-xs text-[var(--text-muted)]">{Math.round(geoDistance!)}m from office (max {geofenceRadius}m){gpsAccuracy != null ? ` · ±${gpsAccuracy}m GPS` : ''} — punch will be flagged</p>
                </>}
                {!gpsLoading && !gpsError && !isGeofenceConfigured && <>
                  <p className="text-sm font-semibold text-[var(--text-muted)]">Geofence not configured</p>
                  <p className="text-xs text-[var(--text-muted)]">Contact HR admin to set up office location</p>
                </>}
              </div>
              <button onClick={fetchGPS} className="p-2 rounded-lg hover:bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors" title="Refresh location">
                <RefreshCw size={14} />
              </button>
            </div>

            {/* Punch Card */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-6">
              {todayStatus && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3 space-y-2 text-left">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-[var(--text-primary)]">
                      {todayStatus.shiftName ?? 'No shift assigned'}
                    </p>
                    <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                      {todayStatus.shiftStartTime && todayStatus.shiftEndTime
                        ? `${fmt24To12(todayStatus.shiftStartTime)} – ${fmt24To12(todayStatus.shiftEndTime)}`
                        : '—'}
                    </span>
                  </div>
                  {todayStatus.todayWeeklyOffLabel && (
                    <p className="text-[11px] font-semibold text-emerald-500">Weekly Off · {todayStatus.todayWeeklyOffLabel} — working optional (earns Comp Off)</p>
                  )}
                  {isCheckedIn && liveRemaining != null && (
                    <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      {liveRemaining > 0
                        ? `Remaining: ${fmtShiftHM(liveRemaining)} of ${todayStatus.requiredMinutes != null ? fmtShiftHM(todayStatus.requiredMinutes) : 'shift'}`
                        : 'Shift duration complete'}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {todayStatus.lateStatus === 'LATE' && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-red-400">
                        Late by {fmtShiftHM(todayStatus.lateMinutes ?? 0)}
                      </span>
                    )}
                    {todayStatus.attendanceStatus && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--surface)] text-[var(--text-secondary)]">
                        {String(todayStatus.attendanceStatus).replace(/_/g, ' ')}
                      </span>
                    )}
                    {(todayStatus.extraMinutes ?? 0) > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-500">
                        Extra +{fmtShiftHM(todayStatus.extraMinutes)}
                      </span>
                    )}
                  </div>
                  {todayStatus.attendanceStatus === 'OFF_DAY_OR_INCOMPLETE' && todayStatus.checkOut && (
                    <button
                      onClick={() => handleTabChange('regularize')}
                      className="flex items-center gap-1 text-[11px] font-bold text-amber-400 hover:text-amber-300"
                    >
                      <AlertTriangle size={12} /> Shift marked incomplete — raise correction
                    </button>
                  )}
                </div>
              )}

              <div className="relative w-28 h-28 bg-indigo-500/10 rounded-full flex items-center justify-center mx-auto">
                <Fingerprint size={48} className={isCheckedIn ? 'text-green-400' : 'text-indigo-400'} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">{isCheckedIn ? 'You are Checked In' : 'Ready to Start Work?'}</h3>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  {isCheckedIn
                    ? `Shift started at ${activeLog?.checkIn ? fmtTime12(activeLog.checkIn) : '—'}`
                    : 'Check in to record your shift timings for today.'}
                </p>
              </div>
              {/* Mandatory live-camera check-in photo */}
              {!isCheckedIn && (
                <CheckInPhotoCapture
                  value={photoDataUrl}
                  onChange={setPhotoDataUrl}
                  required={todayStatus?.requireCheckInPhoto !== false}
                  geotagText={
                    gpsCoords
                      ? `GPS: ${gpsCoords.lat.toFixed(5)}, ${gpsCoords.lng.toFixed(5)}${gpsAccuracy != null ? ` (±${gpsAccuracy}m)` : ''}`
                      : undefined
                  }
                />
              )}

              <div>
                {isCheckedIn ? (
                  <button
                    onClick={() => setShowCheckout((v) => !v)}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-red-600 hover:bg-red-500 text-white rounded-xl text-sm font-medium transition-all shadow-lg shadow-red-500/20"
                  >
                    <Square size={16} /> {showCheckout ? 'Close Checkout' : 'Check Out Now'}
                  </button>
                ) : (
                  <button
                    onClick={() => checkInMutation.mutate()}
                    disabled={checkInMutation.isPending || (todayStatus?.requireCheckInPhoto !== false && !photoDataUrl)}
                    title={todayStatus?.requireCheckInPhoto !== false && !photoDataUrl ? 'Capture a live camera photo before checking in' : 'Check In Now'}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-medium transition-all shadow-lg shadow-indigo-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Play size={16} /> Check In Now
                  </button>
                )}
              </div>
            </div>

            {/* Checkout panel: daily work report + No-Work checkout */}
            {isCheckedIn && showCheckout && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <FileText size={15} className="text-indigo-500" /> Daily Work Report <span className="text-rose-500">*</span>
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1 mb-2">
                    Describe the work you completed today (required for normal checkout). It is stored with your checkout and visible to HR/Admin.
                  </p>
                  <textarea
                    rows={4}
                    value={reportContent}
                    onChange={(e) => setReportContent(e.target.value)}
                    placeholder="e.g. Completed onboarding docs for 3 candidates; reviewed payroll variance report; client follow-ups…"
                    className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 rounded-lg border border-[var(--border)] focus:outline-none resize-none"
                  />
                  <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2.5 text-[11px] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                        <Mail size={13} className={mailConfig?.isConnected ? 'text-emerald-500' : 'text-amber-500'} />
                        {mailConfig?.isConnected ? (
                          <span>
                            Will auto-email from <strong className="text-[var(--text-primary)]">{mailConfig.email}</strong> to{' '}
                            <strong className="text-[var(--text-primary)]">{mailConfig?.defaults?.to || 'hello@lordsandkingsagro.com'}</strong>
                          </span>
                        ) : (
                          <span>
                            Personal mail not connected — report saves to HRMS without auto-emailing.
                          </span>
                        )}
                      </div>
                      {!mailConfig?.isConnected && (
                        <button
                          type="button"
                          onClick={() => navigate('/my-profile')}
                          className="text-[11px] font-bold text-indigo-400 hover:underline cursor-pointer"
                        >
                          Connect Mail →
                        </button>
                      )}
                    </div>

                    {mailConfig?.isConnected && (
                      <div>
                        <label className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                          CC Recipients (editable, comma-separated)
                        </label>
                        <input
                          type="text"
                          value={ccEmails}
                          onChange={(e) => {
                            setCcTouched(true);
                            setCcEmails(e.target.value);
                          }}
                          placeholder="chidambaram.ms@gmail.com, mickyrocky@gmail.com"
                          className="w-full bg-[var(--surface)] text-xs text-[var(--text-primary)] px-2.5 py-1.5 rounded-lg border border-[var(--border)] focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    )}
                  </div>
                </div>
                <button
                  onClick={() =>
                    activeLog &&
                    checkOutMutation.mutate({
                      logId: activeLog.id,
                      report: reportContent,
                      cc: mailConfig?.isConnected ? ccEmails : undefined,
                    })
                  }
                  disabled={checkOutMutation.isPending || reportContent.trim().length < 3}
                  title={reportContent.trim().length < 3 ? 'Enter your daily work report before checking out' : 'Submit report and check out'}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-red-600 hover:bg-red-500 text-white rounded-xl text-sm font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Square size={16} /> {checkOutMutation.isPending ? 'Checking out…' : 'Submit Report & Check Out'}
                </button>

                <div className="border-t border-[var(--border)] pt-4 space-y-2">
                  <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Clock size={15} className="text-amber-500" /> No Work Checkout
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Use this only if you had no assigned work for the rest of the day. Available after 18:30; Admin and HR are notified.
                  </p>
                  <input
                    type="text"
                    value={noWorkReason}
                    onChange={(e) => setNoWorkReason(e.target.value)}
                    placeholder="Short reason (required)"
                    className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 rounded-lg border border-[var(--border)] focus:outline-none"
                  />
                  <button
                    onClick={() => activeLog && noWorkCheckoutMutation.mutate({ logId: activeLog.id, reason: noWorkReason })}
                    disabled={!isNoWorkAllowed || noWorkReason.trim().length < 3 || noWorkCheckoutMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-white rounded-xl text-sm font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                    title={isNoWorkAllowed ? 'Record a No Work checkout' : 'No Work checkout is allowed only after 6:30 PM'}
                  >
                    <AlertTriangle size={15} /> {isNoWorkAllowed ? 'No Work — Check Out' : 'No Work Checkout after 18:30'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}




        {/* Regularize */}
        {tab === 'regularize' && (
          <div className="max-w-xl mx-auto w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5">
            <h3 className="text-sm font-bold text-[var(--text-primary)] border-b border-[var(--border)] pb-3 flex items-center gap-2">
              <RefreshCw size={16} className="text-indigo-500" /> Attendance Regularization
            </h3>
            <form onSubmit={handleRegularizeSubmit} className="space-y-4">
              <div>
                <label className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Correction Type</label>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => setRegularizeType('full_day')}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                      regularizeType === 'full_day'
                        ? 'border-indigo-500/60 bg-indigo-500/10 text-indigo-400'
                        : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-muted)]'
                    }`}
                  >
                    Full-day Correction
                    <span className="block text-[9px] font-medium mt-0.5 opacity-70">I worked the full day</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegularizeType('regularization')}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                      regularizeType === 'regularization'
                        ? 'border-indigo-500/60 bg-indigo-500/10 text-indigo-400'
                        : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text-muted)]'
                    }`}
                  >
                    Time Change
                    <span className="block text-[9px] font-medium mt-0.5 opacity-70">Fix check-in / check-out times</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Select Date to Regularize</label>
                <select
                  value={selectedLogId}
                  onChange={(e) => setSelectedLogId(e.target.value)}
                  className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 mt-1 rounded-lg border border-[var(--border)] focus:outline-none"
                  required
                >
                  <option value="">Choose log entry...</option>
                  {historyLogs?.map((log: any) => (
                    <option key={log.id} value={log.id}>
                      {fmtDateShort(log.date)}
                      {log.attendanceStatus === 'OFF_DAY_OR_INCOMPLETE' ? ' (Incomplete)' : ''}
                      {' '}(In: {log.checkIn ? fmtTime12(log.checkIn) : 'Missed'})
                    </option>
                  ))}
                </select>
              </div>

              {regularizeType === 'regularization' && (
                <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">Actual Check-In Time</label>
                  <input type="time" value={checkInTime} onChange={e => setCheckInTime(e.target.value)}
                    placeholder={(() => { const l = historyLogs?.find((x: any) => x.id === selectedLogId); return l?.checkIn ? `Keep ${fmtTime12(l.checkIn)}` : 'Keep original'; })()}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-blue-500/50" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">Actual Check-Out Time</label>
                  <input type="time" value={checkOutTime} onChange={e => setCheckOutTime(e.target.value)}
                    placeholder={(() => { const l = historyLogs?.find((x: any) => x.id === selectedLogId); return l?.checkOut ? `Keep ${fmtTime12(l.checkOut)}` : 'Keep original'; })()}
                    className="w-full px-3 py-2 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-blue-500/50" />
                </div>
              </div>
              )}

              {regularizeType === 'full_day' && (
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl px-3 py-2.5">
                  Your original check-in/out punches will be preserved. HR will review and mark the day as full-day present.
                </p>
              )}

              <div>
                <label className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Reason for Regularization</label>
                <textarea
                  rows={4}
                  value={regularizeReason}
                  onChange={(e) => setRegularizeReason(e.target.value)}
                  placeholder="Explain why the regularization is required (e.g. client meeting, network issue, forgot check-in)..."
                  className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 mt-1 rounded-lg border border-[var(--border)] focus:outline-none resize-none"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={regularizeMutation.isPending}
                className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-medium transition-all shadow-lg shadow-indigo-500/20"
              >
                <Send size={15} /> Submit Request
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

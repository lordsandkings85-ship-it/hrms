import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Navigation, Play, RefreshCw } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { attendanceApi, attendanceApiExt } from '../../api/client';
import { useToast } from '../ui/ToastProvider';
import { CheckInPhotoCapture } from './CheckInPhotoCapture';

interface CheckInDialogProps {
  open: boolean;
  onClose: () => void;
  employeeId?: string;
  todayStatus?: any;
  onSuccess?: () => void;
}

function calcDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Shared check-in dialog used on Employee Dashboard and Daily Attendance.
 * Captures GPS coordinates/accuracy and optional/policy-required check-in photo.
 */
export function CheckInDialog({
  open,
  onClose,
  employeeId,
  todayStatus,
  onSuccess,
}: CheckInDialogProps) {
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();

  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);

  const fetchGPS = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsError('Geolocation not supported');
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsAccuracy(Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null);
        setGpsLoading(false);
      },
      (err) => {
        setGpsError(err.message || 'Location access denied');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, []);

  useEffect(() => {
    if (open) {
      fetchGPS();
    } else {
      setPhotoDataUrl(null);
    }
  }, [open, fetchGPS]);

  const { data: geofenceConfig } = useQuery({
    queryKey: ['geofence-config', employeeId],
    queryFn: () => attendanceApiExt.getGeofence(employeeId || undefined),
    enabled: open && !!employeeId,
  });

  const geofenceRadius = geofenceConfig?.geofenceRadius ?? 500;
  const isGeofenceConfigured = !!(geofenceConfig?.geofenceLat && geofenceConfig?.geofenceLng);
  const geoDistance =
    gpsCoords && isGeofenceConfigured
      ? calcDistance(gpsCoords.lat, gpsCoords.lng, geofenceConfig.geofenceLat, geofenceConfig.geofenceLng)
      : null;
  const isWithinGeofence = geoDistance !== null ? geoDistance <= geofenceRadius : null;

  const checkInMutation = useMutation({
    mutationFn: () => {
      if (!employeeId) throw new Error('Employee record not found');
      return attendanceApi.checkIn({
        employeeId,
        method: 'WEB',
        ...(gpsCoords ? { lat: gpsCoords.lat, lng: gpsCoords.lng } : {}),
        ...(gpsAccuracy != null ? { locationAccuracy: gpsAccuracy } : {}),
        ...(photoDataUrl ? { photoUrl: photoDataUrl } : {}),
      });
    },
    onSuccess: () => {
      if (employeeId) {
        queryClient.invalidateQueries({ queryKey: ['attendance', employeeId] });
        queryClient.invalidateQueries({ queryKey: ['attendance-today', employeeId] });
        queryClient.invalidateQueries({ queryKey: ['attendance-history', employeeId] });
        queryClient.invalidateQueries({ queryKey: ['attendance-summary', employeeId] });
        queryClient.invalidateQueries({ queryKey: ['attendance-summary-dash', employeeId] });
        queryClient.invalidateQueries({ queryKey: ['attendance-today-status', employeeId] });
      }
      queryClient.invalidateQueries({ queryKey: ['attendance-today'] });
      setPhotoDataUrl(null);
      toastSuccess('Successfully Checked In');
      onSuccess?.();
      onClose();
    },
    onError: (err: any) => toastError(err?.message || 'Failed to check in'),
  });

  const photoRequired = todayStatus?.requireCheckInPhoto !== false;
  const gpsRequired = !!todayStatus?.requireGps;
  const canSubmit =
    !checkInMutation.isPending &&
    (!photoRequired || !!photoDataUrl) &&
    (!gpsRequired || !!gpsCoords);

  const geotagText = gpsCoords
    ? `GPS: ${gpsCoords.lat.toFixed(5)}, ${gpsCoords.lng.toFixed(5)}${gpsAccuracy != null ? ` (±${gpsAccuracy}m)` : ''}`
    : 'GPS location not acquired yet';

  return (
    <Modal open={open} onClose={onClose} title="Check In (Photo & GPS)" size="md">
      <div className="space-y-4">
        <div
          className={`rounded-xl border p-3.5 flex items-center gap-3 ${
            gpsLoading
              ? 'border-[var(--border)] bg-[var(--surface-alt)]'
              : gpsError
                ? 'border-red-500/30 bg-red-500/5'
                : isWithinGeofence === true
                  ? 'border-emerald-500/30 bg-emerald-500/5'
                  : isWithinGeofence === false
                    ? 'border-amber-500/30 bg-amber-500/5'
                    : 'border-[var(--border)] bg-[var(--surface-alt)]'
          }`}
        >
          <div className="w-9 h-9 rounded-lg bg-[var(--surface)] flex items-center justify-center shrink-0 text-[var(--text-muted)]">
            {gpsLoading ? <Navigation size={16} className="animate-pulse" /> : <MapPin size={16} />}
          </div>
          <div className="flex-1 min-w-0">
            {gpsLoading && <p className="text-xs font-semibold text-[var(--text-muted)]">Detecting GPS location…</p>}
            {gpsError && (
              <>
                <p className="text-xs font-bold text-red-500">Location Unavailable</p>
                <p className="text-[11px] text-[var(--text-muted)] truncate">{gpsError}</p>
              </>
            )}
            {!gpsLoading && !gpsError && isWithinGeofence === true && (
              <>
                <p className="text-xs font-bold text-emerald-500">Inside Geofence</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {Math.round(geoDistance!)}m from office ({geofenceRadius}m limit)
                  {gpsAccuracy != null ? ` · ±${gpsAccuracy}m` : ''}
                </p>
              </>
            )}
            {!gpsLoading && !gpsError && isWithinGeofence === false && (
              <>
                <p className="text-xs font-bold text-amber-500">Outside Geofence</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {Math.round(geoDistance!)}m from office (limit {geofenceRadius}m)
                </p>
              </>
            )}
            {!gpsLoading && !gpsError && !isGeofenceConfigured && (
              <>
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  {gpsCoords ? 'GPS Ready' : 'Geofence not configured'}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">{geotagText}</p>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={fetchGPS}
            className="p-2 rounded-lg hover:bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Refresh location"
          >
            <RefreshCw size={14} />
          </button>
        </div>

        <CheckInPhotoCapture
          value={photoDataUrl}
          onChange={setPhotoDataUrl}
          required={photoRequired}
          geotagText={geotagText}
        />

        <button
          type="button"
          onClick={() => checkInMutation.mutate()}
          disabled={!canSubmit}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Play size={15} /> {checkInMutation.isPending ? 'Checking in…' : 'Confirm Check In'}
        </button>
      </div>
    </Modal>
  );
}

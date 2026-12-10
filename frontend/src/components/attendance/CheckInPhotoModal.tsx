import { Camera, MapPin } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { fmtDateCompact, fmtTime12 } from '../../utils/formatDate';

interface CheckInPhotoButtonProps {
  log: any;
  onSelect: (log: any) => void;
}

/** Compact check-in photo thumbnail trigger used in attendance tables/ledgers. */
export function CheckInPhotoButton({ log, onSelect }: CheckInPhotoButtonProps) {
  if (!log?.checkInPhotoUrl) {
    return <span className="text-xs text-slate-400">--</span>;
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(log);
      }}
      title="View check-in photo & GPS"
      className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded-lg border border-indigo-500/20 bg-indigo-500/5 hover:bg-indigo-500/15 transition-colors"
    >
      <img
        src={log.checkInPhotoUrl}
        alt="Check-in"
        className="w-7 h-7 rounded object-cover border border-[var(--border)] shrink-0"
      />
      <Camera size={12} className="text-indigo-500" />
    </button>
  );
}

interface CheckInPhotoModalProps {
  log: any | null;
  onClose: () => void;
  employeeLabel?: string;
}

/** Modal previewing a check-in camera photo alongside capture timestamp and GPS metadata. */
export function CheckInPhotoModal({ log, onClose, employeeLabel }: CheckInPhotoModalProps) {
  const titleName = log?.employee
    ? `${log.employee.firstName || ''} ${log.employee.lastName || ''}`.trim() +
      (log.employee.employeeCode ? ` (${log.employee.employeeCode})` : '')
    : employeeLabel;

  return (
    <Modal open={!!log} onClose={onClose} title="Check-In Photo & Location" size="md">
      {log && (
        <div className="space-y-3 text-xs">
          {titleName && (
            <div className="font-bold text-sm text-[var(--text-primary)]">{titleName}</div>
          )}
          <div className="text-[11px] text-[var(--text-muted)]">
            {log.date ? fmtDateCompact(log.date) : '--'}
            {log.checkIn ? ` · Check-in: ${fmtTime12(log.checkIn)}` : ''}
          </div>
          {log.checkInPhotoUrl ? (
            <img
              src={log.checkInPhotoUrl}
              alt="Check-in capture"
              className="max-h-80 w-full rounded-xl border border-[var(--border)] object-contain bg-black/5"
            />
          ) : (
            <div className="p-6 text-center rounded-xl border border-dashed border-[var(--border)] text-[var(--text-muted)]">
              No check-in photo recorded for this day.
            </div>
          )}
          {(log.latitude != null || log.distanceMeters != null || log.locationAccuracy != null) && (
            <div className="text-[11px] text-[var(--text-muted)] space-y-1 pt-1">
              {log.latitude != null && log.longitude != null && (
                <div className="flex items-center gap-1.5">
                  <MapPin size={12} className="text-blue-500 shrink-0" />
                  <span>
                    GPS: {Number(log.latitude).toFixed(6)}, {Number(log.longitude).toFixed(6)}
                  </span>
                </div>
              )}
              {log.distanceMeters != null && (
                <div>
                  Distance from geofence: {Math.round(log.distanceMeters)}m
                  {log.isWithinGeofence === true
                    ? ' (In-zone)'
                    : log.isWithinGeofence === false
                      ? ' (Out-zone)'
                      : ''}
                </div>
              )}
              {log.locationAccuracy != null && (
                <div>GPS accuracy: ±{Math.round(log.locationAccuracy)}m</div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

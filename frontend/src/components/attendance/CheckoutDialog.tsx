import { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileText, Square, Clock, AlertTriangle } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { attendanceApi } from '../../api/client';
import { useToast } from '../ui/ToastProvider';
import { getServerNow } from '../../utils/serverTime';

interface CheckoutDialogProps {
  open: boolean;
  onClose: () => void;
  logId?: string | null;
  employeeId?: string;
  todayStatus?: any;
  onSuccess?: () => void;
}

/**
 * Shared checkout dialog used across Employee Dashboard and Daily Attendance.
 * Captures the employee's daily work report on normal checkout and exposes the
 * mandatory-18:30-cutoff "No Work" checkout option.
 */
export function CheckoutDialog({
  open,
  onClose,
  logId,
  employeeId,
  todayStatus,
  onSuccess,
}: CheckoutDialogProps) {
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();
  const [reportContent, setReportContent] = useState('');
  const [noWorkReason, setNoWorkReason] = useState('');
  const [nowTick, setNowTick] = useState(() => getServerNow());

  useEffect(() => {
    if (!open) return;
    setNowTick(getServerNow());
    if (todayStatus?.todayReport?.content && !reportContent) {
      setReportContent(todayStatus.todayReport.content);
    }
    const timer = setInterval(() => setNowTick(getServerNow()), 30_000);
    return () => clearInterval(timer);
  }, [open, todayStatus?.todayReport?.content]);

  const currentMinutes = nowTick.getHours() * 60 + nowTick.getMinutes();
  const isNoWorkAllowed =
    typeof todayStatus?.noWorkAllowed === 'boolean'
      ? todayStatus.noWorkAllowed || currentMinutes >= 18 * 60 + 30
      : currentMinutes >= 18 * 60 + 30;

  const invalidateAll = () => {
    if (employeeId) {
      queryClient.invalidateQueries({ queryKey: ['attendance', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-today', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-history', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-summary', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-summary-dash', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['attendance-today-status', employeeId] });
      queryClient.invalidateQueries({ queryKey: ['my-daily-work-reports', employeeId] });
    }
    queryClient.invalidateQueries({ queryKey: ['attendance-today'] });
    onSuccess?.();
  };

  const checkOutMutation = useMutation({
    mutationFn: () => {
      if (!logId) throw new Error('No active check-in session found');
      return attendanceApi.checkOut(logId, { reportContent: reportContent.trim() });
    },
    onSuccess: () => {
      invalidateAll();
      setReportContent('');
      onClose();
      toastSuccess('Checked out — daily work report saved');
    },
    onError: (err: any) => toastError(err?.message || 'Failed to check out'),
  });

  const noWorkMutation = useMutation({
    mutationFn: () => {
      if (!logId) throw new Error('No active check-in session found');
      return attendanceApi.checkOutNoWork(logId, noWorkReason.trim());
    },
    onSuccess: () => {
      invalidateAll();
      setNoWorkReason('');
      onClose();
      toastSuccess('No Work checkout recorded. Admin & HR have been notified.');
    },
    onError: (err: any) => toastError(err?.message || 'No Work checkout failed'),
  });

  const canSubmitNormal = reportContent.trim().length >= 3 && !checkOutMutation.isPending;

  return (
    <Modal open={open} onClose={onClose} title="Check Out & Daily Work Report" size="md">
      <div className="space-y-5">
        <div>
          <label className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5 mb-1">
            <FileText size={14} className="text-indigo-500" /> Daily Work Report
            <span className="text-rose-500">*</span>
          </label>
          <p className="text-[11px] text-[var(--text-muted)] mb-2">
            Summarize what you worked on today. It is saved with your checkout and visible on your Daily Report table and to Admin/HR.
          </p>
          <textarea
            rows={4}
            value={reportContent}
            onChange={(e) => setReportContent(e.target.value)}
            placeholder="e.g. Completed payroll review, fixed attendance export bug, updated client tracker..."
            className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 rounded-lg border border-[var(--border)] focus:outline-none focus:border-indigo-500 resize-none"
          />
          {reportContent.trim().length > 0 && reportContent.trim().length < 3 && (
            <p className="text-[11px] text-amber-500 mt-1">Please write at least 3 characters.</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => checkOutMutation.mutate()}
          disabled={!canSubmitNormal || !logId}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl text-sm font-semibold transition-all disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Square size={15} /> {checkOutMutation.isPending ? 'Checking out…' : 'Submit Report & Check Out'}
        </button>

        <div className="border-t border-[var(--border)] pt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Clock size={14} className="text-amber-500" /> No Work – Check Out
            </h4>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              isNoWorkAllowed ? 'bg-amber-500/15 text-amber-500' : 'bg-slate-500/10 text-[var(--text-muted)]'
            }`}>
              {isNoWorkAllowed ? 'Available now' : 'Cutoff: 6:30 PM'}
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            If you have no further work assigned, you may leave after 6:30 PM (18:30). Admin and HR will be notified automatically.
          </p>
          <input
            type="text"
            value={noWorkReason}
            onChange={(e) => setNoWorkReason(e.target.value)}
            placeholder="Short reason (min 3 characters)"
            className="w-full bg-[var(--surface-alt)] text-sm text-[var(--text-primary)] px-3 py-2 rounded-lg border border-[var(--border)] focus:outline-none focus:border-amber-500"
          />
          <button
            type="button"
            onClick={() => noWorkMutation.mutate()}
            disabled={!isNoWorkAllowed || noWorkReason.trim().length < 3 || noWorkMutation.isPending || !logId}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-white rounded-xl text-sm font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <AlertTriangle size={15} />
            {noWorkMutation.isPending
              ? 'Recording…'
              : isNoWorkAllowed
                ? 'No Work — Check Out'
                : 'No Work Checkout after 6:30 PM'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

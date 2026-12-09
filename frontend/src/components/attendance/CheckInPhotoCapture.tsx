import { useEffect, useRef, useState } from 'react';
import { Camera, Upload, X, Video, Check } from 'lucide-react';
import { compressPhoto } from '../../utils/imageCompressor';
import { useToast } from '../ui/ToastProvider';

interface CheckInPhotoCaptureProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  required?: boolean;
  geotagText?: string;
}

/**
 * Reusable check-in photo widget supporting both live webcam/camera capture
 * (via getUserMedia) and image file upload (with client-side JPEG compression).
 */
export function CheckInPhotoCapture({
  value,
  onChange,
  required = false,
  geotagText,
}: CheckInPhotoCaptureProps) {
  const { error: toastError } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraOpen]);

  const openCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera is unavailable in this browser; please upload a photo instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch (err: any) {
      setCameraError(err?.message || 'Camera permission denied or no camera detected.');
    }
  };

  const captureFromVideo = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      toastError('Camera is still initializing, please try again.');
      return;
    }
    const maxDim = 640;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > maxDim || h > maxDim) {
      if (w > h) {
        h = Math.round((h * maxDim) / w);
        w = maxDim;
      } else {
        w = Math.round((w * maxDim) / h);
        h = maxDim;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
    onChange(dataUrl);
    stopCamera();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await compressPhoto(file, 640, 0.72);
      onChange(dataUrl || null);
      stopCamera();
    } catch {
      toastError('Could not read the selected image.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-left space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
          <Camera size={13} /> Check-in Photo {required ? <span className="text-rose-500">*</span> : '(optional)'}
        </p>
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-[10px] font-bold text-rose-500 hover:text-rose-400 flex items-center gap-1"
          >
            <X size={11} /> Remove
          </button>
        )}
      </div>

      {value ? (
        <div className="flex items-center gap-3">
          <img
            src={value}
            alt="Check-in preview"
            className="w-16 h-16 rounded-lg object-cover border border-[var(--border)] shrink-0"
          />
          <div className="text-[11px] text-[var(--text-muted)] space-y-0.5 min-w-0">
            <p className="font-semibold text-emerald-500">Photo ready for check-in</p>
            {geotagText && <p className="truncate">{geotagText}</p>}
          </div>
        </div>
      ) : cameraOpen ? (
        <div className="space-y-2">
          <div className="relative rounded-lg overflow-hidden bg-black border border-[var(--border)]">
            <video ref={videoRef} autoPlay playsInline muted className="w-full max-h-52 object-cover" />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={captureFromVideo}
              className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Check size={14} /> Capture Photo
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="px-3 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={openCamera}
            disabled={busy}
            className="flex items-center justify-center gap-1.5 py-2 border border-dashed border-[var(--border)] rounded-lg text-xs font-semibold text-[var(--text-muted)] hover:border-indigo-500/50 hover:text-indigo-500 transition-colors disabled:opacity-50"
          >
            <Video size={14} /> Use Camera
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="flex items-center justify-center gap-1.5 py-2 border border-dashed border-[var(--border)] rounded-lg text-xs font-semibold text-[var(--text-muted)] hover:border-indigo-500/50 hover:text-indigo-500 transition-colors disabled:opacity-50"
          >
            <Upload size={14} /> {busy ? 'Processing…' : 'Upload Image'}
          </button>
        </div>
      )}

      {cameraError && (
        <p className="text-[11px] text-amber-500">{cameraError}</p>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Camera, X, Video, Check } from 'lucide-react';
import { useToast } from '../ui/ToastProvider';

interface CheckInPhotoCaptureProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  required?: boolean;
  geotagText?: string;
}

/**
 * Call getUserMedia with a bounded timeout so a wedged Windows camera driver
 * does not hang the UI indefinitely; stop any stream that resolves after timeout.
 */
function getUserMediaWithTimeout(
  constraints: MediaStreamConstraints,
  timeoutMs = 7000,
): Promise<MediaStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      const err: any = new Error('Timeout starting video source');
      err.name = 'AbortError';
      reject(err);
    }, timeoutMs);

    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((stream) => {
        window.clearTimeout(timer);
        if (settled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        settled = true;
        resolve(stream);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(err);
      });
  });
}

/**
 * Acquire a webcam MediaStream with fallback from compact 640x480@15fps
 * constraints to generic `{ video: true }` and finally alternate videoinput
 * devices (avoids Windows Chrome/Electron "Timeout starting video source"
 * when a default IR/virtual camera stalls).
 */
async function acquireCameraStream(preferredDeviceId?: string): Promise<MediaStream> {
  if (preferredDeviceId) {
    try {
      return await getUserMediaWithTimeout({
        video: { deviceId: { exact: preferredDeviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
    } catch (err: any) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') throw err;
      return await getUserMediaWithTimeout({
        video: { deviceId: { exact: preferredDeviceId } },
        audio: false,
      });
    }
  }

  const attempts: MediaStreamConstraints[] = [
    { video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } }, audio: false },
    { video: true, audio: false },
  ];

  let lastError: any = null;
  for (const constraints of attempts) {
    try {
      return await getUserMediaWithTimeout(constraints);
    } catch (err: any) {
      lastError = err;
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        throw err;
      }
    }
  }

  // Fallback across alternate physical/USB cameras if the default camera timed out.
  if (navigator.mediaDevices.enumerateDevices) {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const cams = all.filter((d) => d.kind === 'videoinput' && d.deviceId);
    // Try secondary cameras first since device 0 already timed out above.
    const ordered = cams.length > 1 ? [...cams.slice(1), cams[0]] : [];
    for (const cam of ordered) {
      try {
        return await getUserMediaWithTimeout({
          video: { deviceId: { exact: cam.deviceId } },
          audio: false,
        });
      } catch (err: any) {
        lastError = err;
      }
    }
  }

  throw lastError;
}

/**
 * Mandatory live-camera photo capture widget for check-in.
 * Uses navigator.mediaDevices.getUserMedia so employees capture a live
 * camera photo directly (file uploads are intentionally disabled).
 */
export function CheckInPhotoCapture({
  value,
  onChange,
  required = true,
  geotagText,
}: CheckInPhotoCaptureProps) {
  const { error: toastError } = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const refreshCameraList = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const videoDevices = list.filter((d) => d.kind === 'videoinput' && d.deviceId);
    setCameras(videoDevices);
  };

  useEffect(() => {
    void refreshCameraList();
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

  const openCamera = async (deviceId?: string) => {
    if (startingCamera) return;
    setCameraError(null);
    stopCamera();

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera is unavailable in this browser. Please allow camera access on HTTPS or localhost.');
      return;
    }

    setStartingCamera(true);
    try {
      const stream = await acquireCameraStream(deviceId || undefined);
      streamRef.current = stream;
      const activeTrack = stream.getVideoTracks()[0];
      const activeDeviceId = activeTrack?.getSettings?.().deviceId;
      if (activeDeviceId) setSelectedDeviceId(activeDeviceId);
      setCameraOpen(true);
      await refreshCameraList();
    } catch (err: any) {
      await refreshCameraList();
      const raw = err?.message || '';
      if (/timeout starting video source/i.test(raw) || err?.name === 'AbortError' || err?.name === 'NotReadableError') {
        setCameraError(
          'Camera timed out ("Timeout starting video source"). Close any app using the webcam (Zoom, Teams, Windows Camera), ensure Windows Settings → Privacy & security → Camera allows desktop/browser access, or select another camera.',
        );
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        setCameraError('No working webcam detected on this device. Connect/enable a camera and retry.');
      } else {
        setCameraError(raw || 'Camera permission denied or no camera detected.');
      }
    } finally {
      setStartingCamera(false);
    }
  };

  const captureFromVideo = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      toastError('Camera is still initializing, please try again.');
      return;
    }
    const maxDim = 560;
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
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, w, h);
    let dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    if (dataUrl.length > 150_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.55);
    }
    onChange(dataUrl);
    stopCamera();
  };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-left space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
          <Camera size={13} /> Live Camera Photo {required ? <span className="text-rose-500">* (Required)</span> : '(optional)'}
        </p>
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-[10px] font-bold text-rose-500 hover:text-rose-400 flex items-center gap-1"
          >
            <X size={11} /> Retake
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
            <p className="font-semibold text-emerald-500">Live camera photo captured</p>
            {geotagText && <p className="truncate">{geotagText}</p>}
          </div>
        </div>
      ) : cameraOpen ? (
        <div className="space-y-2">
          {cameras.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedDeviceId(nextId);
                void openCamera(nextId);
              }}
              className="w-full bg-[var(--surface)] text-xs text-[var(--text-primary)] px-2.5 py-1.5 rounded-lg border border-[var(--border)] focus:outline-none"
            >
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          <div className="relative rounded-lg overflow-hidden bg-black border border-[var(--border)]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={() => void videoRef.current?.play().catch(() => {})}
              className="w-full max-h-52 object-cover -scale-x-100"
            />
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
        <div className="space-y-2">
          {cameras.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="w-full bg-[var(--surface)] text-xs text-[var(--text-primary)] px-2.5 py-1.5 rounded-lg border border-[var(--border)] focus:outline-none"
            >
              <option value="">Auto-detect camera</option>
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={startingCamera}
            onClick={() => void openCamera(selectedDeviceId || undefined)}
            className="w-full flex items-center justify-center gap-2 py-2.5 border border-dashed border-[var(--border)] rounded-lg text-xs font-semibold text-[var(--text-muted)] hover:border-indigo-500/50 hover:text-indigo-500 transition-colors disabled:opacity-50"
          >
            <Video size={14} /> {startingCamera ? 'Starting camera…' : 'Open Camera to Capture Photo'}
          </button>
        </div>
      )}

      {cameraError && (
        <p className="text-[11px] text-amber-500">{cameraError}</p>
      )}
    </div>
  );
}

export interface GeoAcquireResult {
  coords: { lat: number; lng: number } | null;
  accuracy: number | null;
  error: string | null;
  permissionDenied?: boolean;
}

function getCurrentPositionPromise(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject({ code: 2, message: 'Geolocation not supported in this browser.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

/**
 * Acquire device GPS coordinates using progressive fallbacks:
 * 1. Browser high-accuracy GPS/Wi-Fi
 * 2. Browser standard/cached position (avoids "Failed to query location from network service" when high-accuracy fails)
 * 3. Desktop OS geolocation bridge (when running inside Electron)
 */
export async function acquireBestLocation(): Promise<GeoAcquireResult> {
  if (!navigator.geolocation && !window.electronAPI?.getLocation) {
    return { coords: null, accuracy: null, error: 'Geolocation not supported' };
  }

  let lastError: any = null;

  if (navigator.geolocation) {
    try {
      const pos = await getCurrentPositionPromise({
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 30_000,
      });
      return {
        coords: { lat: pos.coords.latitude, lng: pos.coords.longitude },
        accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
        error: null,
      };
    } catch (err: any) {
      lastError = err;
      if (err?.code === 1) {
        return {
          coords: null,
          accuracy: null,
          error: err.message || 'Location permission denied',
          permissionDenied: true,
        };
      }
    }

    try {
      const pos = await getCurrentPositionPromise({
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 300_000,
      });
      return {
        coords: { lat: pos.coords.latitude, lng: pos.coords.longitude },
        accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
        error: null,
      };
    } catch (err: any) {
      lastError = err;
      if (err?.code === 1) {
        return {
          coords: null,
          accuracy: null,
          error: err.message || 'Location permission denied',
          permissionDenied: true,
        };
      }
    }
  }

  if (window.electronAPI?.getLocation) {
    try {
      const nativeLoc = await window.electronAPI.getLocation();
      if (
        nativeLoc &&
        Number.isFinite(nativeLoc.lat) &&
        Number.isFinite(nativeLoc.lng)
      ) {
        return {
          coords: { lat: nativeLoc.lat, lng: nativeLoc.lng },
          accuracy: nativeLoc.accuracy != null && Number.isFinite(nativeLoc.accuracy)
            ? Math.round(nativeLoc.accuracy)
            : null,
          error: null,
        };
      }
    } catch {
      // Fall through to browser error message below.
    }
  }

  const rawMsg = lastError?.message || 'Location unavailable';
  if (/network service/i.test(rawMsg)) {
    return {
      coords: null,
      accuracy: null,
      error: 'Location service unavailable on this network/device. Enable Windows Location Services or retry.',
    };
  }
  return { coords: null, accuracy: null, error: rawMsg };
}

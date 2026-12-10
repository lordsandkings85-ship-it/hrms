import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_KEY = 'hrms.chunkReloadAt';
const RELOAD_COOLDOWN_MS = 15_000;

/** Detects browser dynamic-import / stale hashed asset failures after a deploy. */
export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('Loading chunk') ||
    msg.includes('Loading CSS chunk')
  );
}

/**
 * Wraps React.lazy to automatically reload the page once when a new deployment
 * replaces old hashed JS chunks while an older tab is still open.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await importer();
      try {
        sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      } catch {
        /* ignore */
      }
      return mod;
    } catch (error) {
      if (typeof window !== 'undefined' && isChunkLoadError(error)) {
        let lastReload = 0;
        try {
          lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        } catch {
          lastReload = 0;
        }
        if (!lastReload || Date.now() - lastReload > RELOAD_COOLDOWN_MS) {
          try {
            sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          } catch {
            /* ignore */
          }
          window.location.reload();
          // Keep Suspense active while the browser navigates to the fresh index.html
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw error;
    }
  });
}

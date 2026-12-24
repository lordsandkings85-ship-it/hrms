import { autoUpdater, UpdateInfo } from 'electron-updater';
import type { ProgressInfo } from 'electron-updater';
import { BrowserWindow, app, shell } from 'electron';
import log from 'electron-log';

let mainWindow: BrowserWindow | null = null;
let updateCheckInterval: ReturnType<typeof setInterval> | null = null;

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

const OFFLINE_MESSAGE = 'Unable to check for updates. Check your internet connection and try again.';

function sendToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload ?? {});
  }
}

export function initAutoUpdater(win: BrowserWindow): void {
  mainWindow = win;

  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // Hardening: never accept a downgrade or a pre-release channel, and never
  // fall back to the legacy web installer. electron-updater verifies the
  // SHA-512 checksum from latest.yml before installing; once a code-signing
  // certificate is configured (win.publisherName), the Authenticode publisher
  // is verified by the updater as well.
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableWebInstaller = true;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.forceDevUpdateConfig = false;

  autoUpdater.on('checking-for-update', () => {
    log.info('Checking for updates...');
    sendToRenderer('updater:checking');
  });

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    log.info(`Update available: ${info.version}`);
    sendToRenderer('updater:available', {
      version: info.version,
      releaseNotes: info.releaseNotes,
    });
  });

  autoUpdater.on('update-not-available', () => {
    log.info('No update available.');
    sendToRenderer('updater:not-available');
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    log.info(`Download progress: ${progress.percent.toFixed(1)}%`);
    sendToRenderer('updater:progress', {
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    log.info(`Update downloaded: ${info.version}`);
    sendToRenderer('updater:downloaded', {
      version: info.version,
    });
  });

  autoUpdater.on('error', (error) => {
    log.error('Auto-updater error:', error);
    const message =
      typeof error === 'string'
        ? error
        : error?.message ?? 'An unknown update error occurred.';
    const offline = /network|connection|timed ?out|ECONN|offline|failed to fetch/i.test(message);
    const isMacSigning = process.platform === 'darwin' && /code sign|signature|signing|identity|zip/i.test(message);
    sendToRenderer('updater:error', {
      message: isMacSigning
        ? 'A new macOS version is available on GitHub Releases. Please download the latest DMG.'
        : offline
          ? OFFLINE_MESSAGE
          : `Update failed: ${message}`,
      offline,
    });
  });

  if (!app.isPackaged) return;

  app.whenReady().then(() => {
    const initialTimer = setTimeout(() => {
      autoUpdater.checkForUpdates().catch((err) => {
        log.warn('Initial update check failed:', err.message);
      });
    }, 10_000);
    initialTimer.unref?.();

    updateCheckInterval = setInterval(() => {
      autoUpdater.checkForUpdates().catch((err) => {
        log.warn('Periodic update check failed:', err.message);
      });
    }, CHECK_INTERVAL_MS);
    updateCheckInterval.unref?.();
  });

  app.on('before-quit', () => {
    if (updateCheckInterval) {
      clearInterval(updateCheckInterval);
      updateCheckInterval = null;
    }
  });
}

export function checkForUpdatesNow(): void {
  if (!app.isPackaged) {
    sendToRenderer('updater:not-available');
    return;
  }
  autoUpdater.checkForUpdates().catch((err) => {
    const message = err?.message ?? 'Unable to check for updates.';
    log.warn('Manual update check failed:', message);
    sendToRenderer('updater:error', {
      message: `Update check failed: ${message}`,
      offline: /network|connection|timed ?out|ECONN|offline|failed to fetch/i.test(message),
    });
  });
}

export function downloadUpdateNow(): void {
  if (!app.isPackaged) {
    sendToRenderer('updater:error', {
      message: 'Update downloads are only available in packaged desktop builds.',
      offline: false,
    });
    return;
  }
  autoUpdater.downloadUpdate().catch((err) => {
    const message = err?.message ?? 'Unable to download update.';
    log.warn('Update download failed:', message);
    sendToRenderer('updater:error', {
      message: `Download failed: ${message}`,
      offline: /network|connection|timed ?out|ECONN|offline|failed to fetch/i.test(message),
    });
  });
}

export function installUpdate(): void {
  if (process.platform === 'darwin') {
    // Unsigned macOS builds cannot use Squirrel.Mac to self-replace in place.
    // Open the latest release download page so the user can download the DMG.
    shell.openExternal('https://github.com/lordsandkings85-ship-it/hrms/releases/latest');
    return;
  }
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
}
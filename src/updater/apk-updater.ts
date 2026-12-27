/**
 * Self-update loop for the kiosk APK (3 Regina).
 *
 * The tablet polls GET /api/kiosk/apk-version every APK_POLL_MS, compares
 * the server-advertised versionCode against the installed one, and if a
 * newer build is available asks the native ApkUpdaterPlugin to download +
 * verify + install it. With the app provisioned as Device Owner (task #272,
 * KioskDeviceAdminReceiver), the install completes silently; without DO
 * the user sees the ordinary system install-confirm dialog.
 *
 * Mounted from KioskApp.tsx so polling runs exactly when the kiosk route is
 * active — it's a no-op anywhere else (canPrintDirect() stands in for
 * "we're running as the native APK on the kiosk tablet").
 */
import { registerPlugin, Capacitor } from '@capacitor/core';
import { API_BASE } from '../api';
import { canPrintDirect } from '../kiosk/label-print';

interface ApkUpdaterPlugin {
  getInstalledVersion(): Promise<{ versionCode: number; versionName: string; packageName: string }>;
  checkAndInstall(options: { url: string; versionCode: number; sha256?: string }): Promise<{
    updated: boolean;
    reason?: string;
    installed?: number;
    available?: number;
    note?: string;
  }>;
}
const ApkUpdater = registerPlugin<ApkUpdaterPlugin>('ApkUpdater');

interface LatestInfo {
  versionCode: number;
  versionName?: string;
  url: string;
  sha256?: string;
}

const APK_POLL_MS = 2 * 60 * 60 * 1000;
const APK_FIRST_DELAY_MS = 30_000;

let busy = false;

async function checkOnce(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const base = API_BASE.replace(/\/$/, '');
    const r = await fetch(`${base}/api/kiosk/apk-version`, { cache: 'no-store' });
    if (!r.ok) return;
    const payload: any = await r.json().catch(() => null);
    const latest: LatestInfo | null = payload?.data ?? payload ?? null;
    if (!latest || !latest.url || typeof latest.versionCode !== 'number') return;

    const installed = await ApkUpdater.getInstalledVersion().catch(() => null);
    if (!installed) return;
    if (latest.versionCode <= installed.versionCode) return;

    await ApkUpdater.checkAndInstall({
      url: latest.url,
      versionCode: latest.versionCode,
      sha256: latest.sha256,
    });
  } catch {
    // network blip, bad JSON, native hiccup — swallow and retry next tick
  } finally {
    busy = false;
  }
}

/**
 * Start the self-update loop. Returns a stop fn. No-op anywhere other than
 * the native kiosk APK (canPrintDirect() is our existing "running on the
 * kiosk tablet" guard — it's true only on Android with the native plugins
 * loaded, which is exactly where the updater belongs).
 */
export function startApkUpdater(): () => void {
  if (Capacitor.getPlatform() !== 'android') return () => {};
  if (!canPrintDirect()) return () => {};
  let stopped = false;
  const first = window.setTimeout(() => {
    if (!stopped) void checkOnce();
  }, APK_FIRST_DELAY_MS);
  const id = window.setInterval(() => {
    if (!stopped) void checkOnce();
  }, APK_POLL_MS);
  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(id);
  };
}

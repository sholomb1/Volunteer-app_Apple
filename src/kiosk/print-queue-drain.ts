/**
 * Remote-print queue drain for the kiosk tablet (3 Regina).
 *
 * The admin remote-print endpoint (POST /api/dropoff/signin/:id/direct-print)
 * enqueues TSPL rows into zlz.kiosk_print_jobs instead of trying to reach a
 * LAN print bridge over the internet. This module polls that queue every
 * POLL_MS, hands the bytes to the native LabelPrint plugin (which opens a
 * raw TCP socket to 192.168.1.192:9100 on the kiosk LAN), and acks the row.
 *
 * Nothing new on the server beyond GET /api/kiosk/:secret/print-jobs and
 * POST /api/kiosk/:secret/print-jobs/ack (see routes/kiosk.ts). The native
 * `LabelPrint` plugin and host/port helpers are the same ones the in-person
 * sign-in flow has used for months — see label-print.ts.
 *
 * Mounted from KioskApp.tsx so polling runs exactly when the kiosk route is
 * active (and therefore only on the tablet at 3 Regina, never on volunteer
 * phones).
 */
import { registerPlugin } from '@capacitor/core';
import { labelPrinter, canPrintDirect } from './label-print';
import { API_BASE } from '../api';

interface LabelPrintPlugin {
  printTspl(options: { host: string; port?: number; bytes: string }): Promise<{ sent: number }>;
}
const LabelPrint = registerPlugin<LabelPrintPlugin>('LabelPrint');

const POLL_MS = 5_000;

let busy = false;

async function drainOnce(secret: string): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const base = API_BASE.replace(/\/$/, '');
    const listUrl = `${base}/api/kiosk/${encodeURIComponent(secret)}/print-jobs`;
    const r = await fetch(listUrl);
    if (!r.ok) return;
    const payload: any = await r.json().catch(() => null);
    const jobs = (payload?.data?.jobs ?? []) as { id: string; tsplB64: string }[];
    for (const job of jobs) {
      let ok = false;
      let note = '';
      try {
        const host = labelPrinter.getHost();
        const port = labelPrinter.getPort();
        // tsplB64 on the wire is base64; the plugin's `bytes` arg already
        // expects base64, so pass straight through — no re-encode.
        await LabelPrint.printTspl({ host, port, bytes: job.tsplB64 });
        ok = true;
      } catch (e: any) {
        note = String(e?.message || e || 'print failed').slice(0, 500);
      }
      // Fire-and-forget ack; the server's stale-claim sweep requeues anything
      // we miss, so a lost ack just retries once rather than losing the print.
      try {
        await fetch(`${listUrl}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: job.id, ok, note: note || undefined }),
        });
      } catch { /* sweeper will requeue */ }
    }
  } catch { /* retry on next tick */ }
  finally { busy = false; }
}

/** Start the drain loop for this kiosk's secret. Returns a stop fn. No-op
 *  when direct-TCP printing isn't available (non-kiosk environments). */
export function startPrintQueueDrain(secret: string): () => void {
  if (!secret || !canPrintDirect()) return () => {};
  let stopped = false;
  // Fire once immediately so a freshly-enqueued job doesn't wait a full tick.
  void drainOnce(secret);
  const id = window.setInterval(() => {
    if (!stopped) void drainOnce(secret);
  }, POLL_MS);
  return () => {
    stopped = true;
    clearInterval(id);
  };
}

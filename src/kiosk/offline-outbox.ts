/**
 * Dec 24 client (owner): "the kiosk keeps working when Wi-Fi drops".
 *
 * Only two requests are ever saved for later, both safe to send again (the server saves each
 * clientRequestId once, also after a restart, and dates it from clientAt):
 *   - a drop-off finish (quick/finish) — without labels (the printer needs the network too)
 *   - a center punch in / out (center/punch)
 * Nothing else is queued (code lookups, feedback, sign-ups need the server right then).
 *
 * The outbox lives in this tablet's localStorage, so a reload or a restart keeps it. It is sent
 * in order (oldest first) when the internet is back: right away on the "online" event, else with
 * backoff (5 s, 15 s, 30 s, 1 min, 2 min, then every 5 min).
 */
import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../api';
import { kiosk } from './kiosk-api';

export type OutboxJob = {
  id: string;                 // the clientRequestId
  kind: 'finish' | 'punch';
  at: number;                 // when it happened on the tablet (ms)
  body: Record<string, unknown>;
  tries: number;
  nextAt: number;
};

const KEY = 'zlz-kiosk-outbox-v1';
const EVT = 'zlz-kiosk-outbox';
const BACKOFF = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const MAX_AGE = 15 * 3600_000; // older than the server would date it → sent with "now" anyway; kept 15 h max

export function newRequestId(): string {
  return (globalThis.crypto as any)?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** A failure that means "no internet / server unreachable" (not "the server said no"). */
export function isOfflineError(e: any): boolean {
  const s = Number(e?.status);
  return s === 0 || (typeof navigator !== 'undefined' && navigator.onLine === false && !(s >= 400 && s < 500));
}

function read(): OutboxJob[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function write(list: OutboxJob[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full: nothing more we can do */ }
  try { window.dispatchEvent(new Event(EVT)); } catch { /* no window */ }
}
export function outboxJobs(): OutboxJob[] { return read(); }

/** Save a request to send later. The same id twice = kept once. */
export function queueJob(kind: OutboxJob['kind'], id: string, body: Record<string, unknown>, at = Date.now()) {
  const list = read();
  if (list.some((j) => j.id === id)) return;
  list.push({ id, kind, at, body, tries: 0, nextAt: Date.now() + BACKOFF[0] });
  write(list);
  noteOffline();
}

// ---- "we're offline" state shared by every screen ----
let offlineSeen = false;
export function noteOffline() { if (!offlineSeen) { offlineSeen = true; try { window.dispatchEvent(new Event(EVT)); } catch { /* */ } } }
function noteOnline() { if (offlineSeen) { offlineSeen = false; try { window.dispatchEvent(new Event(EVT)); } catch { /* */ } } }
function isOffline() { return offlineSeen || (typeof navigator !== 'undefined' && navigator.onLine === false); }

async function send(secret: string, j: OutboxJob) {
  const clientAt = new Date(j.at).toISOString();
  if (j.kind === 'finish') {
    await kiosk.quickFinish(secret, { ...(j.body as any), printLabels: false, clientRequestId: j.id, clientAt } as any);
  } else {
    await kiosk.centerPunch(secret, { ...(j.body as any), clientRequestId: j.id, clientAt } as any);
  }
}

let flushing = false;
/** Send what is due, oldest first; stops at the first one that can't get through. */
export async function flushOutbox(secret: string, force = false): Promise<{ sent: number; left: number }> {
  if (flushing) return { sent: 0, left: read().length };
  flushing = true;
  let sent = 0;
  try {
    for (;;) {
      const list = read().filter((j) => Date.now() - j.at < MAX_AGE + 24 * 3600_000); // a day past the window: give up
      const j = list[0];
      if (!j) { write(list); break; }
      if (!force && j.nextAt > Date.now()) break;
      try {
        await send(secret, j);
        write(read().filter((x) => x.id !== j.id));
        sent++; noteOnline();
      } catch (e: any) {
        const s = Number(e?.status);
        if (isOfflineError(e) || s >= 500 || s === 409 || s === 429) {
          if (isOfflineError(e)) noteOffline();
          write(read().map((x) => (x.id === j.id ? { ...x, tries: x.tries + 1, nextAt: Date.now() + BACKOFF[Math.min(x.tries + 1, BACKOFF.length - 1)] } : x)));
          break;
        }
        // The server said no (e.g. "We couldn't find you"): sending again won't help.
        console.warn('kiosk outbox: dropped after server refused', j.kind, s, e?.message);
        write(read().filter((x) => x.id !== j.id));
        noteOnline();
      }
    }
  } finally { flushing = false; }
  return { sent, left: read().length };
}

/** Is our server reachable? (3 s) */
async function probe(): Promise<boolean> {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(`${API_BASE.replace(/\/$/, '')}/api/health`, { cache: 'no-store', signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

/** The kiosk's outbox: offline banner state, waiting count, and "Sent ✓" after a saved one went through. */
export function useOutbox(secret: string) {
  const [, setTick] = useState(0);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const lastProbe = useRef(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const go = async (force = false) => {
      const had = read().length;
      if (had) {
        const r = await flushOutbox(secret, force);
        if (r.sent > 0 && r.left === 0) setSentAt(Date.now());
      } else if (isOffline() && Date.now() - lastProbe.current > 15_000) {
        lastProbe.current = Date.now();
        if (await probe()) noteOnline();
      }
      bump();
    };
    const onOnline = () => { void go(true); };
    const onOffline = () => { noteOffline(); bump(); };
    window.addEventListener(EVT, bump);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    void go(true);
    const t = setInterval(() => { void go(); }, 5_000);
    return () => { window.removeEventListener(EVT, bump); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); clearInterval(t); };
  }, [secret]);
  useEffect(() => {
    if (sentAt == null) return;
    const t = setTimeout(() => setSentAt(null), 5_000);
    return () => clearTimeout(t);
  }, [sentAt]);
  return { offline: isOffline(), waiting: read().length, sent: sentAt != null };
}

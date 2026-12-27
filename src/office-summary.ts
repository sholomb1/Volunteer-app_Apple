/**
 * Dec 24 speed: the office screens' small counts and statuses (badges, Pause banner, on duty, door, bell …)
 * come in ONE request — GET /api/office/summary?parts=a,b,c — instead of one request each. Live is HTTP/1.1:
 * 15-25 tiny requests at once queued in the browser (0.7 s typical, 2 s slow) although each takes ms.
 *
 *  - summaryPart('door') → exactly what GET /api/door returns (the server asks that same route), or the same
 *    error. Calls made close together (one screen opening, one poll tick) are sent as one request.
 *  - useOfficeSummaryPoll() (once, in the office portal): ONE timer for all of them. Every 30 s, while the tab is
 *    in view, it refreshes the parts on screen whose own refresh time is due — one request. A hidden tab asks
 *    for nothing (except the bell, while its sound is on, once a minute). The live stream asks for the bell +
 *    counts at once when a new alert comes in (refreshOfficeNow).
 *  - Not an office login, or an older server without the route: each part is asked for the old way.
 */
import type { QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, apiErrorFrom, getUser } from './api';

/** part → the old route (must match apps/api/src/routes/office-summary.ts). */
export const SUMMARY_PATHS = {
  'sms-unread': '/api/sms/unread-count',
  'dm-unread': '/api/me/dm/unread',
  'signups-count': '/api/volunteer-signups/count',
  'tasks-count': '/api/tasks/count',
  'dispatch-chat-peers': '/api/dispatch-chat/peers',
  announcements: '/api/announcements',
  'bug-reports-count': '/api/help/bug-reports?status=open&kind=all&count=1',
  'sms-pause': '/api/admin/sms-pause',
  'sending-mode': '/api/sms/sending-mode',
  'on-call-now': '/api/on-call/now',
  door: '/api/door',
  'duty-now': '/api/duty/now',
  'duty-me': '/api/duty/me',
  'pbx-forward': '/api/pbx/forward',
  'next-check': '/api/pbx/next-check',
  'dispatch-todo': '/api/dispatch/todo',
  handover: '/api/dispatch/handover',
  'my-dispatch': '/api/pbx/my-dispatch',
  'upcoming-drop': '/api/sms/upcoming-drop',
  'typical-now': '/api/dashboard/typical-now',
  'office-alerts': '/api/office-alerts',
  'help-state': '/api/help/state',
  'pbx-me': '/api/pbx/me',
  'pbx-my-extension': '/api/pbx/my-extension',
  'expired-to-review': '/api/pickup-instances/expired-to-review',
  'not-checked-in': '/api/pickup-instances/not-checked-in?days=30',
} as const;
export type SummaryPart = keyof typeof SUMMARY_PATHS;

const STAFF = ['admin', 'staff', 'coordinator', 'viewer', 'dispatcher'];
let routeMissing = false; // an older server: no /api/office/summary → the old way until reload

type Waiter = { resolve: (v: any) => void; reject: (e: unknown) => void };
let pending = new Map<SummaryPart, Waiter[]>();
let timer: ReturnType<typeof setTimeout> | null = null;
let firstAt = 0;
/** Wait this long after the last ask (a screen mounts its parts over a few ms) … */
const QUIET_MS = 40;
/** … but never longer than this after the first. */
const MAX_WAIT_MS = 150;

async function flush() {
  timer = null;
  const batch = pending;
  pending = new Map();
  const parts = [...batch.keys()];
  if (!parts.length) return;
  const settleOld = (p: SummaryPart, ws: Waiter[]) => {
    const pr = api<any>(SUMMARY_PATHS[p]);
    for (const w of ws) pr.then(w.resolve, w.reject);
  };
  if (parts.length === 1 && !routeMissing) { // one part: the old route itself is just as fast
    settleOld(parts[0]!, batch.get(parts[0]!)!);
    return;
  }
  try {
    const r = await api<{ data: Record<string, { status: number; body: any }> }>(`/api/office/summary?parts=${parts.join(',')}`);
    for (const p of parts) {
      const res = r?.data?.[p];
      const ws = batch.get(p)!;
      if (!res) { settleOld(p, ws); continue; }
      if (res.status >= 200 && res.status < 300) for (const w of ws) w.resolve(res.body);
      else { const err = apiErrorFrom(res.status, res.body, SUMMARY_PATHS[p]); for (const w of ws) w.reject(err); }
    }
  } catch (e) {
    if ((e as { status?: number })?.status === 404) { routeMissing = true; for (const [p, ws] of batch) settleOld(p, ws); return; }
    for (const ws of batch.values()) for (const w of ws) w.reject(e);
  }
}

/** The same answer as GET <the part's route>, asked together with whatever else is asked right now. */
export function summaryPart<T = any>(part: SummaryPart): Promise<T> {
  if (routeMissing || !STAFF.includes(String(getUser()?.role ?? '').toLowerCase())) return api<T>(SUMMARY_PATHS[part]);
  return new Promise<T>((resolve, reject) => {
    const list = pending.get(part);
    if (list) list.push({ resolve, reject }); else pending.set(part, [{ resolve, reject }]);
    const now = Date.now();
    if (!timer) firstAt = now;
    else clearTimeout(timer);
    timer = setTimeout(() => { void flush(); }, Math.max(0, Math.min(QUIET_MS, firstAt + MAX_WAIT_MS - now)));
  });
}

/**
 * Query keys answered by summaryPart, with how often each is refreshed by the ONE office timer (what each one
 * polled before, now all on the same 30 s tick). Badges keep their own query keys, so "refresh after Save"
 * (invalidateQueries) works as before.
 */
const POLL: Array<{ key: readonly unknown[]; everyMs: number }> = [
  { key: ['sms-unread-count'], everyMs: 30_000 },
  { key: ['dm-unread'], everyMs: 60_000 },
  { key: ['volunteer-signups-count'], everyMs: 60_000 },
  { key: ['tasks-count'], everyMs: 60_000 },
  { key: ['dispatch-chat-peers'], everyMs: 60_000 },
  { key: ['announcements'], everyMs: 5 * 60_000 },
  { key: ['bug-reports-open-count'], everyMs: 60_000 },
  { key: ['admin-sms-pause'], everyMs: 60_000 },
  { key: ['sms-sending-mode'], everyMs: 30_000 },
  { key: ['on-call-now'], everyMs: 60_000 },
  { key: ['door'], everyMs: 60_000 },
  { key: ['duty-now'], everyMs: 60_000 },
  { key: ['duty-me'], everyMs: 60_000 },
  { key: ['duty-calls-go'], everyMs: 60_000 },
  { key: ['next-check'], everyMs: 60_000 },
  { key: ['dispatch-todo'], everyMs: 30_000 },
  { key: ['dispatch-handover'], everyMs: 60_000 },
  { key: ['my-dispatch'], everyMs: 60_000 },
  { key: ['dashboard-typical-now'], everyMs: 15 * 60_000 },
  { key: ['office-alerts'], everyMs: 60_000 }, // Dec 24 speed: was 25 s; a new alert comes on the live stream at once
  { key: ['expired-to-review'], everyMs: 60_000 },
  { key: ['not-checked-in'], everyMs: 120_000 }, // the Live Board strip is ['not-checked-in', 30]
];
export const OFFICE_TICK_MS = 30_000;
const keyOf = (k: readonly unknown[]) => JSON.stringify(k);
const pollBy = new Map(POLL.map((p) => [keyOf(p.key), p.everyMs]));
/** Hidden tab: only these still refresh (the bell, so a new alert can still beep while the sound is on). */
const backgroundKeys = new Set<string>();
export function setOfficeBackgroundPoll(key: readonly unknown[], on: boolean) {
  if (on) backgroundKeys.add(keyOf(key)); else backgroundKeys.delete(keyOf(key));
}

/** Refresh every office part on screen whose time is due (all = all of them). One request. */
export function refreshOfficeParts(qc: QueryClient, opts: { all?: boolean; hidden?: boolean } = {}) {
  const now = Date.now();
  return qc.refetchQueries({
    type: 'active',
    predicate: (q) => {
      const k = keyOf(q.queryKey as unknown[]);
      // A badge keyed with extra parts (e.g. ['dispatch-todo']) matches on its first part too.
      const every = pollBy.get(k) ?? pollBy.get(keyOf([(q.queryKey as unknown[])[0]]));
      if (every == null) return false;
      if (opts.hidden && !backgroundKeys.has(k)) return false;
      if (opts.all) return true;
      // due (a 5 s margin so the 30 s tick hits 60 s ones every 2nd tick); a part that answered "no access" waits too
      return now - Math.max(q.state.dataUpdatedAt, q.state.errorUpdatedAt) >= every - 5_000;
    },
  });
}

/** Dec 24 speed: a new bell alert on the live stream → the bell and the counts now (one request; a burst of
 *  alerts within half a second = one refresh). */
let nowTimer: ReturnType<typeof setTimeout> | null = null;
export function refreshOfficeNow(qc: QueryClient) {
  if (nowTimer) return;
  nowTimer = setTimeout(() => {
    nowTimer = null;
    void qc.refetchQueries({
      type: 'active',
      predicate: (q) => {
        const every = pollBy.get(keyOf(q.queryKey as unknown[]));
        return every != null && every <= 60_000;
      },
    });
  }, 500);
}

/** The office portal's ONE poll timer (mount once). */
export function useOfficeSummaryPoll(qc: QueryClient) {
  useEffect(() => {
    // Start a little off the minute so this tab doesn't fire in the same second as the Live Board's own refresh.
    let t: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      void refreshOfficeParts(qc, { hidden });
      t = setTimeout(tick, OFFICE_TICK_MS);
    };
    t = setTimeout(tick, OFFICE_TICK_MS + 7_000);
    // Back in view after a while away: whatever is due, at once (one request).
    const back = () => { if (document.visibilityState === 'visible') void refreshOfficeParts(qc); };
    document.addEventListener('visibilitychange', back);
    return () => { if (t) clearTimeout(t); document.removeEventListener('visibilitychange', back); };
  }, [qc]);
}

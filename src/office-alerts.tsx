/**
 * Oct 11 client: dispatcher alerts in the office portal.
 *   • Bell with a red count in the header; click → recent alerts (last 24h), newest first.
 *   • New alert → a toast in the corner that stays until dismissed, with a short beep
 *     (Web Audio, no sound file). Mute is remembered on this computer.
 *   • "Turn on phone alerts" → subscribes this browser/phone to web push.
 * Replaces the old "New SMS reply" toast (text replies now come in as alerts).
 * Feed: GET /api/office-alerts (Dec 24 speed: in the one office request, once a minute + at once on the live
 * stream's 'office-alert' event; was polled every 25s).
 * Oct 11 client: alerts clear themselves — the feed marks alerts that no longer need the
 * office (a driver took it, the text was answered/read) as handled. They leave the list
 * ("N handled — show") and the unread count, and their pop-ups are closed on this device.
 * Oct 12 client: Dismiss (×) on each alert and "Dismiss all" — the office says it's handled,
 * for everyone in the office (server-side); shown under handled as "Dismissed by <first name>" with Undo.
 * Dec 24 client: "Office alerts, yeah, we should start grouping them." In the bell list, alerts of the same kind
 * about the same pickup (or the same person / phone / title when there's no pickup) on the same day are ONE row:
 * newest message + "N alerts" + newest time; tap to see them all; × dismisses the whole group. The red count
 * counts groups. Pop-ups (toasts / phone alerts) still pop for every new alert.
 */
import { openTask } from './task-from-message'; // Dec 10 client
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, X } from 'lucide-react';
import { api, getUser, isDispatcherLogin } from './api';
import { summaryPart, setOfficeBackgroundPoll } from './office-summary'; // Dec 24 speed
import { ensureWebPushSubscribed } from './web-push-client';
import { cx } from './design';
import { callNumber } from './office-phone'; // Oct 20 client: Call back through the dispatch phone
import { EscalationAlertExtra } from './closeout'; // Oct 21 client: no-driver escalation pop-up extras
import { openOfficeText } from './office-texts'; // Nov 3 client: office text alert → Reply
import { openDoor } from './door'; // Nov 16 client: doorbell pop-up → Open door

export type OfficeAlert = {
  id: number; kind: string; createdAt: string;
  title: string; body: string; url: string | null;
  pickupId: number | null; phone: string | null;
  handled?: boolean; // Oct 11 client: no longer needed
  dismissed?: boolean; dismissedBy?: string | null; // Oct 12 client: the office dismissed it
  targetType?: string | null; targetId?: number | null; recordingUrl?: string | null; // Oct 20 client: office phone alerts
  who?: string | null; // Nov 3 client: office text alerts — the person's name for the Reply pop-up
};

/** Oct 11 client: close this device's pop-ups (tag office_alert_<id>) for alerts that are handled. */
export async function closeHandledAlertNotifications(handledIds: Array<number | string>): Promise<number> {
  try {
    if (!handledIds.length || !('serviceWorker' in navigator)) return 0;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || typeof reg.getNotifications !== 'function') return 0;
    const tags = new Set(handledIds.map((id) => `office_alert_${id}`));
    let closed = 0;
    for (const n of await reg.getNotifications()) {
      if (n.tag && tags.has(n.tag)) { n.close(); closed++; }
    }
    return closed;
  } catch { return 0; }
}

const uidKey = () => String(getUser()?.id ?? 'me');
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const SEEN_KEY = () => `zlz-office-alerts-seen-${uidKey()}`;
const TOASTED_KEY = () => `zlz-office-alerts-toasted-${uidKey()}`;
const MUTE_KEY = 'zlz-office-alerts-muted';

// Dec 24 client: group the bell list.
export type AlertGroup = { key: string; top: OfficeAlert; items: OfficeAlert[] };
const nyDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const phone10 = (p: string | null | undefined) => String(p ?? '').replace(/\D/g, '').slice(-10);
/** Dec 24 client: "Needs a driver" (needs_driver) and "No driver yet" (store_no_driver) are the same problem (a pickup
 *  with no driver) → one group for the same pickup on the same day; the row shows the newest, the count covers both. */
const NO_DRIVER_KINDS = ['needs_driver', 'store_no_driver'];
export const groupKind = (k: string) => (NO_DRIVER_KINDS.includes(k) ? 'needs_driver' : k);
/** Same kind + same day + same pickup (else phone, else profile, else title). Open and handled stay apart. */
export function alertGroupKey(a: OfficeAlert): string {
  const who = a.pickupId ? `p${a.pickupId}`
    : phone10(a.phone) ? `ph${phone10(a.phone)}`
    : a.targetType && a.targetId ? `t${a.targetType}${a.targetId}`
    : `ti${a.title}`;
  return `${groupKind(a.kind)}|${nyDay(a.createdAt)}|${a.handled ? 'h' : 'o'}|${who}`;
}

/** Dec 24 client: a kiosk feedback alert opens that feedback (Feedback list → its details). */
function openKioskFeedback(taskId: number | null | undefined) {
  if (taskId) (window as any).__zlzOpenReportId = Number(taskId); // report-problem.tsx ProblemReportsList picks it up
  window.dispatchEvent(new Event('zlz:problem-reports'));
  if (taskId) window.dispatchEvent(new CustomEvent('zlz:open-problem-report', { detail: { id: Number(taskId) } }));
}
/** Rows come newest first; each group keeps that order (top = newest). */
export function groupAlerts(rows: OfficeAlert[]): AlertGroup[] {
  const by = new Map<string, AlertGroup>();
  for (const r of rows) {
    const k = alertGroupKey(r);
    const g = by.get(k);
    if (g) g.items.push(r); else by.set(k, { key: k, top: r, items: [r] });
  }
  return [...by.values()];
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit',
});
const kindIcon = (k: string) =>
  ['no_driver_soon', 'no_driver_now', 'no_driver_late', 'no_driver_leaving', 'closeout_reminder', 'account_delete_request', 'food_unhandled'].includes(k) ? '' : // Oct 30 client: title starts with 🥡 // Oct 28 client: leaves the drivers' list (title starts with ⏰) // Oct 25 client: delete request title starts with 🗑️ // Oct 21 client: the title starts with its own ⏰ / 🚨 / 🌙
  k === 'reply' ? '📩' : k === 'reply_waiting' ? '⏰' : k === 'gave_back' ? '↩️'
  : k === 'food_check' || k === 'food_check_info' ? '🥖' : k === 'store_cancel' ? '✋' : k === 'dropoff_no' ? '🏷️'
  : k === 'bug_report' ? '🐞' : k === 'kiosk_feedback' ? '📝' : k === 'bug_fixed' ? '✅' : k === 'checkup' ? '🩺' : k === 'numbers' ? '📊' : k === 'speed' ? '🐢'
  : k === 'door_ring' ? '🔔' : k === 'office_text' ? '💬' : k === 'missed_call' || k === 'callback_due' ? '📵' : k === 'voicemail' ? '📼' : k === 'pbx' ? '☎️' : k === 'security' ? '🔑' : k === 'no_calls' ? '🚫' : k === 'store_cancels' ? '🏪' : k === 'not_signed_in' || k === 'next_not_signed_in' || k === 'no_next_dispatcher' ? '🕒' : '🚗'; // Nov 6 Yakov: + not_signed_in; Nov 6 client: + next_not_signed_in / no_next_dispatcher // Nov 5 client: + no_calls / store_cancels // Oct 20 client: office phone // Oct 13 client; Oct 14 client: problem report; Oct 16 client: your report was fixed

// ---- Sound: two short beeps, made with the Web Audio API ----
let audioCtx: AudioContext | null = null;
function ctx(): AudioContext | null {
  try {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    return audioCtx;
  } catch { return null; }
}
export function playAlertBeep() {
  const c = ctx();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume();
    const t0 = c.currentTime + 0.02;
    [0, 0.22].forEach((d, i) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = i === 0 ? 880 : 1175;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
      o.connect(g); g.connect(c.destination);
      o.start(t0 + d); o.stop(t0 + d + 0.2);
    });
  } catch { /* no sound is fine */ }
}

// ---- Phone alerts (web push) state ----
type PushState = 'on' | 'off' | 'blocked' | 'unsupported' | 'checking';
async function readPushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return sub ? 'on' : 'off';
  } catch { return 'off'; }
}

/** "Turn on phone alerts" with the current state (On / Off / Blocked by the browser). */
export function PhoneAlertsButton({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<PushState>('checking');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { void readPushState().then(setState); }, []);
  const turnOn = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await ensureWebPushSubscribed();
      if (!r.ok) setMsg(r.reason === 'permission-denied'
        ? 'The browser blocked it. Allow notifications for this site in the browser settings, then try again.'
        : "Couldn't turn on alerts in this browser.");
    } catch { setMsg("Couldn't turn on alerts. Try again."); }
    setState(await readPushState());
    setBusy(false);
  };
  const label = state === 'on' ? 'On' : state === 'blocked' ? 'Blocked by the browser'
    : state === 'unsupported' ? 'Not available here' : state === 'checking' ? '…' : 'Off';
  return (
    <div className={cx('rounded-[12px] border border-line bg-cream/60', compact ? 'p-3' : 'p-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-bold text-[13.5px]">Phone alerts</div>
        <span className={cx('text-[11px] font-extrabold uppercase tracking-[.05em] px-2 py-0.5 rounded-full',
          state === 'on' ? 'bg-forest text-paper' : state === 'blocked' ? 'bg-clay-soft text-clay' : 'bg-line text-muted')}>
          {label}
        </span>
        {state !== 'on' && state !== 'unsupported' && state !== 'checking' && (
          <button onClick={() => void turnOn()} disabled={busy}
                  className="haptic ml-auto text-[12.5px] font-bold bg-forest text-paper px-3 py-1.5 rounded-[8px] disabled:opacity-60">
            {busy ? 'Working…' : 'Turn on phone alerts'}
          </button>
        )}
      </div>
      <div className="text-[12px] text-muted mt-1.5 leading-snug">
        {state === 'on'
          ? 'This browser gets an alert when a text needs the office or something waits too long.'
          : 'On your phone: open the portal in Chrome/Safari, add it to the Home Screen, then tap Turn on phone alerts.'}
        {state === 'blocked' && ' Notifications are blocked: allow them for this site in the browser settings.'}
      </div>
      {msg && <div className="text-[12px] text-clay mt-1.5">{msg}</div>}
    </div>
  );
}

/** Bell + list + toasts. */
export function OfficeAlertsBell({ onOpenPickup, onOpenMessages }: {
  onOpenPickup: (id: number) => void;
  onOpenMessages: (phone: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(() => lsGet(MUTE_KEY) === '1');
  const [seenId, setSeenId] = useState(() => Number(lsGet(SEEN_KEY()) ?? 0) || 0);
  const [toasts, setToasts] = useState<OfficeAlert[]>([]);
  const doorQ = useQuery<{ data: { canOpen: boolean } }>({ queryKey: ['door'], queryFn: () => summaryPart('door'), staleTime: 5 * 60_000 }); // Nov 16 client; Dec 24 speed: with the other office parts
  const doorOk = doorQ.data?.data?.canOpen === true;
  const [showHandled, setShowHandled] = useState(false); // Oct 11 client
  const [expanded, setExpanded] = useState<string | null>(null); // Dec 24 client: the open group
  const toastedRef = useRef<number | null>(null);
  const mountedAt = useRef(Date.now());
  const boxRef = useRef<HTMLDivElement | null>(null);

  // Dec 24 speed: asked for with the other office parts (one request), refreshed by the office timer once a minute
  // (was every 25 s). A NEW alert comes on the live stream ('office-alert') and is fetched at once, so the pop-up and
  // the sound are as quick as before (CoordinatorPortal → refreshOfficeNow).
  const q = useQuery<{ data: OfficeAlert[] }>({
    queryKey: ['office-alerts'],
    queryFn: () => summaryPart('office-alerts'),
  });
  // Nov 3 client: speed — in another browser tab it keeps checking only to beep; with the sound off it waits
  // (it checks the moment the portal is back in view, see below).
  useEffect(() => { setOfficeBackgroundPoll(['office-alerts'], !muted); return () => setOfficeBackgroundPoll(['office-alerts'], false); }, [muted]);
  const rows = q.data?.data ?? [];
  const qc = useQueryClient();
  // Oct 12 client: Dismiss / Dismiss all / Undo — saved on the server (for everyone in the office).
  // Right away here: mark them handled (leaves the list + count, toast and pop-up close), then refetch.
  const markLocal = (ids: number[], dismissed: boolean) => {
    const set = new Set(ids);
    qc.setQueryData<{ data: OfficeAlert[] }>(['office-alerts'], (old) => old && ({
      ...old,
      data: old.data.map((r) => (set.has(r.id) ? { ...r, handled: dismissed, dismissed, dismissedBy: null } : r)),
    }));
  };
  const dismiss = async (ids: number[], all = false) => {
    if (!ids.length) return;
    markLocal(ids, true);
    setToasts((t) => t.filter((x) => !ids.includes(x.id)));
    void closeHandledAlertNotifications(ids);
    try {
      if (all) await api('/api/office-alerts/dismiss-all', { method: 'POST', body: JSON.stringify({ ids }) });
      else await api(`/api/office-alerts/${ids[0]}/dismiss`, { method: 'POST' });
    } catch { /* the refetch shows the real state */ }
    void q.refetch();
  };
  const undoDismiss = async (ids: number[]) => { // Dec 24 client: a group → undo each
    try { await Promise.all(ids.map((id) => api(`/api/office-alerts/${id}/undismiss`, { method: 'POST' }))); } catch { /* refetch shows it */ }
    void q.refetch();
  };
  // Oct 11 client: handled alerts (no longer needed) are hidden behind "N handled — show".
  const liveRows = rows.filter((r) => !r.handled);
  const handledRows = rows.filter((r) => r.handled);
  const liveGroups = groupAlerts(liveRows); // Dec 24 client
  const handledGroups = groupAlerts(handledRows);

  // Oct 11 client: handled → drop its toast and close its pop-up on this device
  // (on every feed refresh, and when the page comes back into view).
  useEffect(() => {
    if (!q.data) return;
    const ids = new Set(handledRows.map((r) => r.id));
    if (!ids.size) return;
    setToasts((t) => (t.some((x) => ids.has(x.id)) ? t.filter((x) => !ids.has(x.id)) : t));
    void closeHandledAlertNotifications([...ids]);
  }, [q.data]);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') void q.refetch(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, []);

  // Browsers only allow sound after the page was clicked once — warm up on first click.
  useEffect(() => {
    const warm = () => { const c = ctx(); if (c && c.state === 'suspended') void c.resume(); };
    window.addEventListener('pointerdown', warm, { once: true });
    return () => window.removeEventListener('pointerdown', warm);
  }, []);

  // New alerts → toast + beep. First load: only alerts newer than page open (or never shown here).
  useEffect(() => {
    if (!q.data) return;
    if (toastedRef.current === null) {
      const stored = Number(lsGet(TOASTED_KEY()) ?? 0) || 0;
      const preMount = rows.filter((r) => new Date(r.createdAt).getTime() <= mountedAt.current).map((r) => r.id);
      toastedRef.current = Math.max(stored, ...preMount, 0);
    }
    const freshAll = rows.filter((r) => r.id > (toastedRef.current ?? 0)).sort((a, b) => a.id - b.id);
    if (!freshAll.length) return;
    toastedRef.current = freshAll[freshAll.length - 1]!.id;
    lsSet(TOASTED_KEY(), String(toastedRef.current));
    const fresh = freshAll.filter((r) => !r.handled); // Oct 11 client: already handled → no pop-up
    if (!fresh.length) return;
    setToasts((t) => [...fresh.reverse(), ...t].slice(0, 6));
    if (!muted) playAlertBeep();
  }, [q.data]);

  // Close the list on outside click.
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const unread = liveGroups.filter((g) => g.items.some((r) => r.id > seenId)).length; // Oct 11 client: only still-needed ones; Dec 24 client: groups, not raw alerts
  const markAllSeen = () => {
    const top = rows[0]?.id ?? seenId;
    if (top > seenId) { setSeenId(top); lsSet(SEEN_KEY(), String(top)); }
  };
  const toggleMute = () => { const v = !muted; setMuted(v); lsSet(MUTE_KEY, v ? '1' : '0'); if (!v) playAlertBeep(); };
  const go = (a: OfficeAlert) => {
    // Oct 14 client: a problem report opens the Problem reports list (Help menu).
    if (a.kind === 'numbers') window.dispatchEvent(new Event('zlz:open-numbers')); // Oct 21 client: Reports → Numbers
    else if (a.kind === 'checkup' || a.kind === 'speed') window.dispatchEvent(new Event('zlz:open-checkup')); // Oct 16 client: Reports → Check-up
    else if (a.kind === 'bug_report') window.dispatchEvent(new Event('zlz:problem-reports'));
    else if (a.kind === 'kiosk_feedback') openKioskFeedback(a.targetId); // Dec 24 client: opens that feedback
    else if (a.kind === 'closeout_reminder') window.dispatchEvent(new Event('zlz:open-closeout')); // Oct 21 client: Pickups → Close out
    else if (a.kind === 'food_unhandled') window.dispatchEvent(new Event('zlz:open-food-handle')); // Oct 30 client: Food to handle
    else if (a.kind === 'bug_fixed') { /* Oct 16 client: just a notice — nothing to open */ }
    else if (a.kind === 'pbx') { /* Oct 20 client: office phone health — fixed in Settings → Office phone */ }
    else if (a.kind === 'security') { /* Oct 22 client: office login password reset asked for — just a notice */ }
    else if (a.kind === 'office_text' && a.phone) openOfficeText(a.phone, a.who ?? null); // Nov 3 client: Reply pop-up
    else if (a.kind === 'next_not_signed_in') { /* Nov 6 client: to the dispatcher on shift — the 📞 Call button does it */ }
    else if (a.kind === 'not_signed_in' || a.kind === 'no_next_dispatcher') window.dispatchEvent(new CustomEvent('zlz:open-dispatch-setup', { detail: { sub: 'schedule' } })); // Nov 6 Yakov: Dispatch → schedule
    else if ((a.kind === 'missed_call' || a.kind === 'callback_due' || a.kind === 'voicemail' || a.kind === 'account_delete_request' || a.kind === 'no_calls' || a.kind === 'store_cancels') && a.targetType && a.targetId) { // Nov 5 client: + driver doesn't want calls (his card) / store cancels often (the store's card) // Oct 20 client: the caller's profile; Oct 25 client: + driver asked to delete their account
      const ev = a.targetType === 'volunteer' ? 'zlz:open-volunteer' : a.targetType === 'supplier' ? 'zlz:open-store' : 'zlz:open-pickup';
      window.dispatchEvent(new CustomEvent(ev, { detail: { id: Number(a.targetId), tab: 'overview' }, cancelable: true }));
    }
    else if (a.kind === 'task' && a.targetId) openTask(Number(a.targetId)); // Dec 10 client: Move to To-Do
    else if (a.pickupId) onOpenPickup(Number(a.pickupId));
    else onOpenMessages(a.phone);
    setToasts((t) => t.filter((x) => x.id !== a.id));
    setOpen(false);
  };

  return (
    <div className="relative" ref={boxRef}>
      <button onClick={() => { setOpen((v) => !v); if (!open) markAllSeen(); }}
              aria-label={unread ? `${unread} new alerts` : 'Alerts'}
              title="Alerts"
              className="haptic relative grid h-9 w-9 place-items-center rounded-full border border-line bg-paper hover:bg-cream">
        {muted ? <BellOff size={17} /> : <Bell size={17} />}
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 inline-grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-paper text-[10.5px] font-extrabold">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-[2500] w-[min(360px,calc(100vw-24px))] max-sm:fixed max-sm:top-auto max-sm:left-3 max-sm:right-3 max-sm:w-auto rounded-[14px] border border-line bg-paper shadow-lift">{/* Dec 24: on a phone the bell sits on the left — keep the list on screen */}
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-line">
            <div className="font-bold text-[14px] flex-1">Alerts <span className="text-muted font-semibold text-[12px]">· last 24 hours</span></div>
            {liveGroups.length >= 2 && ( // Oct 12 client
              <button onClick={() => void dismiss(liveRows.map((r) => r.id), true)}
                      className="haptic text-[12px] font-bold text-muted px-2 py-1 rounded-[8px] hover:bg-cream">
                Dismiss all
              </button>
            )}
            <button onClick={toggleMute} className="haptic text-[12px] font-bold text-muted px-2 py-1 rounded-[8px] hover:bg-cream">
              {muted ? 'Sound off' : 'Sound on'}
            </button>
          </div>
          <div className="max-h-[50vh] overflow-y-auto">
            {liveRows.length === 0 && (
              <div className="px-3 py-4 text-[13px] text-muted">{handledRows.length ? 'Nothing needs you right now.' : 'No alerts.'}</div>
            )}
            {(showHandled ? [...liveGroups, ...handledGroups] : liveGroups).map((g) => { // Dec 24 client: one row per group
              const a = g.top;
              const n = g.items.length;
              const isOpen = n > 1 && expanded === g.key;
              const openIds = g.items.filter((x) => !x.handled).map((x) => x.id);
              const dismissedIds = g.items.filter((x) => x.dismissed).map((x) => x.id);
              return (
              <div key={g.key} data-alert-group={n} className="border-b border-line/60">
              <div data-alert-id={a.id} className="flex items-stretch">
                <button onClick={() => (n > 1 ? setExpanded(isOpen ? null : g.key) : go(a))}
                        aria-expanded={n > 1 ? isOpen : undefined}
                        className={cx('flex-1 min-w-0 text-left flex gap-2 pl-3 pr-1 py-2.5 hover:bg-cream/60', a.handled && 'opacity-55')}>
                  <span className="text-[16px] leading-5">{kindIcon(a.kind)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-baseline gap-2">
                      <span className="font-bold text-[13px] truncate flex-1">{a.title}</span>
                      <span className="text-[11px] text-muted whitespace-nowrap">{fmtTime(a.createdAt)}</span>
                    </span>
                    <span className="block text-[12.5px] text-muted truncate">
                      {a.handled ? (a.dismissed ? `Dismissed${a.dismissedBy ? ` by ${a.dismissedBy}` : ''} · ` : 'Handled · ') : ''}{a.body}
                    </span>
                    {n > 1 && (
                      <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-sky">
                        {n} alerts {isOpen ? '▴ hide' : '▾ show all'}
                      </span>
                    )}
                  </span>
                </button>
                {/* Oct 20 client: office phone — Call back / Listen (Dec 24: on the newest of a group) */}
                {(a.kind === 'missed_call' || a.kind === 'callback_due' || a.kind === 'voicemail' || a.kind === 'not_signed_in' || a.kind === 'next_not_signed_in') && a.phone && !a.handled && ( // Nov 6 Yakov: + not_signed_in
                  <button onClick={() => callNumber(a.phone)} title="Call back" aria-label="Call back"
                          className="haptic shrink-0 px-2 text-[15px] hover:bg-cream/60">📞</button>
                )}
                {a.kind === 'office_text' && a.phone && !a.handled && ( // Nov 3 client
                  <button onClick={() => go(a)} title="Reply" aria-label="Reply"
                          className="haptic shrink-0 px-2 text-[15px] hover:bg-cream/60">💬</button>
                )}
                {a.recordingUrl && !isDispatcherLogin() && ( // Nov 4 Yakov: not in the Dispatcher view
                  <a href={a.recordingUrl} target="_blank" rel="noreferrer" title="Listen" aria-label="Listen to the voicemail"
                     className="haptic shrink-0 grid place-items-center px-2 text-[14px] hover:bg-cream/60">▶</a>
                )}
                {/* Oct 12 client: Dismiss (open alerts) / Undo (dismissed ones). Dec 24 client: the whole group */}
                {!a.handled && (
                  <button onClick={() => void dismiss(openIds.length ? openIds : [a.id], n > 1)}
                          title={n > 1 ? `Dismiss all ${n}` : 'Dismiss'} aria-label={n > 1 ? `Dismiss all ${n}` : 'Dismiss'}
                          className="haptic shrink-0 px-2.5 text-muted hover:text-ink hover:bg-cream/60"><X size={15} /></button>
                )}
                {a.handled && dismissedIds.length > 0 && (
                  <button onClick={() => void undoDismiss(dismissedIds)}
                          className="haptic shrink-0 px-3 text-[12px] font-bold text-sky hover:bg-cream/60">Undo</button>
                )}
              </div>
              {isOpen && (
                <div className="bg-cream/40 border-t border-line/40 pb-1">
                  {g.items.map((x) => (
                    <div key={x.id} data-alert-id={x.id} className="flex items-stretch">
                      <button onClick={() => go(x)}
                              className={cx('flex-1 min-w-0 text-left pl-9 pr-2 py-1.5 hover:bg-cream/70', x.handled && 'opacity-55')}>
                        <span className="flex items-baseline gap-2">
                          <span className="flex-1 min-w-0 text-[12px] text-ink truncate">
                            {x.title !== a.title ? <b className="font-bold">{x.title} · </b> : null}{x.body}
                          </span>
                          <span className="text-[11px] text-muted whitespace-nowrap">{fmtTime(x.createdAt)}</span>
                        </span>
                      </button>
                      {x.recordingUrl && !isDispatcherLogin() && (
                        <a href={x.recordingUrl} target="_blank" rel="noreferrer" title="Listen" aria-label="Listen to the voicemail"
                           className="haptic shrink-0 grid place-items-center px-2 text-[13px] hover:bg-cream/70">▶</a>
                      )}
                    </div>
                  ))}
                </div>
              )}
              </div>
              );
            })}
            {handledRows.length > 0 && (
              <button onClick={() => setShowHandled((v) => !v)}
                      className="haptic w-full text-left px-3 py-2 text-[12px] font-bold text-muted hover:bg-cream/60">
                {showHandled ? 'Hide handled' : `${handledGroups.length} handled — show`}
              </button>
            )}
          </div>
          <div className="p-3"><PhoneAlertsButton compact /></div>
        </div>
      )}

      {/* Toasts: upper-right, stay until dismissed. */}
      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-[3000] flex flex-col gap-2 w-[min(360px,calc(100vw-32px))]">
          {toasts.slice(0, 3).map((a) => (
            <div key={a.id} className="rounded-[14px] border-2 border-sky bg-paper shadow-lift p-4">
              <div className="flex items-start gap-2">
                <div className="text-[18px]">{kindIcon(a.kind)}</div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-[14px]">{a.title}</div>
                  <div className="text-[13px] text-ink mt-1 whitespace-pre-wrap break-words">{a.body}</div>
                  <EscalationAlertExtra kind={a.kind} pickupId={a.pickupId} />{/* Oct 21 client */}
                  <div className="flex gap-2 mt-3">
                    {a.kind !== 'bug_fixed' && a.kind !== 'pbx' && a.kind !== 'security' && a.kind !== 'next_not_signed_in' && a.kind !== 'door_ring' && <button onClick={() => go(a)}
                            className="haptic text-[12px] font-bold bg-sky text-paper px-3 py-1.5 rounded-[8px]">
                      {a.kind === 'office_text' ? '💬 Reply' : a.kind === 'numbers' ? 'Open numbers →' : a.kind === 'closeout_reminder' ? 'Open close-out →' : a.kind === 'food_unhandled' ? 'Open Food to handle →' : a.kind === 'checkup' || a.kind === 'speed' ? 'Open check-up →' : a.kind === 'bug_report' ? 'Open problem reports →' : a.kind === 'kiosk_feedback' ? 'Open feedback →' : a.kind === 'not_signed_in' || a.kind === 'no_next_dispatcher' ? 'Open schedule →' : a.pickupId ? 'Open pickup →' : (a.kind === 'missed_call' || a.kind === 'callback_due' || a.kind === 'voicemail' || a.kind === 'account_delete_request') && a.targetId ? 'Open profile →' : 'Open driver messages →'}{/* Oct 14 client */}
                    </button>}
                    {(a.kind === 'missed_call' || a.kind === 'callback_due' || a.kind === 'voicemail' || a.kind === 'not_signed_in' || a.kind === 'next_not_signed_in') && a.phone && ( // Oct 20 client: office phone; Nov 6 Yakov: + not_signed_in (📞 Call)
                      <button onClick={() => { callNumber(a.phone); setToasts((t) => t.filter((x) => x.id !== a.id)); }}
                              className="haptic text-[12px] font-bold bg-forest text-paper px-3 py-1.5 rounded-[8px]">{a.kind === 'not_signed_in' || a.kind === 'next_not_signed_in' ? '📞 Call' : '📞 Call back'}</button>
                    )}
                    {a.recordingUrl && !isDispatcherLogin() && ( // Nov 4 Yakov: not in the Dispatcher view
                      <a href={a.recordingUrl} target="_blank" rel="noreferrer" className="haptic text-[12px] font-bold border border-line text-ink px-3 py-1.5 rounded-[8px]">▶ Listen</a>
                    )}
                    {a.kind === 'door_ring' && doorOk && ( // Nov 16 client: the doorbell rang -> open the door
                      <button onClick={() => { void openDoor(); setToasts((t) => t.filter((x) => x.id !== a.id)); }}
                              className="haptic text-[12px] font-bold bg-forest text-paper px-3 py-1.5 rounded-[8px]">🚪 Open door</button>
                    )}
                    <button onClick={() => setToasts((t) => t.filter((x) => x.id !== a.id))}
                            className="haptic text-[12px] font-bold text-muted px-3 py-1.5 rounded-[8px] hover:bg-cream/60">
                      Dismiss
                    </button>
                  </div>
                </div>
                <button onClick={() => setToasts((t) => t.filter((x) => x.id !== a.id))} aria-label="Dismiss"
                        className="haptic text-muted hover:text-ink"><X size={16} /></button>
              </div>
            </div>
          ))}
          {toasts.length > 3 && (
            <button onClick={() => setToasts([])}
                    className="haptic self-end text-[12px] font-bold bg-paper border border-line rounded-full px-3 py-1 shadow-soft">
              +{toasts.length - 3} more · Dismiss all
            </button>
          )}
        </div>
      )}
    </div>
  );
}

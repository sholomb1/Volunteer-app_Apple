/**
 * Oct 14 client: shared bits for the driver app Settings screen and the Home
 * status line — how we reach the driver about pickups (Text / WhatsApp / Both /
 * App only / Nothing), and Pause (for today / a week / until I turn it back on /
 * Oct 14: until a date — "Paused until Sun, Oct 20", ends by itself).
 * Oct 28 client: how we reach them is now three ticks — 📱 App notifications, 🟢 WhatsApp,
 * 💬 Text message — any mix, or none (with a clear warning first). AlertTicks is used by the
 * driver's Settings and the office driver card (same API call, same columns).
 * API: GET/PUT /api/me/settings (apps/api/src/routes/me-settings.ts).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AlertChoices, type DriverSettings, type ReachChoice } from './api';
import { DateInput, cx } from './design';
import { nyToday } from './time-format';
import { uiConfirm, uiNotify } from './ui-dialogs';
import { driverError } from './screens/driver-card';
import { askAwaySteady } from './away-steady'; // Nov 6 client: away → give steady pickups to another driver?

export const REACH_OPTIONS: Array<{ value: ReachChoice; icon: string; label: string; help: string; isNew?: boolean }> = [
  { value: 'text',     icon: '📱', label: 'Text messages',          help: 'Pickup texts to your phone.' },
  { value: 'whatsapp', icon: '💬', label: 'WhatsApp',               help: 'Pickup messages on WhatsApp instead of texts.', isNew: true },
  { value: 'both',     icon: '📲', label: 'Both',                   help: 'Texts and WhatsApp.', isNew: true },
  { value: 'app',      icon: '🔔', label: 'App notifications only', help: 'Only alerts from this app. No texts.' },
  { value: 'none',     icon: '🔕', label: 'Nothing',                help: 'No pickup messages. You can still open the app and take pickups.' },
];
export const REACH_SHORT: Record<ReachChoice, string> = {
  text: 'Text', whatsapp: 'WhatsApp', both: 'Text + WhatsApp', app: 'App only', none: 'Nothing',
};

// Oct 28 client: the three ticks (driver Settings + office driver card).
export const ALERT_OPTIONS: Array<{ key: keyof AlertChoices; icon: string; label: string; help: string }> = [
  { key: 'app',      icon: '📱', label: 'App notifications', help: 'Pop-ups from this app on the phone.' },
  { key: 'whatsapp', icon: '🟢', label: 'WhatsApp',          help: 'Pickup messages on WhatsApp.' },
  { key: 'text',     icon: '💬', label: 'Text message',      help: 'Pickup texts to the phone.' },
];
export const ALL_OFF_WARNING = "With everything off, you won't get any pickup messages. Are you sure?";
/** The ticks from the settings (an older API without `alerts`: from the two columns, same rule as the server). */
export function alertsOf(s: Pick<DriverSettings, 'alerts' | 'notifChannel' | 'contactChannel'>): AlertChoices {
  if (s.alerts) return s.alerts;
  const n = String(s.notifChannel ?? 'both'), c = String(s.contactChannel ?? 'sms');
  const msgs = n === 'both' || n === 'sms';
  return { app: n === 'both' || n === 'app', whatsapp: msgs && (c === 'whatsapp' || c === 'both'), text: msgs && (c === 'sms' || c === 'both') };
}
export const noAlerts = (a: AlertChoices) => !a.app && !a.whatsapp && !a.text;
/** "App + WhatsApp + Text" / "Nothing". */
export function alertsShort(a: AlertChoices): string {
  const parts = [a.app && 'App', a.whatsapp && 'WhatsApp', a.text && 'Text'].filter(Boolean) as string[];
  return parts.length ? parts.join(' + ') : 'Nothing';
}

/** Oct 28 client: the three ticks. Each tap saves; turning the last one off asks first. */
export function AlertTicks({ s, volunteerId, name, compact = false }: { s: DriverSettings; volunteerId?: number; name?: string; compact?: boolean }) {
  const qc = useQueryClient();
  const office = volunteerId != null;
  const a = alertsOf(s);
  const save = useMutation({
    mutationFn: (alerts: AlertChoices) => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId), { method: 'PUT', body: JSON.stringify({ alerts }) }),
    onSuccess: (r) => {
      qc.setQueryData(settingsKey(volunteerId), r);
      if (office) { qc.invalidateQueries({ queryKey: ['volunteer-alerts', volunteerId] }); qc.invalidateQueries({ queryKey: ['admin-volunteers'] }); }
      else qc.invalidateQueries({ queryKey: ['volunteer-self'] });
    },
    onError: (e) => uiNotify(driverError(e, "Couldn't save, try again."), 'err'),
  });
  async function toggle(key: keyof AlertChoices) {
    if (save.isPending) return;
    const next = { ...a, [key]: !a[key] };
    if (noAlerts(next)) {
      const msg = office ? `With everything off, ${name || 'this driver'} won't get any pickup messages. Are you sure?` : ALL_OFF_WARNING;
      if (!(await uiConfirm(msg, { okLabel: 'Yes, turn all off', cancelLabel: 'No' }))) return;
    }
    save.mutate(next, { onSuccess: () => uiNotify(noAlerts(next) ? 'Saved. No pickup messages.' : `Saved. Pickups by: ${alertsShort(next)}.`, 'ok') });
  }
  const none = noAlerts(a);
  return (
    <div data-alert-ticks>
      <div className={compact ? 'flex flex-wrap gap-2' : 'space-y-2'} role="group" aria-label="How we send pickup messages">
        {ALERT_OPTIONS.map((o) => {
          const on = a[o.key];
          const box = (
            <span className={cx('grid place-items-center rounded-[6px] border-2 shrink-0', compact ? 'h-5 w-5' : 'h-7 w-7', on ? 'border-forest bg-forest text-paper' : 'border-line bg-paper')} aria-hidden>
              {on && <svg viewBox="0 0 20 20" className={compact ? 'h-3.5 w-3.5' : 'h-5 w-5'} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10.5l4 4 8-9" /></svg>}
            </span>
          );
          return compact ? (
            <button key={o.key} type="button" role="checkbox" aria-checked={on} onClick={() => void toggle(o.key)} disabled={save.isPending} title={o.help}
                    className={cx('haptic flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px] font-bold disabled:opacity-60',
                                  on ? 'border-forest bg-sage/50 text-forest' : 'border-line bg-paper text-ink hover:border-forest')}>
              {box}<span aria-hidden>{o.icon}</span> {o.label}
            </button>
          ) : (
            <button key={o.key} type="button" role="checkbox" aria-checked={on} onClick={() => void toggle(o.key)} disabled={save.isPending}
                    className={cx('haptic w-full text-left flex items-center gap-3 rounded-[14px] border-[1.5px] px-3.5 py-3 min-h-[56px] transition',
                                  on ? 'border-forest bg-sage/50' : 'border-line bg-paper')}>
              <span className="text-[22px] w-7 text-center shrink-0" aria-hidden>{o.icon}</span>
              <span className="flex-1 min-w-0">
                <span className={cx('block text-[17px] font-bold', on ? 'text-forest' : 'text-ink')}>{o.label}</span>
                <span className="block text-[14px] text-muted leading-snug">{o.help}</span>
              </span>
              {box}
            </button>
          );
        })}
      </div>
      {a.app && <PushReminderChoice s={s} volunteerId={volunteerId} compact={compact} />}
      {a.whatsapp && <WaBackupChoice s={s} volunteerId={volunteerId} name={name} compact={compact} textToo={a.text} />}
      {none && (
        <div data-alerts-off className={cx('mt-2 rounded-[12px] bg-clay/10 border border-clay/30 text-clay font-bold leading-snug', compact ? 'px-3 py-2 text-[13px]' : 'px-3.5 py-2.5 text-[15px]')}>
          🔕 {office ? `${name || 'This driver'} won't get pickup messages.` : "You won't get pickup messages."}
        </div>
      )}
    </div>
  );
}

/** Nov 16 client: "push only on new pickups, or push also when the office is saying a pickup is still needed". */
function PushReminderChoice({ s, volunteerId, compact }: { s: DriverSettings; volunteerId?: number; compact: boolean }) {
  const qc = useQueryClient();
  const on = s.pushReminders === true;
  const save = useMutation({
    mutationFn: (v: boolean) => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId), { method: 'PUT', body: JSON.stringify({ pushReminders: v }) }),
    onSuccess: (r) => { qc.setQueryData(settingsKey(volunteerId), r); uiNotify('Saved.', 'ok'); },
    onError: (e) => uiNotify(driverError(e, "Couldn't save, try again."), 'err'),
  });
  const opt = (v: boolean, label: string) => (
    <button key={label} type="button" role="radio" aria-checked={on === v} disabled={save.isPending} onClick={() => { if (on !== v) save.mutate(v); }}
            className={cx('haptic flex items-center gap-2 text-left rounded-[10px] border px-3 py-2 font-bold disabled:opacity-60', compact ? 'text-[12.5px]' : 'w-full text-[15px]',
                          on === v ? 'border-forest bg-sage/50 text-forest' : 'border-line bg-paper text-ink')}>
      <span className={cx('h-4 w-4 rounded-full border-2 shrink-0', on === v ? 'border-forest bg-forest' : 'border-line')} aria-hidden />{label}
    </button>
  );
  return (
    <div data-push-reminders className={cx('mt-2 rounded-[12px] border border-line bg-cream/40', compact ? 'p-2' : 'p-3')}>
      <div className={cx('font-bold text-ink mb-1.5', compact ? 'text-[12.5px]' : 'text-[15px]')}>📱 App notifications for</div>
      <div className={compact ? 'flex flex-wrap gap-2' : 'space-y-2'} role="radiogroup">
        {opt(false, 'New pickups only')}
        {opt(true, 'New pickups and reminders from the office')}
      </div>
    </div>
  );
}

/** Dec 23 client: "Steady pickup reminder by" Text (default) / App notification / Both.
 *  Driver Settings and the office's Alerts & schedule tab (same API call: steadyReminderBy). */
export type SteadyReminderByChoice = 'text' | 'push' | 'both';
const STEADY_BY: Array<{ value: SteadyReminderByChoice; label: string }> = [
  { value: 'text', label: 'Text' }, { value: 'push', label: 'App notification' }, { value: 'both', label: 'Both' },
];
export function SteadyReminderBy({ volunteerId, name, compact = false, disabled = false }: { volunteerId?: number; name?: string; compact?: boolean; disabled?: boolean }) {
  const qc = useQueryClient();
  const q = useDriverSettings(volunteerId);
  const cur: SteadyReminderByChoice = q.data?.data?.steadyReminderBy ?? 'text';
  const save = useMutation({
    mutationFn: (v: SteadyReminderByChoice) => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId), { method: 'PUT', body: JSON.stringify({ steadyReminderBy: v }) }),
    onSuccess: (r) => { qc.setQueryData(settingsKey(volunteerId), r); uiNotify('Saved.', 'ok'); },
    onError: (e) => uiNotify(driverError(e, "Couldn't save, try again."), 'err'),
  });
  if (!q.data) return null;
  const office = volunteerId != null;
  const hint = office
    ? `App notification needs the Zeh L'Zeh app with notifications on. If it can't reach ${name || 'them'}, we text them.`
    : "App notification needs the Zeh L'Zeh app with notifications on. If it can't reach you, we text you.";
  return (
    <div data-steady-reminder-by className={cx('mt-2 rounded-[12px] border border-line bg-cream/40', compact ? 'p-2' : 'p-3')}>
      <div className={cx('font-bold text-ink mb-1.5', compact ? 'text-[12.5px]' : 'text-[15px]')}>Steady pickup reminder by</div>
      <div className={compact ? 'flex flex-wrap gap-2' : 'space-y-2'} role="radiogroup">
        {STEADY_BY.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={cur === o.value} disabled={disabled || save.isPending}
                  onClick={() => { if (cur !== o.value) save.mutate(o.value); }}
                  className={cx('haptic flex items-center gap-2 text-left rounded-[10px] border px-3 py-2 font-bold disabled:opacity-60', compact ? 'text-[12.5px]' : 'w-full text-[15px]',
                                cur === o.value ? 'border-forest bg-sage/50 text-forest' : 'border-line bg-paper text-ink')}>
            <span className={cx('h-4 w-4 rounded-full border-2 shrink-0', cur === o.value ? 'border-forest bg-forest' : 'border-line')} aria-hidden />{o.label}
          </button>
        ))}
      </div>
      <div className={cx('mt-1.5 text-muted leading-snug', compact ? 'text-[12px]' : 'text-[14px]')}>{hint}</div>
    </div>
  );
}

/** Dec 22 client: "If WhatsApp isn't working, text me instead" — ON unless turned off. Shown only with WhatsApp ticked. */
function WaBackupChoice({ s, volunteerId, name, compact, textToo }: { s: DriverSettings; volunteerId?: number; name?: string; compact: boolean; textToo: boolean }) {
  const qc = useQueryClient();
  const office = volunteerId != null;
  const on = s.waBackupText !== false;
  const save = useMutation({
    mutationFn: (v: boolean) => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId), { method: 'PUT', body: JSON.stringify({ waBackupText: v }) }),
    onSuccess: (r) => { qc.setQueryData(settingsKey(volunteerId), r); uiNotify('Saved.', 'ok'); },
    onError: (e) => uiNotify(driverError(e, "Couldn't save, try again."), 'err'),
  });
  const who = name || 'this driver';
  const label = office ? `If WhatsApp isn't working, text ${who} instead` : "If WhatsApp isn't working, text me instead";
  const help = office
    ? `If WhatsApp isn't working on our side, ${who} gets a text instead so no pickup is missed.`
    : "If WhatsApp isn't working on our side, we'll text you instead so you don't miss pickups. You can turn this off.";
  return (
    <div data-wa-backup className={cx('mt-2 rounded-[12px] border border-line bg-cream/40', compact ? 'p-2' : 'p-3')}>
      <button type="button" role="switch" aria-checked={on} disabled={save.isPending} onClick={() => save.mutate(!on)}
              className="haptic w-full flex items-center gap-3 text-left disabled:opacity-60">
        <span className="flex-1 min-w-0">
          <span className={cx('block font-bold text-ink', compact ? 'text-[12.5px]' : 'text-[15px]')}>{'\u{1F7E2}'} {label}</span>
          <span className={cx('block text-muted leading-snug', compact ? 'text-[12px]' : 'text-[14px]')}>{help}</span>
          {textToo && <span className={cx('block text-muted leading-snug mt-0.5', compact ? 'text-[12px]' : 'text-[14px]')}>{office ? `${who} gets texts too, so this only matters if texts are turned off.` : 'You get texts too, so this only matters if you turn texts off.'}</span>}
        </span>
        <span className={cx('relative shrink-0 rounded-full transition', compact ? 'h-5 w-9' : 'h-7 w-12', on ? 'bg-forest' : 'bg-line')} aria-hidden>
          <span className={cx('absolute top-0.5 rounded-full bg-paper transition-all', compact ? 'h-4 w-4' : 'h-6 w-6', on ? (compact ? 'left-[18px]' : 'left-[22px]') : 'left-0.5')} />
        </span>
      </button>
    </div>
  );
}

export const shiftDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
export const prettyDay = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const day10 = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null);

// Oct 14 client: the office uses the same settings for a driver (volunteerId) — same API
// handler (/api/volunteers/:id/settings), same columns, so both sides always agree.
export type SetBy = { by: 'driver' | 'office'; name: string | null; at: string };
export type DriverSettingsFull = DriverSettings & { pauseSetBy?: SetBy | null; channelSetBy?: SetBy | null };
export const settingsUrl = (volunteerId?: number) => (volunteerId != null ? `/api/volunteers/${volunteerId}/settings` : '/api/me/settings');
export const settingsKey = (volunteerId?: number) => (volunteerId != null ? ['vol-settings', volunteerId] : ['me-settings']);
/** "set by the driver in the app on Oct 14" / "set by the office (Chaya) on Oct 14". */
export function setByLine(sb: SetBy | null | undefined): string {
  if (!sb) return '';
  const on = new Date(sb.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  return sb.by === 'office' ? `set by the office${sb.name ? ` (${sb.name})` : ''} on ${on}` : `set by the driver in the app on ${on}`;
}

export function useDriverSettings(volunteerId?: number) {
  return useQuery({ queryKey: settingsKey(volunteerId), queryFn: () => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId)), staleTime: 30_000, refetchOnWindowFocus: true });
}

/** Quiet hours as "10 PM–7 AM, 1 PM–3 PM" (from the server's "🌙 Quiet: …" line). */
export function quietShort(s: DriverSettings | undefined): string {
  const q = s?.texting?.quiet;
  return q ? q.replace(/^🌙\s*Quiet:\s*/, '').replace(/ – /g, '–') : '';
}

/** Pause: Away dates (today / a week) or the "until I turn it back on" switch (is_available). */
export function usePause(s: DriverSettingsFull | DriverSettings | undefined, volunteerId?: number, name?: string) {
  const qc = useQueryClient();
  const today = nyToday();
  const office = volunteerId != null;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: settingsKey(volunteerId) });
    if (office) { qc.invalidateQueries({ queryKey: ['volunteer-alerts', volunteerId] }); qc.invalidateQueries({ queryKey: ['admin-volunteers'] }); }
    else { qc.invalidateQueries({ queryKey: ['availability'] }); qc.invalidateQueries({ queryKey: ['volunteer-self'] }); }
  };
  const fail = (e: unknown) => uiNotify(driverError(e, "Couldn't save, try again."), 'err');
  const put = (body: Record<string, unknown>) => api<{ data: DriverSettingsFull }>(settingsUrl(volunteerId), { method: 'PUT', body: JSON.stringify(body) });
  const setAway = useMutation({
    mutationFn: (r: { vacationFrom?: string | null; vacationUntil?: string | null; isAvailable?: boolean }) => put(r),
    onSuccess: (r, body) => {
      qc.setQueryData(settingsKey(volunteerId), r); refresh();
      // Nov 6 client: Away dates changed → a steady driver is asked about his steady pickups those days.
      if (body.vacationFrom !== undefined || body.vacationUntil !== undefined) void askAwaySteady(qc, volunteerId, name);
    },
    onError: fail,
  });
  // Oct 14 client: "Until turned back on" / Resume now go through the same settings call
  // (the old /me/availability call sent a field that route ignored).
  const setAvail = useMutation({
    mutationFn: (on: boolean) => put({ isAvailable: on }),
    onSuccess: (r) => { qc.setQueryData(settingsKey(volunteerId), r); refresh(); },
    onError: fail,
  });

  const awayFrom = day10(s?.vacationFrom);
  const awayUntil = day10(s?.vacationUntil);
  const awayNow = !!(awayFrom || awayUntil) && (!awayFrom || awayFrom <= today) && (!awayUntil || today <= awayUntil);
  const until = s?.unavailableUntil ? new Date(s.unavailableUntil) : null;
  const officeUntil = !!until && until.getTime() > Date.now();
  const switchedOff = !!s && (!s.isAvailable || officeUntil);
  const paused = awayNow || switchedOff;
  // "until Thu, Oct 16" = the day messages start again (Away dates are inclusive).
  const resumeOn: string | null = switchedOff
    ? (officeUntil ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(until!) : null)
    : awayUntil ? shiftDay(awayUntil, 1) : null;
  const pausedLine = switchedOff
    ? (officeUntil ? `Paused until ${until!.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' })}` : 'Paused until you turn it back on')
    : !awayUntil ? 'Paused'
    : awayUntil === today ? 'Paused for today'
    : `Paused until ${prettyDay(shiftDay(awayUntil, 1))}`;
  // Oct 14 client: say plainly what Pause means.
  const pauseMeaning = office
    ? `No pickup messages until ${resumeOn ? prettyDay(resumeOn) : 'turned back on'}. They can still open the app and take pickups.`
    : `No pickup messages until ${resumeOn ? prettyDay(resumeOn) : 'you turn them back on'}. You can still open the app and take pickups.`;
  const setBy = setByLine((s as DriverSettingsFull | undefined)?.pauseSetBy);
  function resume() {
    // Resume now — one call: messages back on (+ clears today's Away dates).
    setAway.mutate({ isAvailable: true, ...(awayNow ? { vacationFrom: null, vacationUntil: null } : {}) });
  }
  // Oct 14 client: "Until a date…" — stored like "For a week" (Away from today through the
  // day before the chosen date), so it ends by itself: messages start again on that date.
  function pauseFor(kind: PauseChoice) {
    if (typeof kind === 'object') setAway.mutate({ vacationFrom: today, vacationUntil: shiftDay(kind.until, -1) });
    else if (kind === 'today') setAway.mutate({ vacationFrom: today, vacationUntil: today });
    else if (kind === 'week') setAway.mutate({ vacationFrom: today, vacationUntil: shiftDay(today, 6) });
    else setAvail.mutate(false);
  }
  return { paused, pausedLine: office && pausedLine === 'Paused until you turn it back on' ? 'Paused until turned back on' : pausedLine,
           pauseMeaning, setBy, resume, pauseFor, busy: setAway.isPending || setAvail.isPending };
}

/** Oct 14 client: { until: 'YYYY-MM-DD' } = the date pickup messages start again. */
export type PauseChoice = 'today' | 'week' | 'off' | { until: string };
const PAUSE_MAX_DAYS = 183; // about 6 months

/** "Pause pickup messages — for how long?" bottom sheet. */
export function PauseSheet({ onPick, onClose, busy }: { onPick: (k: PauseChoice) => void; onClose: () => void; busy?: boolean }) {
  // Oct 14 client: "Until a date…" → a date box (tomorrow … ~6 months).
  const today = nyToday();
  const minDay = shiftDay(today, 1), maxDay = shiftDay(today, PAUSE_MAX_DAYS);
  const [pickDate, setPickDate] = useState(false);
  const [date, setDate] = useState('');
  const dateOk = !!date && date >= minDay && date <= maxDay;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div data-pause-sheet className="w-full max-w-md rounded-t-[22px] bg-paper px-5 pt-5 pb-[calc(20px+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
        <div className="font-display font-semibold text-[20px] mb-1">Pause pickup messages</div>
        <div className="text-[15px] text-muted mb-3">No new pickup messages while paused. You can still open the app and take pickups. Messages about pickups you already took still come.</div>
        {pickDate ? (
          <div className="space-y-2.5">
            <label className="block">
              <div className="text-[15px] font-bold text-ink mb-1">Pause until</div>
              <DateInput value={date} onChange={setDate} min={minDay} max={maxDay}
                         className="w-full rounded-[12px] border-[1.4px] border-line bg-paper px-3.5 py-3 text-[16px] outline-none focus:border-forest" />
            </label>
            <div className={dateOk ? 'rounded-[12px] bg-sage/50 border border-sage-line px-3.5 py-2.5 text-[15px] text-ink leading-snug' : 'text-[14px] text-muted'}>
              {dateOk
                ? <>No pickup messages until <b>{prettyDay(date)}</b>. They start again that day by themselves.</>
                : date ? `Pick a day from ${prettyDay(minDay)} to ${prettyDay(maxDay)}.` : 'Pick the day messages should start again.'}
            </div>
            <button onClick={() => { if (dateOk) { onPick({ until: date }); onClose(); } }} disabled={busy || !dateOk}
                    className="haptic w-full min-h-[52px] rounded-[14px] bg-forest text-paper text-[17px] font-bold disabled:opacity-50">
              {dateOk ? `Pause until ${prettyDay(date)}` : 'Pause'}
            </button>
            <button onClick={() => setPickDate(false)} className="haptic w-full min-h-[52px] rounded-[14px] text-muted text-[16px] font-bold">
              Back
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {([['today', 'For today'], ['week', 'For a week'], ['off', 'Until I turn it back on']] as const).map(([k, label]) => (
              <button key={k} onClick={() => { onPick(k); onClose(); }} disabled={busy}
                      className="haptic w-full min-h-[52px] rounded-[14px] border border-forest/40 bg-sage text-forest text-[17px] font-bold disabled:opacity-60">
                {label}
              </button>
            ))}
            <button onClick={() => setPickDate(true)} disabled={busy}
                    className="haptic w-full min-h-[52px] rounded-[14px] border border-forest/40 bg-sage text-forest text-[17px] font-bold disabled:opacity-60">
              Until a date…
            </button>
            <button onClick={onClose} className="haptic w-full min-h-[52px] rounded-[14px] text-muted text-[16px] font-bold">
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Oct 14 client: what Pause means + "Resume now" (Home and Settings). */
// Oct 14 client: the office sees who paused and when; the driver sees it only when the office did it.
export function PausedBox({ pause, onChange, office = false }: { pause: ReturnType<typeof usePause>; onChange?: () => void; office?: boolean }) {
  const showSetBy = !!pause.setBy && (office || pause.setBy.startsWith('set by the office'));
  return (
    <div data-paused-box className="rounded-[14px] border border-amber/50 bg-amber-soft px-3.5 py-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 min-w-0 text-[16px] font-bold text-ink">⏸ {pause.pausedLine}{showSetBy && <span className="font-normal text-ink/75"> — {pause.setBy}</span>}</span>
        {onChange && (
          <button onClick={onChange} className="haptic shrink-0 min-h-[44px] px-2 text-[15px] font-bold text-forest underline underline-offset-2">Change</button>
        )}
      </div>
      <div className="mt-0.5 text-[15px] text-ink/85 leading-snug">{pause.pauseMeaning}</div>
      <button onClick={pause.resume} disabled={pause.busy}
              className="haptic mt-2.5 w-full min-h-[48px] rounded-[12px] bg-forest text-paper text-[16px] font-bold disabled:opacity-60">Resume now</button>
    </div>
  );
}

/** Small "new" tag (WhatsApp is still being tested by the owner). */
// Oct 14 client: "new" tags go away by themselves 2 weeks after go-live (Oct 28, 2026).
export const NEW_TAGS_UNTIL = '2026-10-28';
export function NewTag() {
  if (new Date().toISOString().slice(0, 10) >= NEW_TAGS_UNTIL) return null;
  return <span className="ml-1.5 inline-block rounded-full bg-clay px-2 py-0.5 align-middle text-[11px] font-extrabold uppercase tracking-[.05em] text-paper">new</span>;
}

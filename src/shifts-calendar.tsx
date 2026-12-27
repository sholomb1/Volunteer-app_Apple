/**
 * Oct 13 client: Shifts as a week calendar (Yakov: "set up the shifts to be
 * seen as a calendar like the pickups"). Same look as Pickups -> Calendar
 * week view: 7 day columns, today highlighted, cards with time / name /
 * status pill. Real shifts come from /api/shifts?from&to; open template
 * slots (Dispatchers -> Shift template, nobody on them this week) come from
 * /api/dispatcher-shifts/weekly and show as "OPEN — needs a dispatcher".
 * Editing / creating reuses the Shifts panel's own dialogs via callbacks.
 * Oct 16 client: the week frame (WeekCalendarShell), the Calendar | List
 * switch and the card look (PILL / CalendarCardFrame) are shared with the
 * Center Help calendar (center-help-schedule.tsx), "really the same as the dispatcher".
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { shifts as shiftsApi, dispatcherShifts, type DispWeeklyRow } from './api';
import { cx } from './design';
import { nyToday, nyTodayLocal, nyDayOf, nyHourOf, nyWallAt } from './time-format'; // Dec 24 bug: New York time, not the phone's clock

export type ShiftsView = 'calendar' | 'list';
const VIEW_KEY = 'zlz.shifts.view';

// Oct 13 client: remember Calendar | List per device (Calendar default).
// Oct 16: storageKey lets Center Help remember its own choice.
export function readShiftsView(storageKey: string = VIEW_KEY): ShiftsView {
  try {
    const v = localStorage.getItem(storageKey);
    return v === 'list' ? 'list' : 'calendar';
  } catch { return 'calendar'; }
}
export function writeShiftsView(v: ShiftsView, storageKey: string = VIEW_KEY) {
  try { localStorage.setItem(storageKey, v); } catch { /* private mode etc. */ }
}

export function ShiftsViewToggle({ value, onChange, storageKey = VIEW_KEY, label = 'Shifts view' }: {
  value: ShiftsView; onChange: (v: ShiftsView) => void; storageKey?: string; label?: string;
}) {
  const opts: Array<{ k: ShiftsView; label: string }> = [{ k: 'calendar', label: 'Calendar' }, { k: 'list', label: 'List' }];
  return (
    <div className="inline-flex rounded-[10px] border border-line bg-paper overflow-hidden" role="tablist" aria-label={label}>
      {opts.map((o) => (
        <button key={o.k} role="tab" aria-selected={value === o.k}
                onClick={() => { writeShiftsView(o.k, storageKey); onChange(o.k); }}
                className={cx('haptic px-3 py-1.5 text-[12.5px] font-bold',
                              value === o.k ? 'bg-forest text-paper' : 'text-ink hover:bg-cream')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── local-date helpers (same convention as the Shifts panel: LOCAL day) ──
export const pad = (n: number) => String(n).padStart(2, '0');
export function dayKey(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function sundayOf(d: Date): Date { const o = new Date(d); o.setHours(0, 0, 0, 0); o.setDate(o.getDate() - o.getDay()); return o; }
export function plusDays(d: Date, n: number): Date { const o = new Date(d); o.setDate(o.getDate() + n); return o; }
export function fmtT(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/New_York' }); // Dec 24 bug: New York time
}
export function blockName(iso: string, section?: string | null): string {
  if (section === 'motzei_shabbos') return 'Motzei Shabbos';
  const h = nyHourOf(iso);
  if (h < 5) return 'Overnight';
  if (h < 9) return 'Early morning';
  if (h < 12) return 'Morning';
  if (h < 17) return 'Afternoon';
  if (h < 21) return 'Evening';
  return 'Night';
}
function weekLabel(start: Date): string {
  const end = plusDays(start, 6);
  const sm = start.toLocaleDateString('en-US', { month: 'long' });
  const em = end.toLocaleDateString('en-US', { month: 'long' });
  return sm === em && start.getFullYear() === end.getFullYear()
    ? `${sm} ${start.getDate()}–${end.getDate()}, ${end.getFullYear()}`
    : `${sm} ${start.getDate()} – ${em} ${end.getDate()}, ${end.getFullYear()}`;
}

type Card = {
  key: string;
  startsAt: string;
  endsAt: string;
  name: string;
  shifts: any[];            // empty = open template slot
  status: 'open' | 'assigned' | 'on' | 'done';
  past: boolean;
};

export const PILL: Record<Card['status'], { pill: string; bar: string; label: string }> = {
  open:     { pill: 'bg-clay/10 text-clay border border-clay/40',               bar: 'border-clay',        label: 'Open' },
  assigned: { pill: 'bg-sage/40 text-forest-deep border border-forest/30',      bar: 'border-forest',      label: 'Assigned' },
  on:       { pill: 'bg-amber/15 text-forest-deep border border-amber/50',      bar: 'border-amber',       label: 'On shift' },
  done:     { pill: 'bg-forest/15 text-forest-deep border border-forest/40',    bar: 'border-forest-deep', label: '✓ Done' },
};

export type ShiftActions = {
  onEdit: (shift: any) => void;
  onSignIn: (shift: any) => void;
  onSignOut: (shift: any) => void;
  onCancel: (shift: any) => void;   // panel shows the same confirm as the list
};

/**
 * Oct 16 client: the week frame shared by Shifts and Center Help — ◀ Today ▶,
 * the week title, a summary on the right, 7 day columns on a computer and one
 * day under the other on a phone; "+" per day and click-empty-space to add.
 */
export function WeekCalendarShell<C extends { key: string }>({ anchor, setAnchor, byDay, summary, error, canEdit, onNewDay, renderCard, emptyText, addTitle, fitDays }: {
  anchor: Date;
  setAnchor: (d: Date) => void;
  byDay: Record<string, C[]>;
  summary: ReactNode;
  error?: ReactNode;
  canEdit: boolean;
  onNewDay: (d: Date) => void;
  renderCard: (c: C, compact: boolean) => ReactNode;
  emptyText: string;           // e.g. "No shifts"
  addTitle: string;            // e.g. "New shift on this day"
  // Nov 30 Yakov (driver Center help): "I rather like it one next to the other, maybe only put the next three days
  // or maybe 4, how much is fitting in". Days side by side from `anchor` (today), as many as fit (3–7); ◀ ▶ move by that many.
  fitDays?: boolean;
}) {
  const [boxW, setBoxW] = useState<number>(() => (typeof window === 'undefined' ? 1024 : window.innerWidth));
  const fitN = Math.max(3, Math.min(7, Math.floor((boxW - 24 + 6) / (118 + 6))));
  const days = Array.from({ length: fitDays ? fitN : 7 }, (_, i) => plusDays(anchor, i));
  const todayKey = nyToday();
  // Nov 26 client (Yakov, office "You're seeing the driver app"): pick the layout by the width of THIS box, not the
  // whole screen, so a phone-sized box on a computer shows one day under the other, like a real phone.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [wide, setWide] = useState<boolean>(() => typeof window === 'undefined' || window.innerWidth >= 768);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth >= 700; setWide((x) => (x === w ? x : w)); setBoxW(el.clientWidth); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const newOn = (d: Date) => { if (canEdit) onNewDay(d); };

  const header = (d: Date, compact?: boolean) => {
    const today = dayKey(d) === todayKey;
    return (
      <div className={cx('px-2 py-1.5 border-b border-line flex items-start justify-between gap-1', today && 'bg-sage/40')}>
        <div className={cx(compact && 'flex items-baseline gap-2')}>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[.05em] text-muted">
            {d.toLocaleDateString('en-US', { weekday: 'short' })}
          </div>
          <div className={cx('font-display font-bold text-[16px] leading-none mt-0.5', today ? 'text-forest-deep' : 'text-ink')}>
            {d.getDate()}
            {today && <span className="ml-1 inline-block h-[3px] w-[16px] rounded-full bg-forest align-middle" />}
          </div>
        </div>
        {canEdit && (
          <button onClick={() => newOn(d)} title={addTitle} aria-label={addTitle}
                  className="haptic h-6 w-6 grid place-items-center rounded-[7px] border border-line bg-paper text-forest hover:bg-cream">
            <Plus size={13} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div ref={boxRef} className="rounded-[14px] border border-line bg-paper p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <button onClick={() => setAnchor(plusDays(anchor, fitDays ? -fitN : -7))} title={fitDays ? 'Earlier days' : 'Previous week'}
                    className="haptic h-8 w-8 grid place-items-center rounded-[8px] border border-line bg-paper hover:bg-cream">
              <ChevronLeft size={16} />
            </button>
            <button onClick={() => { const t = nyTodayLocal(); setAnchor(fitDays ? t : sundayOf(t)); }}
                    className="haptic h-8 px-3 text-[12.5px] font-bold rounded-[8px] border border-line bg-paper hover:bg-cream">
              Today
            </button>
            <button onClick={() => setAnchor(plusDays(anchor, fitDays ? fitN : 7))} title={fitDays ? 'Later days' : 'Next week'}
                    className="haptic h-8 w-8 grid place-items-center rounded-[8px] border border-line bg-paper hover:bg-cream">
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="font-display font-bold text-[16px] text-ink">
            {fitDays
              ? `${anchor.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} – ${plusDays(anchor, fitN - 1).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`
              : <>{dayKey(anchor) === dayKey(sundayOf(nyTodayLocal())) ? 'This week · ' : ''}{weekLabel(anchor)}</>}
          </div>
        </div>
        {/* Nov 30: the summary counts the whole week, so not with fitDays (only 3–4 days show) */}
        {!fitDays && <div className="text-[11.5px] text-muted">{summary}</div>}
      </div>
      {error && (
        <div className="mb-2 rounded-[10px] border border-clay/40 bg-clay/10 px-3 py-2 text-[12.5px] text-clay">{error}</div>
      )}

      {/* Nov 30 Yakov: the days that fit, side by side (no sideways scroll). */}
      {fitDays && <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${fitN}, minmax(0, 1fr))` }}>
        {days.map((d) => {
          const cards = byDay[dayKey(d)] ?? [];
          return (
            <div key={dayKey(d)} className="rounded-[12px] border border-line bg-paper overflow-hidden flex flex-col min-h-[150px] min-w-0">
              {header(d)}
              <div className="flex-1 min-h-0 p-1 space-y-1.5">
                {cards.length === 0
                  ? <div className="text-[11px] text-muted text-center py-4 italic">{emptyText}</div>
                  : cards.map((c) => <div key={c.key}>{renderCard(c, true)}</div>)}
              </div>
            </div>
          );
        })}
      </div>}

      {/* Desktop / tablet: 7 columns like Pickups -> Calendar (scrolls sideways if narrow). */}
      {!fitDays && wide && <div className="overflow-x-auto">
        <div className="grid grid-cols-7 gap-2 min-w-[770px]">
          {days.map((d) => {
            const cards = byDay[dayKey(d)] ?? [];
            return (
              <div key={dayKey(d)} className="rounded-[14px] border border-line bg-paper overflow-hidden flex flex-col min-h-[360px]">
                {header(d)}
                <div onClick={(e) => { if (e.target === e.currentTarget) newOn(d); }}
                     title={canEdit ? `Click empty space to add on this day` : undefined}
                     className={cx('flex-1 min-h-0 p-1.5 space-y-1.5', canEdit && 'cursor-copy')}>
                  {cards.length === 0 ? (
                    <div onClick={() => newOn(d)} className="text-[11px] text-muted text-center py-4 italic">{emptyText}</div>
                  ) : cards.map((c) => <div key={c.key}>{renderCard(c, true)}</div>)}
                </div>
              </div>
            );
          })}
        </div>
      </div>}

      {/* Phone (or a phone-sized box): one day under the other. */}
      {!fitDays && !wide && <div className="space-y-2">
        {days.map((d) => {
          const cards = byDay[dayKey(d)] ?? [];
          return (
            <div key={dayKey(d)} className="rounded-[14px] border border-line bg-paper overflow-hidden">
              {header(d, true)}
              <div className="p-1.5 space-y-1.5">
                {cards.length === 0 ? (
                  <button onClick={() => newOn(d)} disabled={!canEdit}
                          className="haptic block w-full text-[11.5px] text-muted text-center py-2 italic">
                    {emptyText}{canEdit ? ' · tap to add' : ''}
                  </button>
                ) : cards.map((c) => <div key={c.key}>{renderCard(c, false)}</div>)}
              </div>
            </div>
          );
        })}
      </div>}
    </div>
  );
}

/** Oct 16: sort cards per local day by start, end, key (shared by both calendars). */
export function groupByDay<C extends { key: string; startsAt: string; endsAt: string }>(cards: C[]): Record<string, C[]> {
  const m: Record<string, C[]> = {};
  for (const c of cards) (m[nyDayOf(c.startsAt)] ??= []).push(c); // Dec 24 bug: New York day
  for (const k of Object.keys(m)) m[k]!.sort((a, b) =>
    (new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
    || (new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime())
    || a.key.localeCompare(b.key));
  return m;
}

/** Oct 16: the card body both calendars use — colored left bar, time, a title line, a sub line, pill + count; an optional action row. */
export function CalendarCardFrame({ status, past, open, compact, title, onOpen, time, badge, main, sub, count, children }: {
  status: Card['status']; past: boolean; open: boolean; compact?: boolean; title: string; onOpen: () => void;
  time: string; badge?: ReactNode; main: ReactNode; sub: ReactNode; count: string; children?: ReactNode;
}) {
  const p = PILL[status];
  return (
    <div className={cx('rounded-[10px] bg-paper border border-line border-l-4', p.bar, past && !open && 'opacity-60',
                       open && 'ring-2 ring-forest/40')}>
      <div role="button" tabIndex={0} onClick={onOpen}
           onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
           title={title}
           className={cx('haptic block w-full text-left rounded-[10px] hover:bg-cream/60 cursor-pointer',
                         compact ? 'px-2 py-1.5' : 'px-3 py-2')}>
        <div className="flex items-center justify-between gap-1">
          <span className={cx('font-bold text-forest-deep', compact ? 'text-[11px]' : 'text-[12.5px]')}>{time}</span>
          {badge}
        </div>
        {main}
        <div className={cx('text-muted leading-tight mt-0.5', compact ? 'text-[10.5px]' : 'text-[11.5px]')}>{sub}</div>
        <div className="flex items-center justify-between gap-1 mt-1">
          <span className={cx('inline-block rounded-full px-1.5 py-0.5 font-extrabold uppercase tracking-[.05em]', p.pill,
                              compact ? 'text-[9.5px]' : 'text-[10.5px]')}>
            {p.label}
          </span>
          <span className={cx('text-muted', compact ? 'text-[10.5px]' : 'text-[11.5px]')}>{count}</span>
        </div>
      </div>
      {children}
    </div>
  );
}

export function ShiftsWeekCalendar({ search, canEdit, onNew, actions }: {
  search: string;
  canEdit: boolean;
  onNew: (prefillLocal: string) => void;   // yyyy-mm-ddTHH:mm (local)
  actions: ShiftActions;
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<Date>(() => sundayOf(nyTodayLocal()));
  const from = dayKey(anchor);
  const to = dayKey(plusDays(anchor, 6));
  // queryKey starts with 'shifts' so the panel's invalidateQueries(['shifts']) refreshes it.
  const list = useQuery({ queryKey: ['shifts', 'week', from], queryFn: () => shiftsApi.list(from, to), refetchInterval: 30_000 });
  const slots = useQuery({ queryKey: ['shifts', 'slots', from], queryFn: () => dispatcherShifts.weekly(from), staleTime: 30_000 });

  const byDay = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const nowMs = Date.now();
    const sectionByStart = new Map<string, string>();
    for (const r of (slots.data?.data ?? []) as DispWeeklyRow[]) sectionByStart.set(new Date(r.startAt).toISOString(), r.section);
    // One card per shift (one dispatcher per shift, like the list); overlapping
    // shifts on a day simply stack, sorted by start time.
    const cards: Card[] = [];
    for (const s of (list.data?.data ?? [])) {
      if (needle && !JSON.stringify(s).toLowerCase().includes(needle)) continue;
      const st: Card['status'] = s.signed_out_at ? 'done' : s.signed_in_at ? 'on' : 'assigned';
      cards.push({
        key: `s:${s.id}`, startsAt: s.starts_at, endsAt: s.ends_at,
        name: blockName(s.starts_at, sectionByStart.get(new Date(s.starts_at).toISOString())),
        shifts: [s], status: st, past: new Date(s.ends_at).getTime() < nowMs,
      });
    }
    if (!needle || 'open'.includes(needle) || 'needs a dispatcher'.includes(needle)) {
      for (const r of (slots.data?.data ?? []) as DispWeeklyRow[]) {
        if (r.shiftId != null) continue;
        cards.push({
          key: `o:${r.slotId}`, startsAt: r.startAt, endsAt: r.endAt,
          name: blockName(r.startAt, r.section), shifts: [], status: 'open',
          past: new Date(r.endAt).getTime() < nowMs,
        });
      }
    }
    return groupByDay(cards);
  }, [list.data, slots.data, search]);

  const all = Object.values(byDay).flat();
  const openCount = all.filter((c) => c.status === 'open' && !c.past).length;

  function openCard(c: Card) {
    // Real shift: toggle the small Sign in / Edit / Cancel menu on the card.
    if (c.shifts.length > 0) { setMenuFor((k) => (k === c.key ? null : c.key)); return; }
    // Open slot: start a New shift prefilled at that slot's date + time.
    if (canEdit) onNew(nyWallAt(c.startsAt).replace(' ', 'T')); // Dec 24 bug: New York time
  }

  const shiftCount = all.filter((c) => c.status !== 'open').length;
  return (
    <WeekCalendarShell<Card>
      anchor={anchor} setAnchor={setAnchor} byDay={byDay} canEdit={canEdit}
      onNewDay={(d) => onNew(`${dayKey(d)}T09:30`)}
      emptyText="No shifts" addTitle="New shift on this day"
      summary={list.isLoading ? 'Loading…' : (
        <>
          {shiftCount} shift{shiftCount === 1 ? '' : 's'}
          {openCount > 0 && <> · <span className="font-bold text-clay">{openCount} open</span></>}
        </>
      )}
      error={list.isError ? <>Couldn't load shifts. {(list.error as any)?.message ?? ''}</> : undefined}
      renderCard={(c, compact) => (
        <ShiftCard c={c} compact={compact} open={menuFor === c.key} canEdit={canEdit} actions={actions}
                   onOpen={() => openCard(c)} onClose={() => setMenuFor(null)} />
      )} />
  );
}

function ShiftCard({ c, compact, open, canEdit, actions, onOpen, onClose }: {
  c: Card; compact?: boolean; open: boolean; canEdit: boolean; actions: ShiftActions;
  onOpen: () => void; onClose: () => void;
}) {
  const isOpen = c.status === 'open';
  const sh = c.shifts[0];
  const who = sh ? ([sh.first_name, sh.last_name].filter(Boolean).join(' ') || 'Dispatcher') : '';
  const btn = 'haptic text-[11px] font-bold px-2 py-1 rounded-[8px]';
  return (
    <CalendarCardFrame
      status={c.status} past={c.past} open={open} compact={compact} onOpen={onOpen}
      title={isOpen ? 'Open shift — click to add a dispatcher' : 'Click for Sign in / Edit / Cancel'}
      time={`${fmtT(c.startsAt)}–${fmtT(c.endsAt)}`}
      badge={sh?.recurring_shift_id != null && (
        <span className="text-[9px] font-extrabold uppercase tracking-[.05em] bg-sage text-forest px-1.5 py-[1px] rounded-full">Series</span>
      )}
      main={isOpen ? (
        <div className={cx('font-extrabold text-clay mt-0.5 leading-tight', compact ? 'text-[11px]' : 'text-[12.5px]')}>
          OPEN — needs a dispatcher
        </div>
      ) : (
        <div className={cx('font-bold text-ink leading-tight mt-0.5 break-words', compact ? 'text-[12px]' : 'text-[13.5px]')}>
          <bdi dir="auto">{who}</bdi>
        </div>
      )}
      sub={<>Shift · {c.name}</>}
      count={`${c.shifts.length} of 1`}>
      {/* Oct 13 client: same Sign in / Edit / Cancel as the list row. */}
      {open && sh && (
        <div className="border-t border-line px-1.5 py-1.5 flex flex-wrap items-center gap-1">
          {!sh.signed_in_at && !sh.signed_out_at && (
            <button onClick={() => { actions.onSignIn(sh); onClose(); }}
                    className={cx(btn, 'text-forest border border-forest/40 bg-sage/40')}>Sign in</button>
          )}
          {sh.signed_in_at && !sh.signed_out_at && (
            <button onClick={() => { actions.onSignOut(sh); onClose(); }}
                    className={cx(btn, 'text-clay border border-clay/40 bg-clay-soft/60')}>Sign out</button>
          )}
          <button onClick={() => { actions.onEdit(sh); onClose(); }}
                  className={cx(btn, 'text-forest border border-line hover:bg-cream')}>Edit</button>
          {canEdit && (
            <button onClick={() => { actions.onCancel(sh); onClose(); }}
                    className={cx(btn, 'text-clay hover:bg-clay/10')}>Cancel</button>
          )}
        </div>
      )}
    </CalendarCardFrame>
  );
}

/**
 * Volunteer Home — Oct 6 client redesign: your pickups today first (Navigate /
 * Call), then what's open now with a Take button, then one line for later &
 * tomorrow. The fake map, colored count boxes and 24-hour recap are gone;
 * location sharing moved to My profile.
 * Oct 14 client: the "Getting pickup texts" switch was misleading — now a short
 * status line with the real setting ("📩 Pickups by: Text · Quiet 10 PM–7 AM",
 * "Pickups by: WhatsApp", "Paused until Sun, Oct 19"), a quick Pause / Resume,
 * and Change → Settings. Open = the driver queue (pickups open 2 hours before
 * their time), so there is no "Later & tomorrow" line any more; the driver's
 * own upcoming pickups are under Coming up.
 * Nov 3 Yakov: header = full name + unit # (no "Shalom"); the "Pickups by … Change"
 * status row is gone (Settings has it); "Coming up" is titled "My pickups".
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, MapPin } from 'lucide-react';
import { volunteer, centerHelp, CENTER_HELP_TASK_LABELS, FILTER_BLOCKED_TEXT, type CenterHelpInstance, type AuthUser, type MyPickup } from '../api';
import { AppBar, Avatar, FadeUp, Skeleton, cx } from '../design';
import { useLocationReporting, getTrackingEnabled, setTrackingEnabled } from '../location-reporter';
import { nyToday, nyTodayLocal } from '../time-format';
import { DriverCard, useTakePickup, fmtWhenLine, storeName } from './driver-card';
import { uiConfirm } from '../ui-dialogs';
import { WeekCalendarShell, CalendarCardFrame, groupByDay, dayKey, plusDays, fmtT, blockName } from '../shifts-calendar';

const DONE = new Set(['completed', 'delivered', 'cancelled', 'missed']);
// Oct 9 client: same "finished" rule as the Mine tab — the pickup is over, or
// this driver's part of it is done.
const isMineDone = (p: MyPickup) => DONE.has(p.status) || p.assignment_status === 'completed';
const shiftDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

export function VolunteerHome({ user }: { user: AuthUser }) {
  const nav = useNavigate();
  const open = useQuery({ queryKey: ['open'], queryFn: volunteer.open, refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 5_000 }); // Dec 24 speed: 30 s (was 15), paused while hidden
  const mine = useQuery({ queryKey: ['mine'], queryFn: volunteer.mine, refetchOnWindowFocus: true, staleTime: 5_000 });
  const { take, busy } = useTakePickup();

  const today = nyToday();
  const initials  = (user.firstName?.[0] ?? '') + (user.lastName?.[0] ?? '');
  // Nov 3 Yakov: the name on the driver record (the login's name until it loads) + unit #.
  const fullName = String(mine.data?.profile?.name ?? '').trim() || `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || 'Welcome';
  const unit = mine.data?.profile?.unitNumber != null && String(mine.data.profile.unitNumber).trim() !== '' ? String(mine.data.profile.unitNumber).trim() : '';

  // Your pickups: anything you have that isn't finished, up to today (incl. last night's).
  const myOpen = (mine.data?.data ?? [])
    .filter((p: MyPickup) => !isMineDone(p))
    .sort((a, b) => (`${a.scheduled_date}${a.scheduled_time}` < `${b.scheduled_date}${b.scheduled_time}` ? -1 : 1));
  const myToday = myOpen.filter((p) => String(p.scheduled_date).slice(0, 10) <= today);
  // Oct 9 client: "Coming up" — your own pickups in the next 3 days (max 3).
  const comingUp = myOpen
    .filter((p) => { const d = String(p.scheduled_date).slice(0, 10); return d > today && d <= shiftDay(today, 3); })
    .slice(0, 3);
  // Oct 14 client: the Open list is the driver queue (a pickup opens 2 hours before its
  // time, late / reposted ones stay), so everything in it is "open now" — no Later line.
  const openNow = open.data?.data ?? [];
  const loadFailed = (open.isError && !open.data) || (mine.isError && !mine.data);

  // Nov 3 Yakov: no "Pickups by … · Change" / pause row on Home (Settings has it).

  return (
    <div className="min-h-screen pb-[80px]">
      <AppBar title="Zeh L'Zeh" right={<Avatar initials={initials} />} />
      <main className="px-5">
        <FadeUp>
          {/* Nov 3 Yakov: full name + unit number ("Yakov Taub #20"), no "Shalom". */}
          <div className="font-display font-semibold text-[24px] leading-tight"><bdi dir="auto">{fullName}</bdi>{unit ? ` #${unit}` : ''}</div>
          {/* Dec 24 Yakov: Announcements / Feedback / Member directory moved to the side menu (☰). */}
        </FadeUp>


        {/* Your pickups */}
        {myToday.length > 0 && (
          <FadeUp delay={0.04}>
            <SectionTitle>Today</SectionTitle>
            <div className="space-y-2.5">
              {myToday.map((p) => (
                <DriverCard key={p.assignment_id ?? p.pickup_instance_id} p={p} mine onOpen={() => nav(`/pickup/mine/${p.pickup_instance_id}`)} />
              ))}
            </div>
          </FadeUp>
        )}

        {/* Oct 9 client: Coming up — your own pickups tomorrow and the next few days. */}
        {comingUp.length > 0 && (
          <FadeUp delay={0.06}>
            <SectionTitle>My pickups</SectionTitle>{/* Nov 3 Yakov: was "Coming up" (same list) */}
            <div className="rounded-[16px] border border-line bg-paper divide-y divide-line overflow-hidden">
              {comingUp.map((p) => (
                <button key={p.assignment_id ?? p.pickup_instance_id} onClick={() => nav(`/pickup/mine/${p.pickup_instance_id}`)}
                        className="haptic w-full min-h-[48px] flex items-center justify-between gap-3 px-4 py-2.5 text-left">
                  <span className="min-w-0 text-[15px]">
                    <span className="font-bold text-forest">{fmtWhenLine(p.scheduled_date, p.scheduled_time)}</span>
                    <span className="text-ink/80"> — <bdi dir="auto">{storeName(p)}</bdi></span>
                  </span>
                  <ArrowRight size={16} className="shrink-0 text-muted" />
                </button>
              ))}
            </div>
          </FadeUp>
        )}

        {/* Open now */}
        <FadeUp delay={0.08}>
          <SectionTitle>
            {open.isLoading ? 'Open now' : openNow.length === 0 ? 'Open now' : `Open now · ${openNow.length} need${openNow.length === 1 ? 's' : ''} a driver`}
          </SectionTitle>
          {open.isLoading ? (
            <div className="space-y-2.5">{[0, 1].map((i) => <Skeleton key={i} className="h-28 rounded-[16px]" />)}</div>
          ) : loadFailed ? (
            // Oct 9 client: no signal is not "nothing open".
            <LoadError onRetry={() => { open.refetch(); mine.refetch(); }} busy={open.isFetching || mine.isFetching} error={(open.isError && !open.data ? open.error : null) ?? mine.error} what="pickups" />
          ) : openNow.length === 0 ? (
            <div className="rounded-[16px] border border-line bg-paper px-4 py-6 text-center text-[13.5px] text-muted">
              Nothing open right now. We'll text you when something comes in.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openNow.map((p) => (
                <DriverCard key={p.pickup_instance_id} p={p} busy={busy}
                            onOpen={() => nav(`/pickup/open/${p.pickup_instance_id}`)} onTake={() => take(p)} />
              ))}
            </div>
          )}
        </FadeUp>

        <FadeUp delay={0.12}>
          {/* Oct 31 client: Food to handle is office-only for now (no link in the driver view). */}
          <CenterHelpSectionForVolunteer />
        </FadeUp>
      </main>
    </div>
  );
}

// Oct 14 client: the API's 404 "no volunteer profile (linked to this login)" = this login has
// no driver record. Only THAT may say "not connected"; any other failure says what went wrong.
export const NOT_LINKED_TEXT = "Your login isn't connected to your volunteer profile yet. Please call the office.";
export function isNotLinked(err: unknown): boolean {
  const e = err as { status?: number; message?: string; body?: { error?: string } } | null | undefined;
  return e?.status === 404 && /no volunteer profile/i.test(`${e?.body?.error ?? ''} ${e?.message ?? ''}`);
}

/** Oct 9 client: shown when a load fails — never "Nothing open".
 *  Oct 14 client: pass `error` to say the real reason (no signal / internet filter / not connected / server message). */
export function LoadError({ onRetry, busy, error, what }: { onRetry: () => void; busy?: boolean; error?: unknown; what?: string }) {
  const e = error as (Error & { status?: number; filterBlocked?: boolean }) | null | undefined;
  const msg = String(e?.message ?? '').trim();
  const notLinked = isNotLinked(e);
  const noSignal = !e || e.status === 0 || e instanceof TypeError || /failed to fetch|load failed|network|can't reach the server/i.test(msg);
  const text = notLinked ? NOT_LINKED_TEXT
    : e?.filterBlocked ? FILTER_BLOCKED_TEXT
    : noSignal ? "Can't connect — check your signal."
    : `Couldn't load ${what ?? 'this'} — ${(msg || 'something went wrong').replace(/\.$/, '')}.`;
  return (
    <div className="rounded-[16px] border border-line bg-paper px-4 py-6 text-center mt-3">
      <div className="text-[16px] font-bold text-ink">{text}</div>
      {!notLinked && (
        <button onClick={onRetry} disabled={busy}
                className="haptic mt-3 w-full min-h-[52px] rounded-[14px] bg-forest text-paper text-[17px] font-bold disabled:opacity-60">
          {busy ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="text-[14px] font-extrabold uppercase tracking-[.05em] text-muted mt-5 mb-2">{children}</div>;
}

/** Oct 6: "Share your location" moved here from Home — shown on My profile. */
export function LocationShareCard() {
  const [tracking, setTracking] = useState<boolean>(() => getTrackingEnabled());
  useEffect(() => {
    const onChange = (e: Event) => setTracking((e as CustomEvent).detail?.enabled === true);
    window.addEventListener('vp:tracking-changed', onChange as any);
    return () => window.removeEventListener('vp:tracking-changed', onChange as any);
  }, []);
  const status = useLocationReporting(tracking);
  function toggle() { const next = !tracking; setTrackingEnabled(next); setTracking(next); }
  return (
    <button onClick={toggle}
            className={cx('haptic w-full mt-3 rounded-[14px] border px-4 py-3 flex items-center gap-3 text-left',
                          tracking ? 'bg-sage border-sage-line' : 'bg-paper border-line')}>
      <span className={cx('grid h-9 w-9 place-items-center rounded-full shrink-0', tracking ? 'bg-forest text-paper' : 'bg-cream text-muted')}>
        <MapPin size={17} />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold text-[14px]">{tracking ? 'Sharing your location' : 'Share your location'}</span>
        <span className={cx('block text-[13px]', status.lastError ? 'text-clay' : 'text-muted')}>
          {status.lastError ? `Problem: ${status.lastError}` : tracking ? 'The office sees you on the map while the app is open.' : 'Off. Tap to let the office see you on the map.'}
        </span>
      </span>
      <span className={cx('relative inline-block w-10 h-6 rounded-full transition shrink-0', tracking ? 'bg-forest' : 'bg-line')}>
        <span className={cx('absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-paper shadow transition', tracking && 'translate-x-4')} />
      </span>
    </button>
  );
}

// batch abc801 Aug 9 — Center Help schedule (only shows when there is something).
// Nov 20 Yakov: "Can you change this to a calendar style? like we see it" — the same week
// calendar as the office (Center Help → Calendar): ◀ Today ▶, one day under the other on a
// phone, the same cards (time, kind, Open / Assigned, "1 of 2"), with Sign up on the card.
// Drivers see counts only, not who else signed up.
type VolChCard = { key: string; startsAt: string; endsAt: string; inst: CenterHelpInstance; status: 'open' | 'assigned' | 'done'; past: boolean };
function CenterHelpSectionForVolunteer() {
  const qc = useQueryClient();
  // Nov 30 Yakov: starts today, the days that fit side by side (fitDays below)
  const [anchor, setAnchor] = useState<Date>(() => nyTodayLocal()); // Dec 24 bug: New York today
  const from = dayKey(anchor), to = dayKey(plusDays(anchor, 6));
  // Any center help coming up (30 days)? If none, the section stays hidden, as before.
  // Dec 24 speed: the 30-day check only shows / hides the section, so no timer (refreshed when the app comes back);
  // the week's cards every 2 minutes (was both every minute).
  const any = useQuery({ queryKey: ['ch-vol-instances', 'upcoming'], queryFn: () => centerHelp.instances(), staleTime: 5 * 60_000, refetchOnWindowFocus: true });
  const q = useQuery({ queryKey: ['ch-vol-instances', from, to], queryFn: () => centerHelp.instances(from, to), refetchInterval: 120_000, refetchOnWindowFocus: true });
  const done = () => qc.invalidateQueries({ queryKey: ['ch-vol-instances'] });
  const signup = useMutation({ mutationFn: (id: number) => centerHelp.signupSelf(id), onSuccess: done });
  const cancel = useMutation({ mutationFn: (id: number) => centerHelp.cancelSelf(id), onSuccess: done });
  const byDay = useMemo(() => {
    const now = Date.now();
    return groupByDay((q.data?.data ?? []).map((inst): VolChCard => {
      const past = new Date(inst.ends_at).getTime() < now;
      const short = inst.signup_count < inst.volunteers_needed;
      return { key: `c:${inst.id}`, startsAt: inst.starts_at, endsAt: inst.ends_at, inst, past,
               status: past ? (inst.signup_count > 0 ? 'done' : 'open') : short ? 'open' : 'assigned' };
    }));
  }, [q.data]);
  const upcoming = (any.data?.data ?? []).filter((i) => new Date(i.starts_at).getTime() > Date.now());
  if (any.isLoading || upcoming.length === 0) return null;
  const all = Object.values(byDay).flat();
  const openCount = all.filter((c) => c.status === 'open' && !c.past).length;
  const busy = signup.isPending || cancel.isPending;
  return (
    <div className="mt-5">
      <SectionTitle>Center help</SectionTitle>
      <WeekCalendarShell<VolChCard>
        anchor={anchor} setAnchor={setAnchor} byDay={byDay} canEdit={false} onNewDay={() => {}} fitDays
        emptyText="No center help" addTitle=""
        summary={q.isLoading ? 'Loading…' : (
          <>{all.length} shift{all.length === 1 ? '' : 's'}{openCount > 0 && <> · <span className="font-bold text-clay">{openCount} open</span></>}</>
        )}
        error={q.isError ? <>Couldn't load center help. {(q.error as any)?.message ?? ''}</> : undefined}
        renderCard={(c, compact) => (
          <VolChCardView c={c} compact={compact} busy={busy}
                         onSignup={() => signup.mutate(c.inst.id)} onCancel={() => cancel.mutate(c.inst.id)} />
        )} />
    </div>
  );
}

function VolChCardView({ c, compact, busy, onSignup, onCancel }: { c: VolChCard; compact: boolean; busy: boolean; onSignup: () => void; onCancel: () => void }) {
  const inst = c.inst;
  const label = CENTER_HELP_TASK_LABELS[inst.task_type] ?? inst.task_type;
  const need = Math.max(0, inst.volunteers_needed - inst.signup_count);
  const iAmIn = inst.is_me === true;
  const when = new Date(inst.starts_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/New_York' });
  return (
    <CalendarCardFrame
      status={c.status} past={c.past} open={false} compact={compact} title="" onOpen={() => {}}
      time={`${fmtT(c.startsAt)}–${fmtT(c.endsAt)}`}
      badge={iAmIn && <span className="text-[10px] font-extrabold uppercase tracking-[.05em] bg-sage text-forest px-1.5 py-[1px] rounded-full">You're on it</span>}
      main={<div className={cx('font-bold text-ink leading-tight mt-0.5', compact ? 'text-[12px]' : 'text-[15px]')}>{label}</div>}
      sub={!c.past && need > 0 ? <span className="font-extrabold text-clay">Needs {need} more</span> : blockName(c.startsAt)}
      count={`${inst.signup_count} of ${inst.volunteers_needed}`}>
      {!c.past && (
        <div className="border-t border-line px-1.5 py-1.5">
          {iAmIn ? (
            <button disabled={busy}
                    onClick={async () => { if (await uiConfirm(`Cancel your spot?\n\n${label} · ${when}`, { okLabel: 'Yes, cancel it', cancelLabel: 'No, keep it' })) onCancel(); }}
                    className="haptic w-full min-h-[44px] text-[14px] font-bold text-forest border border-forest/40 bg-sage rounded-[10px] disabled:opacity-50">Signed up ✓</button>
          ) : need > 0 ? (
            <button disabled={busy} onClick={onSignup}
                    className="haptic w-full min-h-[44px] text-[14px] font-bold text-paper bg-forest rounded-[10px] disabled:opacity-50">Sign up</button>
          ) : (
            <div className="text-center text-[12.5px] font-bold text-forest py-1">Full</div>
          )}
        </div>
      )}
    </CalendarCardFrame>
  );
}

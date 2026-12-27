/**
 * Dec 22 client ("My Dispatch"): the dispatcher's own card at the top of My Dispatch.
 *   - Nobody is dispatching now -> "Take it". It lasts until they end it, or until the next dispatcher's shift
 *     starts (then the calendar takes over by itself). Somebody is on -> who, until when. No button.
 *   - On (their shift or a duty they took) -> "End my dispatching" (short confirm; POST /api/duty/off).
 *   - "My calls ring": their cell or another number they type (shown as the last 4 digits).
 *   - MyWeek: their own shifts this week and next, read-only.
 * API: GET /api/pbx/my-dispatch, POST /api/pbx/my-dispatch/take, PUT /api/pbx/my-dispatch/ring-to, POST /api/duty/off.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { useLeaveGuard } from './next-dispatcher'; // Nov 6 client: the next dispatcher hasn't signed in -> ask first

type MyDispatch = {
  linked: boolean;
  mine: { how: 'taken' | 'shift'; until: string | null; nextName: string | null } | null;
  open: boolean;
  backup: boolean;
  onNow: { name: string | null; until: string | null } | null;
  next: { name: string; startsAt: string } | null;
  takeUntil: string | null;
  ring: { last4: string; other: boolean } | null;
  myCellLast4: string | null;
  callsOff: boolean;
  week: { startsAt: string; endsAt: string; signedIn: boolean; notes: string | null }[];
};
const KEY = ['my-dispatch'];
const NY = 'America/New_York';
const ymdNY = (t: number | string) => new Date(t).toLocaleDateString('en-CA', { timeZone: NY });
const t12 = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: NY, hour: 'numeric', minute: '2-digit' });
const dayT = (iso: string) => {
  const d = Date.parse(iso);
  if (ymdNY(d) === ymdNY(Date.now())) return t12(iso);
  if (ymdNY(d) === ymdNY(Date.now() + 86400e3)) return `${t12(iso)} tomorrow`;
  return new Date(iso).toLocaleString('en-US', { timeZone: NY, weekday: 'short', hour: 'numeric', minute: '2-digit' });
};
const errText = (e: any, fb: string) => e?.body?.error || e?.message || fb;
const btn = 'haptic rounded-[10px] px-4 py-2 text-[14px] font-bold disabled:opacity-50';

export function useMyDispatch() {
  return useQuery({ queryKey: KEY, retry: false, queryFn: () => summaryPart<{ data: MyDispatch }>('my-dispatch').then((r) => r.data) }); // Dec 24 speed: one office request; the office timer refreshes it (60 s)
}

export function MyDispatchCard() {
  const qc = useQueryClient();
  const q = useMyDispatch();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const lg = useLeaveGuard('End anyway');
  const refresh = () => {
    for (const k of [KEY, ['pbx-forward'], ['duty-me'], ['duty-now'], ['duty-calls-go'], ['shift-take-info'], ['my-shifts']]) void qc.invalidateQueries({ queryKey: k });
  };
  const take = useMutation({
    mutationFn: () => api<{ data: { until: string; warning: string | null } }>('/api/pbx/my-dispatch/take', { method: 'POST', body: '{}' }),
    onSuccess: (r) => { refresh(); setMsg({ ok: !r.data.warning, text: r.data.warning ? `You're on, but the phone didn't switch yet: ${r.data.warning}` : `You're dispatching until ${dayT(r.data.until)}.` }); },
    onError: (e) => { refresh(); setMsg({ ok: false, text: errText(e, "Couldn't take it.") }); },
  });
  const end = useMutation({
    mutationFn: () => api('/api/duty/off', { method: 'POST' }),
    onSuccess: () => { setConfirmEnd(false); refresh(); setMsg({ ok: true, text: 'Done. You ended your dispatching.' }); },
    onError: (e) => { setConfirmEnd(false); setMsg({ ok: false, text: errText(e, "Couldn't end it.") }); },
  });
  const d = q.data;
  if (!d) return q.isError ? <div className="text-[13px] text-clay">Couldn't load My Dispatch. {errText(q.error, '')}</div> : null;

  return (
    <section className="rounded-[16px] border border-line bg-paper overflow-hidden" data-my-dispatch>
      {d.mine ? (
        <div className="bg-forest text-paper px-4 py-3.5 space-y-2.5">
          <div>
            <div className="text-[17px] font-bold">🟢 You're dispatching</div>
            <div className="text-[13px] text-paper/85">
              {d.mine.until ? <>Until {dayT(d.mine.until)}{d.mine.nextName ? <>, when {d.mine.nextName} starts</> : null}. </> : null}
              {d.ring ? <>Calls ring the phone ending in {d.ring.last4}.</> : null}
            </div>
          </div>
          {!confirmEnd ? (
            <button type="button" onClick={() => { setMsg(null); lg.guard(() => end.mutate(), () => setConfirmEnd(true)); }} data-end-dispatching
                    className={`${btn} bg-paper text-clay`}>⏹ End my dispatching</button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-bold">End now?</span>
              <button type="button" disabled={end.isPending} onClick={() => end.mutate()} className={`${btn} bg-paper text-clay`}>{end.isPending ? 'Ending…' : 'Yes, end it'}</button>
              <button type="button" onClick={() => setConfirmEnd(false)} className={`${btn} text-paper/90`}>Cancel</button>
            </div>
          )}
        </div>
      ) : d.open ? (
        <div className="bg-amber-soft px-4 py-3.5 space-y-2.5" data-open-duty>
          <div>
            <div className="text-[17px] font-bold text-ink">No one is dispatching right now</div>
            <div className="text-[13px] text-ink/80">{d.backup ? 'Calls go to the backup cell. ' : ''}
              {d.takeUntil ? <>Take it and calls ring you until you end it{d.next && Date.parse(d.next.startsAt) <= Date.parse(d.takeUntil) ? <>, or until {d.next.name} starts at {dayT(d.next.startsAt)}</> : <> (at most until {dayT(d.takeUntil)})</>}.</> : null}
            </div>
          </div>
          {/* Dec 22 bug: a login not linked to a dispatcher can't take it (no button that only says "not linked") */}
          {!d.linked ? <div className="text-[13px] font-bold text-clay">Your login is not linked to a dispatcher yet. Ask the office.</div>
            : d.callsOff ? <div className="text-[13px] font-bold text-clay">Dispatch calls are turned off for you. Ask the office.</div>
            : !d.ring ? <div className="text-[13px] font-bold text-clay">First add the number your calls should ring: tap Change next to “My calls ring” below.</div>
            : <button type="button" disabled={take.isPending} onClick={() => { setMsg(null); take.mutate(); }} data-take-duty
                      className={`${btn} bg-forest text-paper`}>{take.isPending ? 'Taking…' : '🙋 Take it'}</button>}
        </div>
      ) : (
        <div className="bg-cream px-4 py-3.5">
          <div className="text-[16px] font-bold text-ink">
            {d.onNow?.name ? <>{d.onNow.name} is dispatching{d.onNow.until ? <> until {dayT(d.onNow.until)}</> : null}</> : 'The office turned dispatch calls off for now'}
          </div>
          {d.next && <div className="text-[13px] text-muted">Next: {d.next.name} at {dayT(d.next.startsAt)}</div>}
        </div>
      )}
      <div className="px-4 py-2.5 space-y-2">
        <RingNumber d={d} onSaved={(t) => { refresh(); setMsg({ ok: true, text: t }); }} onError={(t) => setMsg({ ok: false, text: t })} />
        {msg && <div className={`text-[13px] font-bold ${msg.ok ? 'text-forest' : 'text-clay'}`}>{msg.text}</div>}
      </div>
      {lg.dialog}
    </section>
  );
}

/** "📞 My calls ring: my cell (…1234) · Change" — their cell or another number. Only their own. */
function RingNumber({ d, onSaved, onError }: { d: MyDispatch; onSaved: (t: string) => void; onError: (t: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [other, setOther] = useState(false);
  const [num, setNum] = useState('');
  const save = useMutation({
    mutationFn: (number: string) => api<{ data: { ring: { last4: string; other: boolean } | null } }>('/api/pbx/my-dispatch/ring-to', { method: 'PUT', body: JSON.stringify({ number }) }),
    onSuccess: (r) => { setEdit(false); setNum(''); onSaved(r.data.ring ? `Saved. Your dispatch calls ring the phone ending in ${r.data.ring.last4}.` : 'Saved.'); },
    onError: (e) => onError(errText(e, "Couldn't save.")),
  });
  if (!d.linked) return null;
  const now = d.ring ? (d.ring.other ? `another number (ends in ${d.ring.last4})` : `my cell (ends in ${d.ring.last4})`) : 'no number yet';
  if (!edit) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 text-[13.5px] text-ink" data-ring-number>
        <span>📞 My calls ring: <b>{now}</b></span>
        <button type="button" onClick={() => { setOther(!!d.ring?.other || !d.myCellLast4); setNum(''); setEdit(true); }} className="haptic font-bold text-forest underline">Change</button>
      </div>
    );
  }
  const digits = num.replace(/\D/g, '');
  const ok = !other || digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
  return (
    <div className="space-y-2 text-[13.5px] text-ink" data-ring-number>
      <div className="font-bold">When I'm dispatching, calls ring:</div>
      {d.myCellLast4 && (
        <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={!other} onChange={() => setOther(false)} />My cell (ends in {d.myCellLast4})</label>
      )}
      <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={other} onChange={() => setOther(true)} />Another number</label>
      {other && (
        <input autoFocus value={num} onChange={(e) => setNum(e.target.value)} inputMode="tel" placeholder="10-digit phone number" aria-label="Phone number"
               className="ml-6 w-[calc(100%-24px)] max-w-[260px] rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px]" />
      )}
      <div className="flex gap-2">
        <button type="button" disabled={save.isPending || !ok} onClick={() => save.mutate(other ? num : '')} className={`${btn} bg-forest text-paper`}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={() => setEdit(false)} className={`${btn} text-muted`}>Cancel</button>
      </div>
    </div>
  );
}

/** My week: their own shifts this week and next (Sunday to Shabbos), read-only. */
export function MyWeek() {
  const q = useMyDispatch();
  const rows = q.data?.week;
  if (!rows) return null;
  const today = ymdNY(Date.now());
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Date().toLocaleDateString('en-US', { timeZone: NY, weekday: 'short' }));
  const nextSun = new Date(Date.parse(`${today}T12:00:00Z`) + (7 - Math.max(0, dow)) * 86400e3).toISOString().slice(0, 10);
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: NY, weekday: 'short', month: 'short', day: 'numeric' });
  const part = (title: string, list: MyDispatch['week']) => (
    <div className="space-y-1">
      <div className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted">{title}</div>
      {list.length === 0 ? <div className="text-[13px] text-muted">No shifts.</div> : list.map((s) => {
        const past = Date.parse(s.endsAt) < Date.now();
        const now = !past && Date.parse(s.startsAt) <= Date.now();
        return (
          <div key={s.startsAt} className={`flex flex-wrap items-baseline gap-x-2 text-[13.5px] ${past ? 'text-muted' : 'text-ink'}`}>
            <b className="w-[92px]">{day(s.startsAt)}</b>
            <span>{t12(s.startsAt)} – {t12(s.endsAt)}</span>
            {now && <span className="text-[11.5px] font-bold text-forest">now</span>}
            {s.notes && <span className="text-[12px] text-muted">· {s.notes}</span>}
          </div>
        );
      })}
    </div>
  );
  return (
    <section className="space-y-2.5" data-my-week>
      <div className="text-[14px] font-bold text-ink">📅 My week</div>
      {part('This week', rows.filter((s) => ymdNY(s.startsAt) < nextSun))}
      {part('Next week', rows.filter((s) => ymdNY(s.startsAt) >= nextSun))}
    </section>
  );
}

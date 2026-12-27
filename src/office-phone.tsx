/**
 * Oct 20 client: the office phone (Reliable PBX) in the office portal. Does nothing until an
 * admin connects it (Settings → ☎️ Office phone).
 *  • Caller pop-up (bottom-right, 30 s): "📞 Moshe Klein #20 calling (ext 101)", their pickup
 *    today (or a store's pickup + driver), Open profile / Open pickup; unknown numbers get
 *    Add as driver / Add as store. Comes in on the Live Board's live stream (event 'office-call',
 *    passed on by CoordinatorPortal as the window event 'zlz:office-call'). No polling.
 *  • Click-to-call: when the PBX is connected and the ONE shared dispatch extension is set, every
 *    phone link (tel:) in the office portal rings the dispatch phone first, then dials (POST
 *    /api/pbx/call). The link's own click still runs, so calls are logged exactly as before.
 *    Otherwise the tel: link works as it always did. Add data-no-pbx to a link to skip this.
 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api, isDispatcherLogin } from './api'; // Dec 10 client (review #11): no "Ring a different phone" for dispatchers
import { summaryPart } from './office-summary'; // Dec 24 speed
import { playAlertBeep } from './office-alerts';
import { DispatchingNowButton } from './dispatch-forward'; // Nov 2 client
import { CallNoteBar } from './call-note'; // Nov 3 client: one-tap call notes
import { dispatchLine, setDispatchExt, useDispatchLine } from './dispatch-line'; // Nov 4 client: "(ext. 103)"

type PbxMe = { ready: boolean; ext: string | null; sandbox: boolean };
let me: PbxMe | null = null;
let meAt = 0;
async function loadMe(force = false): Promise<PbxMe | null> {
  if (!force && me && Date.now() - meAt < 5 * 60_000) return me;
  try { me = (await summaryPart<{ data: PbxMe }>('pbx-me')).data; meAt = Date.now(); } catch { /* keep the last answer */ } // Dec 24 speed: with the other office parts
  return me;
}
/** Settings changed (extensions / connection): ask again. */
export function refreshOfficePhone() { void loadMe(true); }

type Notice = { id: number; text: string; ok: boolean; ringMe?: boolean };
let pushNotice: ((n: { text: string; ok: boolean; ringMe?: boolean }) => void) | null = null;
const digitsOf = (p: string) => decodeURIComponent(String(p ?? '')).replace(/[^\d+]/g, '');
const prettyNum = (p: string) => { const d = digitsOf(p).replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };

/** Nov 9 client: the Call box — who rings first (on duty / my cell / another number). null = cancelled. */
type FirstChoice = { first?: { me: true } | { number: string }; who: string | null };
let askFirst: ((phone: string) => Promise<FirstChoice | null>) | null = null;

// Dec 24 bug check: 17 of 168 click-to-calls were tapped again for the same number within a minute (the call
// takes ~2 s to start). One tap = one call: the same number again within 10 s (or while it is still starting)
// is ignored, and "📞 Calling…" shows the moment Call is pressed.
const CALL_LOCK_MS = 10_000;
const callLocks = new Map<string, { at: number; busy: boolean }>();
const lockKey = (p: string) => digitsOf(p).replace(/\D/g, '').slice(-10);
const callLocked = (k: string) => { const l = callLocks.get(k); return !!l && (l.busy || Date.now() - l.at < CALL_LOCK_MS); };

/** Ring the dispatch phone, then dial `phone`. false = use this device's phone (tel:) instead; 'cancelled' = they pressed Cancel (or a repeat tap). */
export async function officeCall(phone: string): Promise<boolean | 'cancelled'> {
  if (!me?.ready) return false;
  const k = lockKey(phone);
  if (k && callLocked(k)) { pushNotice?.({ text: '📞 Calling… (already started, please wait)', ok: true }); return 'cancelled'; }
  if (k) callLocks.set(k, { at: Date.now(), busy: true });
  try {
    const r = await officeCallOnce(phone, () => { if (k) callLocks.set(k, { at: Date.now(), busy: true }); });
    if (r === 'cancelled' && k) callLocks.delete(k);
    return r;
  } finally {
    const l = k ? callLocks.get(k) : undefined;
    if (l) l.busy = false;
  }
}
async function officeCallOnce(phone: string, onGo: () => void): Promise<boolean | 'cancelled'> {
  let choice: FirstChoice | null = { who: null };
  if (askFirst) { choice = await askFirst(phone); if (!choice) return 'cancelled'; }
  onGo();
  pushNotice?.({ text: '📞 Calling…', ok: true }); // Dec 24 bug check: at once (was "Getting your call ready…")
  try {
    const r = await api<{ data: { ext: string; calling: string; sandboxed: boolean; ringsCell?: string | null } }>('/api/pbx/call', { method: 'POST', body: JSON.stringify({ to: phone, ...(choice.first ? { first: choice.first } : {}) }) });
    // Nov 9 client: no own extension = the dispatch line rings the caller's own cell first.
    if (r.data.ringsCell && choice.first && 'number' in choice.first) {
      pushNotice?.({ text: `📞 Ringing ${r.data.ringsCell} first. Caller ID will show ${r.data.calling}: that's this call. When they pick up, we call ${r.data.calling}. No pick-up = nothing is dialed.`, ok: true });
      return true;
    }
    if (r.data.ringsCell) {
      pushNotice?.({ text: `📞 Calling your cell first (${r.data.ringsCell}). Caller ID will show ${r.data.calling}: that's this call. Pick up, and we call them. (The desk phone may ring too. Don't answer it there.) No pick-up = nothing is dialed.`, ok: true, ringMe: true });
      return true;
    }
    if (choice.who) {
      pushNotice?.({ text: `📞 Ringing ${choice.who} first (ext ${r.data.ext}). Caller ID will show ${r.data.calling}: that's this call. When they pick up, we call ${r.data.calling}. No pick-up = nothing is dialed.`, ok: true, ringMe: true });
      return true;
    }
    // Nov 2 client: "need to be able to cancel calls" — Reliable has no hang-up for the app, so say how.
    pushNotice?.({ text: `📞 Ringing ext ${r.data.ext}. Caller ID will show ${r.data.calling}: that's this call. Pick up and we call them. No pick-up = nothing is dialed.`, ok: true, ringMe: true });
    return true;
  } catch (e) {
    const err = e as Error & { status?: number; body?: any };
    if (err.status === 409 && err.body?.reason === 'no-cell') { pushNotice?.({ text: err.message, ok: false }); return false; } // Nov 9 client
    if (err.status === 409) { void loadMe(true); return false; } // not set up for me any more
    if (err.status === 429) { pushNotice?.({ text: err.message, ok: false }); return true; }
    pushNotice?.({ text: `${err.message || `The dispatch line (${dispatchLine().short}) call didn’t go through.`} Using this device’s phone instead.`, ok: false });
    return false;
  }
}

/** A "Call back" button: the dispatch phone when possible, else this device's phone. */
export function callNumber(phone: string | null | undefined) {
  const p = digitsOf(phone ?? '');
  if (!p) return;
  const p10 = p.replace(/\D/g, '').slice(-10);
  void officeCall(p).then((ok) => {
    if (!ok) window.location.href = `tel:${p}`;
    if (ok !== 'cancelled' && p10.length === 10) pushCallNote?.(p10); // Nov 3 client: "How did it go?" one-tap note
  });
}
let pushCallNote: ((phone: string) => void) | null = null;

type Match = { type: 'volunteer' | 'supplier' | 'donor'; id: number; name: string; unit: number | null };
type CallPop = {
  callId: number; title: string; from: string; from10: string | null; ext: string | null; dispatchLine?: boolean;
  callerName: string | null; match: Match | null; others: Array<{ type: string; id: number; label: string }>;
  context: string[]; pickupId: number | null; shownAt: number;
  maybeStore?: { id: number; name: string } | null; // Nov 2 client: "if we have this number on file, suggest it"
};
const POP_MS = 30_000;
const fire = (name: string, detail: Record<string, unknown>) => window.dispatchEvent(new CustomEvent(name, { detail, cancelable: true }));
const openMatch = (m: { type: string; id: number }) => {
  if (m.type === 'volunteer') fire('zlz:open-volunteer', { id: m.id, tab: 'overview' });
  else if (m.type === 'supplier') fire('zlz:open-store', { id: m.id });
  else fire('zlz:open-pickup', { id: m.id });
};


/** Nov 2 client: "it should be based on my login" — which phone rings first for MY Call buttons. */
export function openRingMeAt() { window.dispatchEvent(new Event('zlz:ring-me-at')); }
function RingMeAtPicker({ onClose }: { onClose: () => void }) {
  const [d, setD] = useState<{ mine: string | null; shared: string | null; extensions: Array<{ ext: string; name: string }> } | null>(null);
  const [pick, setPick] = useState<string>('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ data: { mine: string | null; shared: string | null; extensions: Array<{ ext: string; name: string }> } }>('/api/pbx/my-extension')
      .then((r) => { setD(r.data); setPick(r.data.mine ?? ''); setDispatchExt(r.data.shared); }).catch((e) => setErr(e?.message || "Couldn't load the phones."));
  }, []);
  async function save() {
    setBusy(true); setErr(null);
    try { await api('/api/pbx/my-extension', { method: 'PUT', body: JSON.stringify({ ext: pick }) }); await loadMe(true); onClose(); }
    catch (e: any) { setErr(e?.message || "Couldn't save."); } finally { setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-[3100] bg-ink/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-paper rounded-[16px] shadow-lift w-full max-w-[380px] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="font-bold text-[16px] text-ink">📞 When I press Call, ring:</div>
        <div className="text-[12.5px] text-muted mt-1">That phone rings first. Pick it up and it calls the person, showing the office number.</div>
        {!d ? <div className="text-[13px] text-muted mt-3">{err ?? 'Loading…'}</div> : (
          <div className="mt-3 space-y-1.5 max-h-[50vh] overflow-y-auto">
            <label className="flex items-center gap-2 text-[14px]"><input type="radio" checked={pick === ''} onChange={() => setPick('')} />
              My own cell (through the dispatch line, {dispatchLine(d.shared).short})</label>
            {d.extensions.map((x) => (
              <label key={x.ext} className="flex items-center gap-2 text-[14px]"><input type="radio" checked={pick === x.ext} onChange={() => setPick(x.ext)} />
                Ext {x.ext}{x.name ? ` — ${x.name}` : ''}</label>
            ))}
          </div>
        )}
        {err && d && <div className="text-[12.5px] text-clay mt-2">{err}</div>}
        <div className="mt-4 border-t border-line pt-3">
          <div className="text-[12.5px] text-muted mb-1.5">Or: send dispatch line calls ({dispatchLine(d?.shared).short}) to my cell until the next shift.</div>
          <DispatchingNowButton />
        </div>
        <div className="flex gap-2 mt-4">
          <button onClick={onClose} className="haptic flex-1 min-h-[42px] rounded-[10px] border border-line font-bold">Cancel</button>
          <button onClick={() => void save()} disabled={!d || busy} className="haptic flex-1 min-h-[42px] rounded-[10px] bg-forest text-paper font-bold disabled:opacity-50">Save</button>
        </div>
      </div>
    </div>
  );
}

type CallFirstInfo = { dispatcher?: boolean; ownExt: string | null; line: string | null; myCell: string | null; callee: string | null;
  onDuty: { name: string | null; phone: string | null; backup: boolean; isMe: boolean; backupLabel?: string | null } | null };
/** Nov 9 client: "when they click call, it should say MOSHE is on duty now. It will first call his number …, and once
 *  he answers, it will call the next person. Press OK to confirm, or … override for this phone call the person on shift." */
function CallFirstBox({ phone, onDone }: { phone: string; onDone: (c: FirstChoice | null) => void }) {
  const [d, setD] = useState<CallFirstInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<'duty' | 'me' | 'other'>('duty');
  const [num, setNum] = useState('');
  useEffect(() => {
    api<{ data: CallFirstInfo }>(`/api/pbx/call-first?to=${encodeURIComponent(phone)}`).then((r) => {
      setD(r.data);
      if (r.data.dispatcher) setPick(r.data.myCell ? 'me' : 'other'); // Dec 9 client: dispatchers: my cell or another number only
    }).catch(() => setErr('x'));
  }, [phone]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onDone(null); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onDone]);
  const line = dispatchLine(d?.line).short;
  const bk = d?.onDuty?.backupLabel ? `the backup cell (${d.onDuty.backupLabel})` : 'the backup cell'; // Nov 11 client
  const who = !d ? null : d.ownExt ? `your phone (ext ${d.ownExt})` : !d.onDuty ? line : d.onDuty.isMe ? 'you' : d.onDuty.backup ? bk : (d.onDuty.name ?? 'the dispatcher');
  const callee = d?.callee ?? phone;
  const go = () => {
    if (pick === 'other' && num.replace(/\D/g, '').length < 10) return setErr('Type a 10-digit phone number.');
    if (d?.dispatcher && pick === 'duty') return setErr('Pick My cell or Another number.');
    if (pick === 'me') return onDone({ first: { me: true }, who: 'you' });
    if (pick === 'other') return onDone({ first: { number: num }, who: null });
    onDone({ who });
  };
  const radio = 'flex items-start gap-2 text-[14px] text-ink py-1 cursor-pointer';
  return (
    <div className="fixed inset-0 z-[3100] bg-ink/50 flex items-center justify-center p-4" onClick={() => onDone(null)} data-call-first>
      <div className="bg-paper rounded-[16px] shadow-lift w-full max-w-[400px] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="font-display font-semibold text-[18px] text-ink">📞 Call {callee}?</div>
        {!d && !err && <div className="text-[13px] text-muted mt-3">Checking who is on duty…</div>}
        {/* Dec 9 client: a dispatcher calls only from their own cell or a number they type */}
        {d?.dispatcher && (
          <div className="mt-3">
            <div className="rounded-[12px] bg-cream border border-line px-3 py-2.5 text-[14px] text-ink" data-on-duty>
              {pick === 'me' ? <><b>We ring your cell first.</b> When you answer, we call {callee}.</> : <><b>We ring that number first.</b> When they answer, we call {callee}.</>}
            </div>
            <div className="mt-2 text-[13px] text-ink leading-snug" data-callerid-note>
              📱 The first phone will show <b>{prettyNum(phone)}</b> as the caller. That's this call, not {callee} calling in.
              {' '}{callee} sees the office number. <b>If nobody picks up, {callee} is not called.</b>
            </div>
            <div className="text-[12.5px] font-bold text-muted mt-3 mb-1">Ring first:</div>
            {d.myCell ? (
              <label className={radio}><input type="radio" className="mt-1" checked={pick === 'me'} onChange={() => { setPick('me'); setErr(null); }} />
                <span>My cell: {d.myCell}</span></label>
            ) : <div className="text-[12.5px] text-muted">Your login has no cell number. Ask the office to add it, or type a number.</div>}
            <label className={radio}><input type="radio" className="mt-1" checked={pick === 'other'} onChange={() => { setPick('other'); setErr(null); }} />
              <span>Another number</span></label>
            {pick === 'other' && (
              <input autoFocus value={num} onChange={(e) => { setNum(e.target.value); setErr(null); }} inputMode="tel" placeholder="Phone number"
                     className="mt-1 ml-6 w-[calc(100%-24px)] rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px]" />
            )}
          </div>
        )}
        {!d && err && <div className="text-[13px] text-muted mt-3">We couldn't check who is on duty. The dispatch line ({line}) rings first.</div>}
        {d && !d.dispatcher && pick !== 'duty' && (
          <div className="mt-3 rounded-[12px] bg-cream border border-line px-3 py-2.5 text-[14px] text-ink" data-on-duty>
            {pick === 'me' ? <><b>We ring your cell first.</b> When you answer, we call {callee}.</> : <><b>We ring that number first.</b> When they answer, we call {callee}.</>}
          </div>
        )}
        {d && !d.dispatcher && pick === 'duty' && (
          <div className="mt-3 rounded-[12px] bg-cream border border-line px-3 py-2.5 text-[14px] text-ink" data-on-duty>
            {d.ownExt ? <>Your phone (ext {d.ownExt}) rings first. When you answer, we call {callee}.</>
              : !d.onDuty ? <><b>Nobody is on duty now.</b> Only {line} rings first. When someone answers there, we call {callee}.</>
              : d.onDuty.isMe ? <><b>You are on duty now.</b> Your phone rings first{d.onDuty.phone ? <> ({d.onDuty.phone})</> : null}. When you answer, we call {callee}.</>
              : d.onDuty.backup ? <><b>Nobody is on shift now.</b> {bk[0]!.toUpperCase() + bk.slice(1)} rings first. When it is answered, we call {callee}.</>
              : <><b>{d.onDuty.name ?? 'The dispatcher'} is on duty now.</b> We ring {d.onDuty.name ?? 'the dispatcher'} first{d.onDuty.phone ? <> at {d.onDuty.phone}</> : null}. When they answer, we call {callee}.</>}
          </div>
        )}
        {d && !d.dispatcher && (
          <div className="mt-2 text-[13px] text-ink leading-snug" data-callerid-note>
            {/* Nov 11 client: "say that number will show up in our caller ID" */}
            {/* Nov 25 Yakov: "I'm the dispatcher and I don't have the option to call my cell" -> on duty = his cell, now says so */}
            📱 The first phone will show <b>{prettyNum(phone)}</b> as the caller. That's this call, not {callee} calling in.
            {' '}{callee} sees the office number. <b>If nobody picks up, {callee} is not called.</b>
          </div>
        )}
        {d && !d.dispatcher && !d.ownExt && (
          <div className="mt-3">
            <div className="text-[12.5px] font-bold text-muted mb-1">Ring first, for this call only:</div>
            <label className={radio}><input type="radio" className="mt-1" checked={pick === 'duty'} onChange={() => setPick('duty')} />
              <span>{!d.onDuty ? line : d.onDuty.isMe ? `My cell${d.myCell ? `: ${d.myCell}` : ''} (you are on duty)` : d.onDuty.backup ? bk[0]!.toUpperCase() + bk.slice(1) : `${d.onDuty.name ?? 'The dispatcher'} (on duty)`}</span></label>
            {d.myCell && !d.onDuty?.isMe && (
              <label className={radio}><input type="radio" className="mt-1" checked={pick === 'me'} onChange={() => setPick('me')} />
                <span>My cell: {d.myCell}</span></label>
            )}
            <label className={radio}><input type="radio" className="mt-1" checked={pick === 'other'} onChange={() => setPick('other')} />
              <span>Another number</span></label>
            {pick === 'other' && (
              <input autoFocus value={num} onChange={(e) => { setNum(e.target.value); setErr(null); }} inputMode="tel" placeholder="Phone number"
                     className="mt-1 ml-6 w-[calc(100%-24px)] rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px]" />
            )}
            {pick !== 'duty' && <div className="text-[12px] text-muted mt-1.5">For about a minute, calls to {line} ring this phone too. Then it goes back by itself.</div>}
          </div>
        )}
        {err && err !== 'x' && <div className="text-[12.5px] font-bold text-clay mt-2">{err}</div>}
        <div className="flex gap-2 mt-4">
          <button type="button" onClick={() => onDone(null)} className="haptic flex-1 min-h-[44px] rounded-[10px] border border-line font-bold">Cancel</button>
          <button type="button" onClick={go} autoFocus data-call-ok className="haptic flex-1 min-h-[44px] rounded-[10px] bg-forest text-paper font-bold">📞 Call</button>
        </div>
      </div>
    </div>
  );
}

/** Mounted once in the office portal: pop-ups, click-to-call (dispatch phone), small "ringing" notes. */
export function OfficePhone() {
  const [pops, setPops] = useState<CallPop[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [ringPicker, setRingPicker] = useState(false); // Nov 2 client
  const [ask, setAsk] = useState<{ phone: string; resolve: (c: FirstChoice | null) => void } | null>(null); // Nov 9 client: Call box
  useEffect(() => {
    askFirst = (phone) => new Promise((resolve) => setAsk({ phone, resolve }));
    return () => { askFirst = null; };
  }, []);
  const dl = useDispatchLine(); // Nov 4 client
  useEffect(() => {
    const h = () => setRingPicker(true);
    window.addEventListener('zlz:ring-me-at', h);
    return () => window.removeEventListener('zlz:ring-me-at', h);
  }, []);

  useEffect(() => {
    void loadMe();
    const t = setInterval(() => { void loadMe(true); }, 10 * 60_000);
    return () => clearInterval(t);
  }, []);

  const [callNotes, setCallNotes] = useState<string[]>([]); // Nov 3 client: phones waiting for "how did it go?"
  useEffect(() => {
    pushCallNote = (p) => setCallNotes((l) => [p, ...l.filter((x) => x !== p)].slice(0, 2));
    return () => { pushCallNote = null; };
  }, []);
  useEffect(() => {
    pushNotice = (n) => {
      const id = Date.now() + Math.random();
      setNotices((l) => [...l.filter((x) => x.text !== n.text).slice(-1), { ...n, id }]);
      setTimeout(() => setNotices((l) => l.filter((x) => x.id !== id)), 8000);
    };
    return () => { pushNotice = null; };
  }, []);

  // Click-to-call: catch tel: links before the browser opens the phone app (capture phase),
  // without stopping the link's own click (that is what writes the call log).
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!me?.ready || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href^="tel:"]') as HTMLAnchorElement | null;
      if (!a || a.closest('[data-no-pbx]')) return;
      const num = digitsOf(a.getAttribute('href')!.slice(4));
      if (!num) return;
      e.preventDefault();
      void officeCall(num).then((ok) => { if (!ok) window.location.href = `tel:${num}`; });
    };
    document.addEventListener('click', h, true);
    return () => document.removeEventListener('click', h, true);
  }, []);

  // Caller pop-ups.
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d || !d.callId) return;
      setPops((l) => [{ ...d, context: Array.isArray(d.context) ? d.context : [], others: Array.isArray(d.others) ? d.others : [], shownAt: Date.now() },
        ...l.filter((x) => x.callId !== d.callId)].slice(0, 3));
      let muted = false;
      try { muted = localStorage.getItem('zlz-office-alerts-muted') === '1'; } catch { /* private mode */ }
      if (!muted) playAlertBeep();
    };
    window.addEventListener('zlz:office-call', h);
    return () => window.removeEventListener('zlz:office-call', h);
  }, []);
  useEffect(() => {
    if (!pops.length) return;
    const t = setInterval(() => setPops((l) => l.filter((p) => Date.now() - p.shownAt < POP_MS)), 1000);
    return () => clearInterval(t);
  }, [pops.length]);

  const close = (id: number) => setPops((l) => l.filter((p) => p.callId !== id));
  const addAs = (kind: 'driver' | 'store', p: CallPop) => {
    try { void navigator.clipboard?.writeText(p.from10 ?? p.from); } catch { /* no clipboard */ }
    fire(kind === 'driver' ? 'zlz:add-driver' : 'zlz:add-store', { phone: p.from10 ?? p.from });
    pushNotice?.({ text: `Number ${p.from} copied — paste it in the form.`, ok: true });
    close(p.callId);
  };

  if (ask) return <CallFirstBox phone={ask.phone} onDone={(c) => { ask.resolve(c); setAsk(null); }} />;
  if (ringPicker) return <RingMeAtPicker onClose={() => setRingPicker(false)} />;
  if (!pops.length && !notices.length && !callNotes.length) return null;
  const btn = 'haptic text-[12px] font-bold px-3 py-1.5 rounded-[8px]';
  const dropNote = (p: string) => setCallNotes((l) => l.filter((x) => x !== p));
  return (
    <div className="fixed bottom-4 right-4 z-[3000] flex flex-col items-end gap-2 w-[min(380px,calc(100vw-32px))]" data-office-phone>
      {callNotes.map((p) => ( // Nov 3 client: one-tap call note after 📞 Call
        <div key={`cn${p}`} className="w-full rounded-[14px] border border-forest/40 bg-paper shadow-lift p-3">
          <CallNoteBar phone={p} title="📝 How did the call with {who} go?" onClose={() => dropNote(p)} onSaved={() => setTimeout(() => dropNote(p), 2500)} />
        </div>
      ))}
      {notices.map((n) => (
        <div key={n.id} role="status" className={`rounded-[12px] border px-3 py-2 text-[13px] font-bold shadow-lift bg-paper ${n.ok ? 'border-forest/40 text-forest' : 'border-clay/40 text-clay'}`}>
          {n.text}{n.ringMe && !isDispatcherLogin() && <> <button onClick={() => setRingPicker(true)} className="underline text-muted font-bold">Ring a different phone</button></>}
        </div>
      ))}
      {pops.map((p) => (
        <div key={p.callId} data-call-pop={p.callId} className="w-full rounded-[14px] border-2 border-forest bg-paper shadow-lift p-4">
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <div className="font-bold text-[14.5px] text-ink">{p.title}</div>
              <div className="text-[12px] text-muted mt-0.5">
                {p.from}{p.callerName && !p.match ? ` · ${p.callerName}` : ''}{p.dispatchLine ? ` · dispatch line (${dl.short})` : ''}
              </div>
              {/* Nov 3 client: who's calling + their pickup — the pickup line opens the pickup */}
              {p.context.map((l, i) => (i === 0 && p.pickupId && p.match?.type !== 'donor' && /^Today/.test(l)
                ? <button key={i} type="button" data-caller-pickup onClick={() => { fire('zlz:open-pickup', { id: p.pickupId! }); close(p.callId); }} className="block text-left text-[13px] text-ink mt-1 hover:underline">🚚 {l}</button>
                : <div key={i} className="text-[13px] text-ink mt-1">{l}</div>))}
              {p.others.length > 0 && <div className="text-[12px] text-muted mt-1">Same number: {p.others.map((o) => o.label).join(', ')}</div>}
              <div className="flex flex-wrap gap-2 mt-3">
                {p.match && <button onClick={() => { openMatch(p.match!); close(p.callId); }} className={`${btn} bg-forest text-paper`}>{p.match.type === 'donor' ? 'Open donor pickup' : 'Open profile'}</button>}
                {p.pickupId && p.match?.type !== 'donor' && <button onClick={() => { fire('zlz:open-pickup', { id: p.pickupId! }); close(p.callId); }} className={`${btn} border border-forest/40 text-forest bg-paper`}>Open pickup</button>}
                {!p.match && p.maybeStore && (
                  <button onClick={() => { openMatch({ type: 'supplier', id: p.maybeStore!.id, name: p.maybeStore!.name } as any); close(p.callId); }}
                          className={`${btn} bg-forest text-paper`}>Open {p.maybeStore.name}</button>
                )}
                {!p.match && p.from10 && <>
                  <button onClick={() => addAs('driver', p)} className={`${btn} bg-forest text-paper`}>Add as driver</button>
                  <button onClick={() => addAs('store', p)} className={`${btn} border border-forest/40 text-forest bg-paper`}>Add as store</button>
                </>}
              </div>
            </div>
            <button onClick={() => close(p.callId)} aria-label="Close" className="haptic text-muted hover:text-ink"><X size={16} /></button>
          </div>
        </div>
      ))}
    </div>
  );
}

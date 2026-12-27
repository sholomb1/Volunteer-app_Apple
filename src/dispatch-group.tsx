/**
 * Nov 23 client: "👥 Dispatcher group" — a group chat by text on its own office number.
 * Dispatch settings → Dispatcher group (office only). Pick the number, tick who is in it, Confirm group.
 * Anyone in the group texts that number → everyone else gets "Name: message". The office can send from here too.
 * Nov 23 client ("looks a little bit messy, a mix of things"): once confirmed, the setup folds behind
 * "Edit group"; the conversation reads like a chat; texts from numbers not in the group are hidden behind a link.
 *   GET/PUT /api/dispatch-group, POST /api/dispatch-group/send
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

type Member = { phone: string; name: string; pretty?: string; volunteerId?: number | null; userId?: number | null; kind?: 'dispatcher' | 'manager'; hasShift?: boolean };
type Msg = { at: string; name: string; text: string; via: string; status: string; sent: number | null; failed: number | null };
type View = {
  group: { number: string | null; numberPretty: string | null; members: Member[]; confirmedAt: string | null; confirmedBy: string | null; ready: boolean };
  numbers: Array<{ number: string; pretty: string; note: string | null; announcements: boolean }>;
  numbersError: string | null;
  check?: { at: string; ok: boolean; status?: number; error?: string | null; seen?: number; forGroup?: number; newestAt?: string | null; reply?: string | null; sample?: string | null } | null;
  lastSend?: { at: string; ok: boolean | null; error: string | null } | null;
  candidates: Member[];
  messages: Msg[];
};

const card = 'rounded-[14px] border border-line bg-paper p-4 space-y-3';
const btnMain = 'haptic w-full rounded-[10px] bg-forest px-3 py-2.5 text-[14px] font-bold text-paper disabled:opacity-50';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const time = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
const p10 = (s: string) => { const d = s.replace(/\D/g, ''); const t = d.length === 11 && d.startsWith('1') ? d.slice(1) : d; return t.length === 10 ? t : null; };
const pretty = (p: string) => `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`;
const errText = (e: unknown) => (e as any)?.message || 'Something went wrong. Try again.';

export function DispatchGroupPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['dispatch-group'], queryFn: () => api<{ data: View }>('/api/dispatch-group'), refetchInterval: 8_000 });
  const v = q.data?.data;

  const [editing, setEditing] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const [picked, setPicked] = useState<Map<string, Member> | null>(null);
  const [addName, setAddName] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => { // first time: every dispatcher ticked; after that: the saved group
    if (!v || picked) return;
    const start = v.group.confirmedAt ? v.group.members : v.candidates.filter((c) => c.kind === 'dispatcher');
    setPicked(new Map(start.map((m) => [m.phone, m])));
  }, [v, picked]);

  const everyone = useMemo(() => {
    const m = new Map<string, Member>();
    for (const c of v?.candidates ?? []) m.set(c.phone, c);
    for (const c of v?.group.members ?? []) if (!m.has(c.phone)) m.set(c.phone, c);
    for (const c of picked?.values() ?? []) if (!m.has(c.phone)) m.set(c.phone, c);
    return [...m.values()];
  }, [v, picked]);

  const numVal = number ?? v?.group.number ?? '';
  const save = useMutation({
    mutationFn: () => api('/api/dispatch-group', { method: 'PUT', body: JSON.stringify({ number: numVal, members: [...(picked?.values() ?? [])] }) }),
    onMutate: () => setMsg(null),
    onSuccess: () => { setMsg({ ok: true, text: 'Group confirmed ✓' }); setNumber(null); setEditing(false); qc.invalidateQueries({ queryKey: ['dispatch-group'] }); },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });
  const send = useMutation({
    mutationFn: (body: string) => api<{ data: { sent: number; failed: number } }>('/api/dispatch-group/send', { method: 'POST', body: JSON.stringify({ text: body }) }),
    onMutate: () => { setMsg(null); setSending(text.trim()); setText(''); },
    onSuccess: (r) => { setSending(null); if (r.data.failed) setMsg({ ok: false, text: `${r.data.failed} didn't go through.` }); qc.invalidateQueries({ queryKey: ['dispatch-group'] }); },
    onError: (e, body) => { setSending(null); setText((x) => x || body); setMsg({ ok: false, text: errText(e) }); },
  });

  if (q.isLoading || !v || !picked) return <div className="text-[13px] text-muted">Loading…</div>;
  const toggle = (m: Member) => setPicked((old) => { const n = new Map(old ?? []); if (n.has(m.phone)) n.delete(m.phone); else n.set(m.phone, m); return n; });
  const addOne = () => {
    const p = p10(addPhone);
    if (!p || !addName.trim()) { setMsg({ ok: false, text: 'Type a name and a 10-digit phone.' }); return; }
    setPicked((old) => new Map(old ?? []).set(p, { phone: p, name: addName.trim(), pretty: pretty(p) }));
    setAddName(''); setAddPhone(''); setMsg(null);
  };
  const showSetup = !v.group.ready || editing;
  const groupMsgs = [...v.messages].filter((m) => m.status !== 'not-in-group').reverse(); // oldest first, like a chat
  const others = v.messages.filter((m) => m.status === 'not-in-group');

  return (
    <div className="space-y-3 max-w-2xl" data-dispatch-group>
      {/* header: what it is + the state */}
      <div className={card}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-display font-semibold text-[16px] text-ink">👥 Dispatcher group</div>
            {v.group.ready
              ? <div className="text-[13px] text-ink mt-0.5" data-group-status>Text <b>{v.group.numberPretty}</b> to reach everyone in the group.</div>
              : <div className="text-[13px] font-bold text-clay mt-0.5">Not set up yet. Nothing is sent until you press Confirm group.</div>}
          </div>
          {v.group.ready && !editing && (
            <button type="button" onClick={() => setEditing(true)} className="haptic shrink-0 rounded-[10px] border border-line px-3 py-1.5 text-[13px] font-bold" data-group-edit>Edit group</button>
          )}
        </div>
        {v.group.ready && !editing && (
          <div className="flex flex-wrap gap-1.5">
            {v.group.members.map((m) => <span key={m.phone} className="rounded-full bg-cream px-2.5 py-1 text-[12.5px] font-bold text-ink">{m.name}</span>)}
          </div>
        )}
      </div>

      {showSetup && (
        <div className={card}>
          <div className="space-y-1">
            <div className="font-bold text-[14px] text-ink">1. The group number</div>
            {v.numbers.length ? (
              <select value={numVal} onChange={(e) => setNumber(e.target.value)} data-group-number
                      className="w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px]">
                <option value="">Pick a number that is only for the group</option>
                {v.numbers.map((n) => <option key={n.number} value={n.number} disabled={n.announcements}>
                  {n.pretty}{n.note ? ` — ${n.note}` : ''}{n.announcements ? ' (announcements, not allowed)' : ''}</option>)}
              </select>
            ) : <div className="text-[13px] text-clay">{v.numbersError || "Couldn't load the office numbers."}</div>}
          </div>
          <div className="space-y-1.5">
            <div className="font-bold text-[14px] text-ink">2. Who is in the group ({picked.size})</div>
            {everyone.map((m) => (
              <label key={m.phone} className="flex items-center gap-2 text-[13.5px]">
                <input type="checkbox" checked={picked.has(m.phone)} onChange={() => toggle(m)} />
                <span className="font-bold text-ink">{m.name}</span>
                <span className="text-muted">{m.pretty ?? pretty(m.phone)}{m.kind === 'manager' ? ' · manager' : m.kind === 'dispatcher' ? ' · dispatcher' : ''}</span>
                {m.kind === 'dispatcher' && <span className={m.hasShift ? 'text-[12px] font-bold text-forest' : 'text-[12px] font-bold text-clay'}>{m.hasShift ? '(has a shift)' : '(no shifts assigned yet)'}</span>}
              </label>
            ))}
            <div className="flex flex-wrap gap-2 pt-1">
              <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="Name"
                     className="flex-1 min-w-[120px] rounded-[10px] border border-line px-3 py-2 text-[13.5px]" />
              <input value={addPhone} onChange={(e) => setAddPhone(e.target.value)} placeholder="Phone" inputMode="tel"
                     className="w-[150px] rounded-[10px] border border-line px-3 py-2 text-[13.5px]" />
              <button type="button" onClick={addOne} className="haptic rounded-[10px] border border-line px-3 py-2 text-[13px] font-bold">+ Add</button>
            </div>
          </div>
          <div className="flex gap-2">
            {editing && <button type="button" onClick={() => { setEditing(false); setNumber(null); setPicked(null); }} className="haptic rounded-[10px] border border-line px-4 py-2.5 text-[14px] font-bold">Cancel</button>}
            <button type="button" disabled={save.isPending || !numVal || !picked.size} onClick={() => save.mutate()} data-group-confirm className={btnMain}>
              {save.isPending ? 'Saving…' : 'Confirm group'}
            </button>
          </div>
        </div>
      )}

      {v.group.ready && (
        <div className={card}>
          <div className="space-y-2 max-h-[420px] overflow-y-auto" data-group-messages>
            {groupMsgs.length === 0 && sending == null && <div className="text-[13px] text-muted">No messages yet.</div>}
            {groupMsgs.map((m, i) => {
              const newDay = i === 0 || day(groupMsgs[i - 1]!.at) !== day(m.at);
              if (m.via === 'note') return ( // Dec 21 #7: a group update, shown centered
                <div key={i}>
                  {newDay && <div className="text-center text-[11.5px] font-bold text-muted py-1">{day(m.at)}</div>}
                  <div className="text-center text-[12px] text-muted py-1">{m.text} <span className="opacity-70">· {time(m.at)}</span></div>
                </div>
              );
              const mine = m.via === 'app';
              return (
                <div key={i}>
                  {newDay && <div className="text-center text-[11.5px] font-bold text-muted py-1">{day(m.at)}</div>}
                  <div className={mine ? 'flex justify-end' : 'flex justify-start'}>
                    <div className={mine ? 'max-w-[85%] rounded-[14px] rounded-br-[4px] bg-forest/10 px-3 py-2' : 'max-w-[85%] rounded-[14px] rounded-bl-[4px] bg-cream px-3 py-2'}>
                      <div className="text-[12px] font-bold text-ink">{m.name}</div>
                      <div className="text-[14px] text-ink whitespace-pre-wrap break-words">{m.text}</div>
                      <div className="text-[11px] text-muted text-right">
                        {time(m.at)}
                        {m.status === 'held' ? ' · waits for after Shabbos' : m.status === 'sending' ? ' · sending…'
                          : m.failed ? ` · ${m.failed} didn't go through` : ''}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {sending != null && (
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-[14px] rounded-br-[4px] bg-forest/10 px-3 py-2 opacity-70">
                  <div className="text-[14px] text-ink whitespace-pre-wrap break-words">{sending}</div>
                  <div className="text-[11px] text-muted text-right">sending…</div>
                </div>
              </div>
            )}
          </div>
          <div className="flex gap-2 items-end">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={600} placeholder="Message the group"
                      className="flex-1 rounded-[10px] border border-line px-3 py-2 text-[14px]" data-group-text />
            <button type="button" disabled={send.isPending || !text.trim()} onClick={() => send.mutate(text.trim())} data-group-send
                    className="haptic rounded-[10px] bg-forest px-4 py-2 text-[14px] font-bold text-paper disabled:opacity-50">
              {send.isPending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      )}
      {msg && <div className={msg.ok ? 'text-[13px] font-bold text-forest' : 'text-[13px] font-bold text-clay'}>{msg.text}</div>}

      {v.group.ready && (
        <div className="text-[12px] text-muted space-y-1 px-1" data-group-check>
          {others.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowOthers((x) => !x)} className="underline font-bold">
                {others.length} text{others.length === 1 ? '' : 's'} from numbers not in the group {showOthers ? '(hide)' : '(show)'}
              </button>
              {showOthers && others.map((m, i) => <div key={i} className="pl-2">{when(m.at)} · {m.name}: {m.text.length > 120 ? `${m.text.slice(0, 119)}…` : m.text}</div>)}
            </div>
          )}
          {v.check && (
            <div>
              Phone system check {when(v.check.at)}: {v.check.ok ? 'OK' : <span className="font-bold text-clay">{v.check.error || 'refused'}{v.check.status ? ` (${v.check.status})` : ''}</span>}
              {v.lastSend ? <> · last text out {v.lastSend.ok ? 'accepted' : <span className="font-bold text-clay">refused: {v.lastSend.error || 'no reason given'}</span>}</> : null}
            </div>
          )}
          {v.check && v.check.seen != null && (
            // Nov 26 client: what the phone system handed back, for fixing the group (screenshot this for support)
            <details className="mt-1">
              <summary className="cursor-pointer">Details for support: {v.check.seen} texts seen, {v.check.forGroup ?? 0} sent to the group number</summary>
              {v.check.sample && <pre className="mt-1 whitespace-pre-wrap break-all text-[11px] bg-cream/60 rounded-[8px] p-2">{v.check.sample}</pre>}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

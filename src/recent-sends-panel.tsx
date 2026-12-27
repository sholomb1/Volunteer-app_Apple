// Dec 21 client (#8): "Recent sends" tab in Dispatchers → Messaging.
// Read-only: the texts + WhatsApp messages that went out in the last 3 days.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

type Send = { channel: 'sms' | 'whatsapp'; at: string; text: string; status: string | null; last4: string | null };

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const STATUS_TONE: Record<string, string> = {
  sent: 'text-forest', delivered: 'text-forest',
  failed: 'text-clay',
  queued: 'text-muted', claimed: 'text-muted',
};

// Dec 22 client ("Show broadcast not each msg"): the same message sent to many people within a few minutes
// is ONE card ("Sent to 12 people"), with the list of who (last 4 digits) behind "Show who".
type Group = { key: string; text: string; at: string; rows: Send[] };
function groupSends(rows: Send[]): Group[] {
  const out: Group[] = [];
  const open = new Map<string, Group>();
  for (const r of rows) { // newest first
    const g = open.get(r.text);
    if (g && Math.abs(new Date(g.rows[g.rows.length - 1]!.at).getTime() - new Date(r.at).getTime()) <= 10 * 60_000) { g.rows.push(r); continue; }
    const ng: Group = { key: `${r.at}|${out.length}`, text: r.text, at: r.at, rows: [r] };
    out.push(ng); open.set(r.text, ng);
  }
  return out;
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function SendCard({ g }: { g: Group }) {
  const [showWho, setShowWho] = useState(false);
  const n = g.rows.length;
  const wa = g.rows.filter((r) => r.channel === 'whatsapp').length;
  const sms = n - wa;
  const failed = g.rows.filter((r) => r.status === 'failed').length;
  const waiting = g.rows.filter((r) => r.status === 'queued' || r.status === 'claimed').length; // Dec 23 bug: still going out read "sent"
  const one = n === 1 ? g.rows[0]! : null;
  return (
    <div className="rounded-[14px] border border-line bg-paper px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink">
          {one ? (one.channel === 'whatsapp' ? '\u{1F4AC} WhatsApp' : '\u2709\uFE0F Text') : `\u{1F4E3} Sent to ${plural(n, 'person').replace('persons', 'people')}`}
          {one?.last4 && <span className="text-muted font-normal">{'\u00b7'} ending {one.last4}</span>}
          {!one && <span className="text-muted font-normal">{'\u00b7'} {[sms ? plural(sms, 'text') : '', wa ? `${wa} WhatsApp` : ''].filter(Boolean).join(' \u00b7 ')}</span>}
        </span>
        <span className={'text-[11.5px] font-bold ' + (one ? (STATUS_TONE[String(one.status)] ?? 'text-muted') : failed ? 'text-clay' : waiting ? 'text-muted' : 'text-forest')}>
          {one ? (one.status === 'queued' || one.status === 'claimed' ? 'still sending' : (one.status ?? '')) : [failed ? `${failed} failed` : '', waiting ? `${waiting} still sending` : ''].filter(Boolean).join(' \u00b7 ') || 'sent'}
        </span>
      </div>
      <div className="text-[14px] text-ink whitespace-pre-wrap break-words">{g.text}</div>
      <div className="flex items-center justify-between gap-2 mt-1">
        {!one ? <button type="button" onClick={() => setShowWho((v) => !v)} className="text-[11.5px] font-bold text-forest underline">{showWho ? 'Hide who' : 'Show who'}</button> : <span />}
        <span className="text-[11px] text-muted">{when(g.at)}</span>
      </div>
      {showWho && !one && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {g.rows.map((r, i) => (
            <span key={i} className={'rounded-full border border-line px-2 py-0.5 text-[11px] ' + (r.status === 'failed' ? 'text-clay' : 'text-muted')}>
              {r.channel === 'whatsapp' ? '\u{1F4AC}' : '\u2709\uFE0F'} {r.last4 ?? '\u2014'}{r.status === 'failed' ? ' failed' : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function RecentSendsPanel() {
  const q = useQuery({
    queryKey: ['recent-sends'],
    queryFn: () => api<{ data: Send[] }>('/api/recent-sends'),
    refetchInterval: 15_000,
  });
  const rows = q.data?.data ?? [];
  const groups = useMemo(() => groupSends(rows), [rows]);
  return (
    <div className="space-y-3 max-w-2xl">
      <div className="text-[13px] text-muted">
        The texts and WhatsApp messages that went out in the last 3 days — newest first. A message sent to many people shows once. Read-only.
      </div>
      {q.isLoading && <div className="text-[13px] text-muted">Loading…</div>}
      {q.isError && !q.data && (
        <div className="rounded-[14px] border border-line bg-paper px-4 py-3 text-[13px] text-clay">
          Couldn't load. <button type="button" onClick={() => void q.refetch()} className="haptic font-bold underline">Try again</button>
        </div>
      )}
      {!q.isLoading && !(q.isError && !q.data) && rows.length === 0 && (
        <div className="rounded-[14px] border border-line bg-paper px-4 py-3 text-[13px] text-muted">
          Nothing sent in the last 3 days.
        </div>
      )}
      <div className="space-y-2">
        {groups.map((g) => <SendCard key={g.key} g={g} />)}
      </div>
    </div>
  );
}

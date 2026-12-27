// Nov 12 client: "Can we have a way to see if they respond to this number? Also to see prev announcements".
// Messaging → Other SMS → 📣 Past announcements: folded until tapped (loads only then), newest first.
// Each one: when, who sent it, the message, how it went out, and the replies with 💬 Reply.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { openOfficeText } from './office-texts';

type Reply = { phone: string; name: string | null; text: string; at: string; via: 'office' | 'text' | 'whatsapp' };
type Ann = { at: string; by: string | null; body: string; people: number; office: number; texts: number; failed: number; whatsapp: number; app: number; replies: Reply[] };

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pretty = (p: string) => (p.length === 10 ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p);
const VIA: Record<Reply['via'], string> = { office: 'Office number', text: 'Text', whatsapp: 'WhatsApp' };

function howLine(a: Ann): string {
  const parts: string[] = [];
  if (a.office) parts.push(`${a.office} from the office number (845) 363-5323`);
  if (a.texts - a.office > 0) parts.push(`${a.texts - a.office} from the pickup texting number`);
  if (a.whatsapp) parts.push(`${a.whatsapp} by WhatsApp`);
  if (a.app) parts.push(pl(a.app, 'app notification', 'app notifications'));
  if (a.failed) parts.push(`${a.failed} failed`);
  return parts.join(' · ');
}

function AnnCard({ a }: { a: Ann }) {
  const [open, setOpen] = useState(false);
  const n = a.replies.length;
  return (
    <div className="rounded-[10px] border border-line bg-paper">
      <button type="button" onClick={() => setOpen(!open)} className="w-full text-left px-3 py-2 haptic">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12px] font-bold text-ink">{when(a.at)}{a.by ? <span className="font-normal text-muted"> · {a.by}</span> : null}</div>
          <div className={n ? 'text-[12px] font-extrabold text-forest whitespace-nowrap' : 'text-[12px] text-muted whitespace-nowrap'}>
            {n ? `💬 ${pl(n, 'reply', 'replies')}` : 'No replies'} {open ? '▴' : '▾'}
          </div>
        </div>
        <div className={open ? 'text-[12.5px] text-ink whitespace-pre-wrap mt-1' : 'text-[12.5px] text-ink truncate mt-0.5'}>{a.body}</div>
        <div className="text-[11.5px] text-muted mt-0.5">{pl(a.people, 'person', 'people')}{howLine(a) ? ` · ${howLine(a)}` : ''}</div>
      </button>
      {open && (
        <div className="border-t border-line px-3 py-2 space-y-2">
          {n === 0 && <div className="text-[12px] text-muted">No one replied yet.</div>}
          {a.replies.map((r, i) => (
            <div key={i} className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] font-bold text-ink">{r.name ?? pretty(r.phone)} <span className="font-normal text-muted">· {when(r.at)} · {VIA[r.via]}</span></div>
                <div className="text-[12.5px] text-ink whitespace-pre-wrap break-words">{r.text}</div>
              </div>
              <button type="button" onClick={() => openOfficeText(r.phone, r.name)}
                      className="haptic shrink-0 rounded-full border border-forest/40 px-2.5 py-1 text-[11.5px] font-bold text-forest">💬 Reply</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const useAnnouncements = (enabled: boolean, poll = true) => useQuery({
  queryKey: ['past-announcements'],
  queryFn: () => api<{ data: Ann[] }>('/api/sms/announcements'),
  enabled, staleTime: 30_000, refetchInterval: enabled && poll ? 60_000 : false,
});

/** Nov 12 client: tell group messages apart from personal texts (Dispatch → Texts). Same start = same message. */
const norm = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 60).toLowerCase();
export function useGroupMessageCheck(enabled: boolean): (text: string) => boolean {
  const q = useAnnouncements(enabled, false);
  const bodies = new Set((q.data?.data ?? []).map((a) => norm(a.body)));
  return (text: string) => bodies.size > 0 && bodies.has(norm(text));
}

/** Nov 12 client: Dispatch → Texts → 📣 Group messages tab. */
export function GroupMessagesList() {
  const q = useAnnouncements(true);
  const rows = q.data?.data ?? [];
  return (
    <div className="space-y-2" data-group-messages>
      <div className="text-[12px] text-muted">Messages sent to many people at once (Messaging → Other SMS), last 90 days, newest first. Each one says which number it went from. Tap one to see who replied. Words like PICKUPS or 347 are left out, and so is anything sent after we texted that person about something else.</div>
      {q.isLoading && <div className="text-[13px] text-muted">Loading…</div>}
      {q.isError && <div className="text-[13px] text-clay font-bold">Couldn’t load them right now.</div>}
      {!q.isLoading && !q.isError && rows.length === 0 && <div className="text-[13px] text-muted">No group messages in the last 90 days.</div>}
      {rows.map((a) => <AnnCard key={a.at + a.body.slice(0, 20)} a={a} />)}
    </div>
  );
}

export function PastAnnouncements() {
  const [open, setOpen] = useState(false);
  const q = useAnnouncements(open);
  const rows = q.data?.data ?? [];
  return (
    <div className="mt-3 rounded-[10px] border border-line bg-cream/40 p-3" data-past-announcements>
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between haptic">
        <span className="text-[13px] font-extrabold text-ink">📣 Past announcements</span>
        <span className="text-[12px] font-bold text-forest">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <div className="text-[11.5px] text-muted">The last 90 days, newest first. Replies are what each person texted back about it (office number, text or WhatsApp). Words like PICKUPS or 347 are left out, and so is anything they sent after we texted them about something else.</div>
          {q.isLoading && <div className="text-[12px] text-muted">Loading…</div>}
          {q.isError && <div className="text-[12px] text-clay font-semibold">Couldn’t load them right now.</div>}
          {!q.isLoading && !q.isError && rows.length === 0 && <div className="text-[12px] text-muted">No announcements in the last 90 days.</div>}
          {rows.map((a) => <AnnCard key={a.at + a.body.slice(0, 20)} a={a} />)}
        </div>
      )}
    </div>
  );
}

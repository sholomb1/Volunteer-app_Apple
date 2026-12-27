/**
 * Dec 17 client: a dispatcher chat. Log in to see it. The office can message any dispatcher, and a
 * dispatcher can message any dispatcher. You can see who is online (and who is on shift now), open a
 * 1-on-1 chat, or send one message to every dispatcher ("Message all").
 *   GET  /api/dispatchers               roster + presence (portalLogin.lastSeenAt) + currentShift
 *   GET  /api/dispatch-chat/peers       everyone I have a chat with (also office logins not on the roster) + unread
 *   GET  /api/dispatch-chat/:userId     this chat's messages with that dispatcher login (marks theirs read)
 *   POST /api/dispatch-chat/:userId     { body } -> one message
 *   POST /api/dispatch-chat/broadcast   { body } -> a message to every dispatcher but me
 * Dec 22 client ("This is dispatch chat only"): its own thread — never [SMS] copies or the App chat. People
 * are reached at their dispatcher / office login (portalLogin.id), never their driver login. In-app only — no texts.
 * On a phone: the list, then the chat full width with a Back button.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { api, getUser } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { cx } from './design';
import { msgWhen } from './display';

type Roster = {
  id: number;
  firstName: string | null;
  lastName: string | null;
  unitNumber: string | number | null;
  userId: number | null;
  portalLogin: { id: number; lastSeenAt: string | null; role: string | null; isActive: boolean } | null;
  currentShift: unknown | null;
};
type Msg = { id: number; body: string; created_at: string; from_user_id: number; to_user_id: number };
/** Dec 22 client: someone I have a dispatcher-chat thread with + how many of their messages I haven't opened. */
type Peer = { userId: number; firstName: string | null; lastName: string | null; role: string | null; lastSeenAt: string | null; isActive: boolean; unread: number; lastAt: string };
type PeersResp = { data: Peer[]; total: number };

const ONLINE_MS = 5 * 60_000;
const isOnline = (ls: string | null | undefined) => !!ls && Date.now() - new Date(ls).getTime() < ONLINE_MS;
const fullName = (d: { firstName: string | null; lastName: string | null }, fallback = 'Dispatcher') =>
  `${d.firstName ?? ''} ${d.lastName ?? ''}`.trim() || fallback;
/** The login this chat reaches: their active dispatcher / office login (never the driver login). */
const chatId = (d: Roster) => (d.portalLogin?.isActive && d.portalLogin.id ? Number(d.portalLogin.id) : null);

// One shared query (list + side-menu badge) so it is fetched once.
const PEERS_KEY = ['dispatch-chat-peers'];
const peersQuery = {
  queryKey: PEERS_KEY,
  queryFn: () => summaryPart<PeersResp>('dispatch-chat-peers'), // Dec 24 speed: one office request; the office timer refreshes it (60 s)
  refetchOnWindowFocus: true,
};
/** Opening a thread marks that person's messages read on the server; show it right away. */
function clearUnread(qc: QueryClient, userId: number) {
  qc.setQueryData<PeersResp>(PEERS_KEY, (old) => {
    if (!old?.data?.some((p) => p.userId === userId && p.unread > 0)) return old;
    const data = old.data.map((p) => (p.userId === userId ? { ...p, unread: 0 } : p));
    return { data, total: data.reduce((n, p) => n + p.unread, 0) };
  });
}

/** Dec 22 client: unread Dispatcher chat messages, for the side-menu item. */
export function DispatchChatBadge() {
  const q = useQuery(peersQuery);
  const n = q.data?.total ?? 0;
  if (!n) return null;
  return <span className="ml-auto inline-grid place-items-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-paper text-[11px] font-extrabold" title="New dispatcher chat messages">{n > 99 ? '99+' : n}</span>;
}

type Row = { key: string; cid: number | null; name: string; sub: string; online: boolean; unread: number };

export function DispatcherChat() {
  const roster = useQuery({ queryKey: ['dispatchers-roster'], queryFn: () => api<{ data: Roster[] }>('/api/dispatchers'), refetchInterval: 60_000 });
  const peers = useQuery(peersQuery);
  const meId = Number(getUser()?.id) || 0;
  const [sel, setSel] = useState<{ userId: number; name: string } | null>(null);
  const [allOpen, setAllOpen] = useState(false);

  // Bug fix Dec 22: the roster, plus any office login who has chatted with me (not on the roster).
  const rosterRows = useMemo(() => (roster.data?.data ?? []).filter((d) => chatId(d) !== meId && Number(d.userId) !== meId), [roster.data, meId]);
  const people = useMemo(() => {
    const unreadBy = new Map((peers.data?.data ?? []).map((p) => [p.userId, p.unread] as const));
    const rows: Row[] = rosterRows.map((d) => {
      const cid = chatId(d);
      return {
        key: `r${d.id}`, cid, name: fullName(d), online: isOnline(d.portalLogin?.lastSeenAt), unread: cid ? unreadBy.get(cid) ?? 0 : 0,
        sub: !cid ? 'No app login yet' : [d.unitNumber ? `Unit #${d.unitNumber}` : '', d.currentShift ? '\u{1F7E2} on shift' : ''].filter(Boolean).join(' · '),
      };
    });
    const have = new Set(rows.map((r) => r.cid).filter(Boolean));
    for (const p of peers.data?.data ?? []) {
      if (p.userId === meId || have.has(p.userId)) continue;
      have.add(p.userId);
      const role = String(p.role ?? '').toLowerCase();
      rows.push({
        key: `u${p.userId}`, cid: p.userId, name: fullName(p, 'Office'), online: isOnline(p.lastSeenAt), unread: p.unread,
        sub: role === 'dispatcher' ? 'Dispatcher' : 'Office',
      });
    }
    return rows.sort((a, b) => {
      if (!!a.unread !== !!b.unread) return a.unread ? -1 : 1;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [rosterRows, peers.data, meId]);

  const onlineCount = people.filter((d) => d.online).length;
  // Same people "Message all" reaches on the server: each active dispatcher / office login on the roster once.
  const canChatCount = new Set(rosterRows.map(chatId).filter((n): n is number => !!n)).size;
  const open = allOpen || !!sel;
  const back = () => { setSel(null); setAllOpen(false); };

  // Bug fix Dec 22 (iPhone): size the chat to the visible screen (below whatever header sits above it),
  // so the send box is always on screen — also when the phone keyboard is open.
  const boxRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => {
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(300, Math.floor(vh - top - 12))}px`;
    };
    fit();
    const vv = window.visualViewport;
    window.addEventListener('resize', fit);
    vv?.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); vv?.removeEventListener('resize', fit); };
  }, []);

  return (
    <div ref={boxRef} className="flex h-[calc(100vh-150px)] gap-3">
      {/* Left: the dispatcher list (on a phone: hidden while a chat is open) */}
      <div className={cx('w-full shrink-0 overflow-y-auto rounded-[14px] border border-line bg-paper md:w-[300px]', open && 'hidden md:block')}>
        <div className="sticky top-0 z-10 border-b border-line bg-paper px-3 py-2">
          <div className="font-display font-semibold text-[15px] text-ink">Dispatchers</div>
          <div className="text-[12px] text-muted">{onlineCount} online now</div>
          <button
            type="button"
            onClick={() => { setAllOpen(true); setSel(null); }}
            disabled={canChatCount === 0}
            className={cx('mt-2 w-full rounded-full px-3 py-1.5 text-[13px] font-bold',
              allOpen ? 'bg-forest text-paper' : 'bg-sage text-forest hover:bg-sage/80', canChatCount === 0 && 'opacity-50')}>
            {'\u{1F4E3}'} Message all dispatchers ({canChatCount})
          </button>
        </div>
        {roster.isLoading ? (
          <div className="px-3 py-3 text-[13px] text-muted">Loading…</div>
        ) : roster.isError && people.length === 0 ? (
          <button type="button" onClick={() => roster.refetch()} className="w-full px-3 py-3 text-left text-[13px] font-bold text-clay">
            Couldn’t load. Tap to try again.
          </button>
        ) : people.length === 0 ? (
          <div className="px-3 py-3 text-[13px] text-muted">No other dispatchers yet.</div>
        ) : (
          <ul>
            {people.map((d) => {
              const cid = d.cid;
              const active = !!cid && sel?.userId === cid;
              return (
                <li key={d.key}>
                  <button
                    type="button"
                    disabled={!cid}
                    onClick={() => { if (cid) { setSel({ userId: cid, name: d.name }); setAllOpen(false); } }}
                    className={cx('flex w-full items-center gap-2 border-b border-line/60 px-3 py-2.5 text-left',
                      active ? 'bg-sage/40' : 'hover:bg-cream', !cid && 'opacity-60')}>
                    <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', d.online ? 'bg-forest' : 'bg-line-2 border border-line')} title={d.online ? 'Online now' : 'Offline'} />
                    <span className="min-w-0 flex-1">
                      <span className={cx('block truncate text-[13.5px] text-ink', d.unread ? 'font-extrabold' : 'font-bold')}>{d.name}</span>
                      <span className="block truncate text-[11.5px] text-muted">{d.sub}</span>
                    </span>
                    {d.unread > 0 && !active && (
                      <span className="inline-grid place-items-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-paper text-[11px] font-extrabold" title="New messages">
                        {d.unread > 99 ? '99+' : d.unread}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Right: a 1-on-1 chat, the "message all" box, or a hint (on a phone: full width with Back) */}
      <div className={cx('min-h-0 min-w-0 flex-1 flex-col gap-2', open ? 'flex' : 'hidden md:flex')}>
        {open && (
          <button type="button" onClick={back} className="shrink-0 self-start rounded-full px-2 py-1 text-[14px] font-bold text-forest md:hidden">
            ‹ Back
          </button>
        )}
        <div className="min-h-0 flex-1">
          {allOpen ? (
            <BroadcastBox count={canChatCount} onDone={back} />
          ) : sel ? (
            <DispatchThread key={sel.userId} userId={sel.userId} title={sel.name} />
          ) : (
            <div className="flex h-full items-center justify-center rounded-[14px] border border-dashed border-line bg-paper/60 px-6 text-center text-[13px] text-muted">
              Pick a dispatcher to chat, or tap “{'\u{1F4E3}'} Message all dispatchers.”
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** One dispatcher-chat thread. Only messages sent in this chat (the server filters). Polls every 5 s. */
function DispatchThread({ userId, title }: { userId: number; title: string }) {
  const me = Number(getUser()?.id) || 0;
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const key = ['dispatch-chat', userId];
  const messages = useQuery({
    queryKey: key,
    queryFn: () => api<{ data: Msg[] }>(`/api/dispatch-chat/${userId}`),
    refetchInterval: 5000,
  });
  const send = useMutation({
    mutationFn: (body: string) => api<{ data: Msg }>(`/api/dispatch-chat/${userId}`, { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: () => { setText(''); qc.invalidateQueries({ queryKey: key }); },
  });
  // Dec 23 bug: a new message pulled you down while you read older ones. Follow the bottom only if you are
  // already near it (or it's your own message); otherwise show "New messages ↓".
  const nearBottom = useRef(true);
  const lastId = useRef<number | null>(null);
  const [newBelow, setNewBelow] = useState(false);
  const toBottom = () => { scrollRef.current?.scrollTo({ top: 1e6 }); nearBottom.current = true; setNewBelow(false); };
  useEffect(() => {
    const list = messages.data?.data ?? [];
    const last = list[list.length - 1];
    const lid = last ? Number(last.id) : null;
    if (lid === lastId.current) return;
    const first = lastId.current == null;
    lastId.current = lid;
    if (first || nearBottom.current || (last && Number(last.from_user_id) === me)) toBottom();
    else setNewBelow(true);
  }, [messages.data, me]);
  // Loading the thread marks their messages read (server) — clear the unread count here too.
  useEffect(() => { if (messages.data) clearUnread(qc, userId); }, [messages.data, qc, userId]);
  const rows = messages.data?.data ?? [];

  const body = useMemo(() => (messages.isLoading ? (
    <div className="py-4 text-center text-[12px] text-muted">Loading…</div>
  ) : messages.isError && !messages.data ? (
    <button type="button" onClick={() => messages.refetch()} className="w-full py-6 text-center text-[13px] font-bold text-clay">
      Couldn’t load. Tap to try again.
    </button>
  ) : rows.length === 0 ? (
    <div className="py-6 text-center text-[13px] text-muted">No messages yet. Say hi {'\u{1F44B}'}</div>
  ) : rows.map((m) => {
    const mine = Number(m.from_user_id) === me;
    return (
      <div key={m.id} className={cx('flex', mine ? 'justify-end' : 'justify-start')}>
        <div className={cx('max-w-[78%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-[14px]',
          mine ? 'bg-forest text-paper' : 'border border-line bg-paper text-ink')}>
          <div>{m.body}</div>
          <div className={cx('mt-0.5 text-[11px]', mine ? 'text-paper/70' : 'text-muted')}>{msgWhen(m.created_at)}</div>
        </div>
      </div>
    );
  })), [messages.isLoading, messages.isError, messages.data, rows, me]);

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[14px] border border-line bg-paper">
      <div className="shrink-0 border-b border-line px-4 py-3">
        <div className="truncate text-[16px] font-bold">{title}</div>
        <div className="truncate text-[12px] text-muted">Dispatcher chat · in the app only</div>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-cream/50 px-3 py-3"
           onScroll={(e) => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; if (nearBottom.current && newBelow) setNewBelow(false); }}>{body}</div>
      {newBelow && (
        <button type="button" onClick={toBottom} className="haptic shrink-0 self-center -mt-10 mb-1 rounded-full bg-forest px-3 py-1 text-[12.5px] font-bold text-paper shadow-card relative z-10">
          New messages ↓
        </button>
      )}
      {send.isError && <div className="shrink-0 px-3 pt-2 text-[13px] font-bold text-clay">Couldn’t send. Try again.</div>}
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(text.trim()); }}
            className="flex shrink-0 items-center gap-2 border-t border-line bg-paper px-3 py-2.5">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…"
               className="min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-line bg-cream/50 px-3 py-2.5 text-[16px] outline-none focus:border-forest focus:bg-paper" />
        <button type="submit" disabled={!text.trim() || send.isPending} aria-label="Send"
                className="haptic grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-forest text-paper disabled:opacity-40">
          <Send size={18} />
        </button>
      </form>
    </div>
  );
}

function BroadcastBox({ count, onDone }: { count: number; onDone: () => void }) {
  const [text, setText] = useState('');
  const [sentTo, setSentTo] = useState<number | null>(null);
  const send = useMutation({
    mutationFn: (body: string) => api<{ data: { sent: number } }>('/api/dispatch-chat/broadcast', { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: (r) => { setSentTo(r?.data?.sent ?? 0); setText(''); },
  });
  return (
    <div className="flex h-full flex-col overflow-y-auto rounded-[14px] border border-line bg-paper p-4">
      <div className="font-display font-semibold text-[16px] text-ink">{'\u{1F4E3}'} Message all dispatchers</div>
      <div className="mt-0.5 text-[12.5px] text-muted">Goes to every dispatcher ({count}) in this chat, from you. In the app only — it does not text them.</div>
      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setSentTo(null); }}
        rows={5}
        placeholder="Type a message for all dispatchers…"
        className="mt-3 w-full resize-none rounded-[12px] border border-line bg-paper px-3 py-2 text-[16px] text-ink outline-none focus:border-forest" />
      {sentTo !== null && <div className="mt-2 text-[13px] font-bold text-forest">✓ Sent to {sentTo} dispatcher{sentTo === 1 ? '' : 's'}.</div>}
      {send.isError && <div className="mt-2 text-[13px] font-bold text-clay">Couldn’t send. Try again.</div>}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => send.mutate(text.trim())}
          disabled={!text.trim() || send.isPending}
          className={cx('rounded-full px-4 py-1.5 text-[13.5px] font-bold', (!text.trim() || send.isPending) ? 'bg-line-2 text-muted' : 'bg-forest text-paper hover:bg-forest/90')}>
          {send.isPending ? 'Sending…' : 'Send to all'}
        </button>
        <button type="button" onClick={onDone} className="rounded-full px-3 py-1.5 text-[13.5px] font-bold text-muted hover:text-ink">Close</button>
      </div>
    </div>
  );
}

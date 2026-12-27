/**
 * Nov 17 client (volunteer wish list, "build all of them"):
 *  - 📣 Announcements: the office announcements this driver got (Home button with a red dot → /announcements).
 *  - 💬 Feedback: an idea or a problem → the office's Problem reports (Tasks & follow-ups → Bug reports).
 *  - 🧭 After "I picked it up": a pop-up with one big "Directions to the center" button (phones block
 *    opening Maps by itself, so it's one tap).
 * Server: apps/api/src/routes/driver-extras.ts.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getToken } from './api';
import { ArrowLeft } from 'lucide-react';

type Ann = { at: string; body: string };
const annList = () => api<{ data: Ann[]; unread: number }>('/api/me/announcements');
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Dec 24 Yakov ("add this on the side to keep the main page cleaner"): the unread count for the side menu. */
export function useAnnouncementsUnread(enabled: boolean): number {
  const q = useQuery({ queryKey: ['my-announcements'], queryFn: annList, staleTime: 60_000, refetchOnWindowFocus: true, enabled: enabled && !!getToken() });
  return q.data?.unread ?? 0;
}

/** Home: 📣 Announcements (red dot = new) and 💬 Feedback. Dec 24 Yakov: no longer on Home (moved to the side menu). */
export function HomeExtras() {
  const nav = useNavigate();
  const [fb, setFb] = useState(false);
  const q = useQuery({ queryKey: ['my-announcements'], queryFn: annList, staleTime: 60_000, refetchOnWindowFocus: true, enabled: !!getToken() });
  const unread = q.data?.unread ?? 0;
  const btn = 'haptic relative flex-1 min-h-[44px] rounded-[12px] border border-line bg-paper px-3 text-[14.5px] font-bold text-forest';
  return (
    <>
      <div className="mt-3 flex gap-2.5">
        <button type="button" data-announcements-btn onClick={() => nav('/announcements')} className={btn}>
          📣 Announcements
          {unread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 grid place-items-center rounded-full bg-clay text-paper text-[11px] font-extrabold border-2 border-cream">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
        <button type="button" data-feedback-btn onClick={() => setFb(true)} className={btn}>💬 Feedback</button>
      </div>
      <button type="button" data-directory-btn onClick={() => nav('/directory')} className={`${btn} mt-2.5 w-full`}>👥 Member directory</button>
      {fb && <FeedbackSheet onClose={() => setFb(false)} />}
    </>
  );
}

export function AnnouncementsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['my-announcements'], queryFn: annList, staleTime: 30_000 });
  const [newCount, setNewCount] = useState<number | null>(null);
  useEffect(() => {
    if (!q.data || newCount !== null) return;
    setNewCount(q.data.unread);
    if (q.data.unread > 0) {
      void api('/api/me/announcements/seen', { method: 'POST' })
        .then(() => qc.setQueryData(['my-announcements'], (d: any) => (d ? { ...d, unread: 0 } : d)))
        .catch(() => {});
    }
  }, [q.data, newCount, qc]);
  const list = q.data?.data ?? [];
  return (
    <div className="min-h-screen pb-[80px]">
      <div className="flex items-center gap-3 px-5 py-3">
        <button onClick={() => { if (window.history.length <= 1) nav('/', { replace: true }); else nav(-1); }} aria-label="Back"
                className="haptic grid h-[44px] w-[44px] place-items-center rounded-full bg-paper border border-line">
          <ArrowLeft size={20} />
        </button>
        <div className="font-display font-semibold text-[20px]">📣 Announcements</div>
      </div>
      <main className="px-5 pt-2 space-y-2.5">
        <p className="text-[13.5px] text-muted">Messages the office sent you (last 90 days). They also came by text, WhatsApp or app notification.</p>
        {q.isLoading && <div className="text-[14px] text-muted py-6 text-center">Loading…</div>}
        {q.isError && !q.data && <div className="text-[14px] text-clay py-6 text-center">Couldn't load. Check your signal and try again.</div>}
        {q.data && list.length === 0 && (
          <div className="rounded-[16px] border border-line bg-paper px-4 py-6 text-center text-[14px] text-muted">No announcements yet.</div>
        )}
        {list.map((a, i) => (
          <div key={i} data-announcement className="rounded-[14px] border border-line bg-paper px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[12.5px] font-bold text-muted">{when(a.at)}</div>
              {newCount != null && i < newCount && <span className="rounded-full bg-clay text-paper px-2 py-0.5 text-[10.5px] font-extrabold">NEW</span>}
            </div>
            <div className="mt-1 text-[15px] text-ink whitespace-pre-wrap break-words"><bdi dir="auto">{a.body}</bdi></div>
          </div>
        ))}
      </main>
    </div>
  );
}

export function FeedbackSheet({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<'idea' | 'problem'>('idea');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const send = async () => {
    if (text.trim().length < 2) { setErr('Please write a few words.'); return; }
    setBusy(true); setErr(null);
    try {
      await api('/api/me/feedback', { method: 'POST', body: JSON.stringify({ kind, text: text.trim() }) });
      setDone(true);
    } catch (e: any) {
      setErr(e?.message || "Couldn't send. Check your signal and try again.");
    } finally { setBusy(false); }
  };
  const pill = (k: 'idea' | 'problem', label: string) => (
    <button type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={'haptic flex-1 min-h-[44px] rounded-[10px] border-[1.4px] text-[14.5px] font-bold ' +
              (kind === k ? 'border-forest bg-sage text-forest' : 'border-line-2 bg-paper text-ink')}>{label}</button>
  );
  return (
    <div onClick={() => { if (!busy) onClose(); }} className="fixed inset-0 z-[3000] bg-ink/50 grid place-items-center p-4">
      <div onClick={(e) => e.stopPropagation()} data-feedback-sheet className="bg-paper rounded-[18px] shadow-lift w-full max-w-sm p-5">
        {done ? (
          <>
            <div className="font-display font-semibold text-[20px]">Thank you! 🙏</div>
            <p className="text-[15px] text-ink mt-2">The office got it. If they have a question, they'll text you.</p>
            <button type="button" onClick={onClose} className="haptic mt-4 w-full min-h-[48px] rounded-[12px] bg-forest text-paper text-[16px] font-bold">Close</button>
          </>
        ) : (
          <>
            <div className="font-display font-semibold text-[20px]">💬 Feedback</div>
            <p className="text-[14px] text-muted mt-1">Ideas, suggestions or a problem. It goes straight to the office.</p>
            <div className="mt-3 flex gap-2">{pill('idea', '💡 Idea')}{pill('problem', '🐞 Problem')}</div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={2000} autoFocus
                      placeholder={kind === 'idea' ? 'What would make it better?' : 'What went wrong?'}
                      className="mt-3 w-full rounded-[10px] border-[1.4px] border-line-2 bg-paper px-3.5 py-3 text-[16px] outline-none focus:border-forest" />
            {err && <div className="mt-2 text-[14px] font-bold text-clay">{err}</div>}
            <div className="mt-3 flex gap-2.5">
              <button type="button" onClick={onClose} disabled={busy} className="haptic flex-1 min-h-[48px] rounded-[12px] border border-line-2 text-[16px] font-bold text-ink">Cancel</button>
              <button type="button" onClick={send} disabled={busy} className="haptic flex-1 min-h-[48px] rounded-[12px] bg-forest text-paper text-[16px] font-bold disabled:opacity-60">{busy ? 'Sending…' : 'Send'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** After "I picked it up": one big button to the center (or the family, for a delivery). */
export function DirectionsPrompt({ name, address, onClose }: { name: string; address: string; onClose: () => void }) {
  const href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
  return (
    <div onClick={onClose} className="fixed inset-0 z-[3000] bg-ink/50 grid place-items-center p-4">
      <div onClick={(e) => e.stopPropagation()} data-directions-prompt className="bg-paper rounded-[18px] shadow-lift w-full max-w-sm p-5 text-center">
        <div className="font-display font-semibold text-[20px]">Great, you picked it up! 👍</div>
        <p className="text-[15px] text-ink mt-2">Next stop: <b><bdi dir="auto">{name}</bdi></b><br /><span className="text-muted">{address}</span></p>
        <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(onClose, 300)}
           className="haptic mt-4 grid place-items-center w-full min-h-[52px] rounded-[12px] bg-forest text-paper text-[17px] font-bold">🧭 Directions</a>
        <button type="button" onClick={onClose} className="haptic mt-2 w-full min-h-[44px] text-[15px] font-bold text-muted">Not now</button>
      </div>
    </div>
  );
}

/** Nov 18 client + Yakov: 👥 Member directory: name, unit # and cell of every active volunteer.
 *  Each driver can hide themselves. API: GET / PUT /api/me/directory (driver-extras.ts). */
type DirRow = { name: string; unit: number | null; phone: string | null; tel: string | null; me: boolean };
export function DirectoryPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['member-directory'], queryFn: () => api<{ data: DirRow[]; meHidden: boolean }>('/api/me/directory'), staleTime: 5 * 60_000 });
  const [find, setFind] = useState('');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const hidden = !!q.data?.meHidden;
  const toggle = async () => {
    setSaving(true); setNote(null);
    try {
      await api('/api/me/directory', { method: 'PUT', body: JSON.stringify({ hidden: !hidden }) });
      await qc.invalidateQueries({ queryKey: ['member-directory'] });
      setNote(!hidden ? "You're hidden. Others won't see you here." : "You're in the directory again.");
    } catch (e: any) { setNote(e?.message || "Couldn't save. Try again."); } finally { setSaving(false); }
  };
  const f = find.trim().toLowerCase();
  const list = (q.data?.data ?? []).filter((r) => !f || r.name.toLowerCase().includes(f) || String(r.unit ?? '') === f.replace('#', '') || (r.tel ?? '').includes(f.replace(/\D/g, '') || '~'));
  return (
    <div className="min-h-screen pb-[80px]">
      <div className="flex items-center gap-3 px-5 py-3">
        <button onClick={() => { if (window.history.length <= 1) nav('/', { replace: true }); else nav(-1); }} aria-label="Back"
                className="haptic grid h-[44px] w-[44px] place-items-center rounded-full bg-paper border border-line">
          <ArrowLeft size={20} />
        </button>
        <div className="font-display font-semibold text-[20px]">👥 Member directory</div>
      </div>
      <main className="px-5 pt-1 space-y-2.5">
        <label data-directory-me className="flex items-center justify-between gap-3 rounded-[14px] border border-line bg-paper px-4 py-3">
          <span className="text-[14.5px] font-bold text-ink">Show me in the directory</span>
          <input type="checkbox" checked={!hidden} disabled={saving || !q.data} onChange={() => void toggle()} className="h-6 w-6 accent-forest" />
        </label>
        {note && <div className="text-[13.5px] font-bold text-forest">{note}</div>}
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search name or unit #"
               className="w-full rounded-[12px] border-[1.4px] border-line-2 bg-paper px-3.5 py-2.5 text-[16px] outline-none focus:border-forest" />
        {q.isLoading && <div className="text-[14px] text-muted py-6 text-center">Loading…</div>}
        {q.isError && !q.data && <div className="text-[14px] text-clay py-6 text-center">Couldn't load. Check your signal and try again.</div>}
        {q.data && list.length === 0 && <div className="text-[14px] text-muted py-6 text-center">No one found.</div>}
        <div className="rounded-[14px] border border-line bg-paper divide-y divide-line/70">
          {list.map((r, i) => (
            <div key={i} data-directory-row className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-ink truncate"><bdi dir="auto">{r.name}</bdi>{r.me && <span className="ml-1.5 text-[12px] font-bold text-muted">(you)</span>}</div>
                <div className="text-[13px] text-muted">{r.unit != null ? `Unit #${r.unit}` : 'No unit #'}{r.phone ? ` · ${r.phone}` : ''}</div>
              </div>
              {r.tel && !r.me && (
                <div className="flex gap-1.5 shrink-0">
                  <a href={`tel:${r.tel}`} aria-label={`Call ${r.name}`} className="haptic grid h-[40px] w-[40px] place-items-center rounded-full border border-line bg-cream text-[17px]">📞</a>
                  <a href={`sms:${r.tel}`} aria-label={`Text ${r.name}`} className="haptic grid h-[40px] w-[40px] place-items-center rounded-full border border-line bg-cream text-[17px]">💬</a>
                </div>
              )}
            </div>
          ))}
        </div>
        {q.data && <p className="text-[12.5px] text-muted text-center pt-1">{list.length} {list.length === 1 ? 'member' : 'members'}. Please use these numbers only for Zeh L'Zeh.</p>}
      </main>
    </div>
  );
}

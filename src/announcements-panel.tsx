/**
 * Dec 20 client (Yakov): Announcements board. Admins pin notices dispatchers
 * should know (e.g. how to transfer a call). Dispatchers see it read-only.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pin, Trash2, Plus, Pencil } from 'lucide-react';
import { api, getUser, canOfficeOnly } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { cx, Button } from './design';
import { fmtDay } from './time-format';
import { uiConfirm } from './ui-dialogs';

type Announcement = { id: string; title: string; body: string; pinned: boolean; createdAt: string; updatedAt: string };

const annApi = {
  list: () => summaryPart<{ data: Announcement[] }>('announcements'), // Dec 24 speed: with the other office parts (same answer as /api/announcements)
  save: (body: { id?: string; title: string; body: string; pinned: boolean }) => api<{ data: unknown }>('/api/announcements', { method: 'POST', body: JSON.stringify(body) }),
  remove: (id: string) => api<{ data: unknown }>(`/api/announcements/${id}`, { method: 'DELETE' }),
};

// Dec 22 client ("Show mark or new"): a red count on the Announcements menu item for notices you haven't
// opened yet, and a NEW tag on them. "Seen" = the newest notice time when you last opened the page (this device).
const seenKey = () => `ann_seen_${getUser()?.id ?? 'x'}`;
const readSeen = (): string => { try { return localStorage.getItem(seenKey()) ?? ''; } catch { return ''; } };
const stamp = (a: Announcement) => String(a.updatedAt || a.createdAt || '');
export function AnnouncementsBadge() {
  const q = useQuery({ queryKey: ['announcements'], queryFn: annApi.list, staleTime: 60_000 }); // Dec 24 speed: the office timer refreshes it (5 min, not while hidden)
  const [seen, setSeen] = useState(readSeen);
  useEffect(() => { const f = () => setSeen(readSeen()); window.addEventListener('ann-seen', f); return () => window.removeEventListener('ann-seen', f); }, []);
  const n = (q.data?.data ?? []).filter((a) => stamp(a) > seen).length;
  if (!n) return null;
  return <span className="ml-auto inline-grid place-items-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-paper text-[11px] font-extrabold" title="New announcements">{n > 99 ? '99+' : n}</span>;
}

export function AnnouncementsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['announcements'], queryFn: annApi.list });
  const list = q.data?.data ?? [];
  const [seenAtOpen] = useState(readSeen); // NEW tags stay while the page is open
  useEffect(() => { // opening the page marks everything as seen
    if (!list.length) return;
    const top = list.map(stamp).sort().pop() ?? '';
    if (top > readSeen()) { try { localStorage.setItem(seenKey(), top); } catch { /* private mode */ } window.dispatchEvent(new Event('ann-seen')); }
  }, [list]);
  const canEdit = canOfficeOnly(getUser()?.role);
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['announcements'] });
  const del = useMutation({ mutationFn: annApi.remove, onSuccess: invalidate });

  return (
    <div className="space-y-4 max-w-[640px]">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-muted">Notices for dispatchers. Pinned notes show first.</div>
        {canEdit && <Button size="sm" variant="forest" icon={<Plus size={14} />} onClick={() => setEditing('new')}>Add</Button>}
      </div>
      {editing && canEdit && <AnnEditor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); invalidate(); }} />}
      {q.isLoading ? <div className="text-[13.5px] text-muted text-center py-8">Loading...</div> :
       q.isError && !q.data ? <div className="text-[13.5px] text-clay text-center py-8">Couldn't load. <button type="button" onClick={() => void q.refetch()} className="haptic font-bold underline">Try again</button></div> :
       list.length === 0 ? <div className="text-[13.5px] text-muted text-center py-8">No announcements yet.</div> :
       <div className="space-y-2">
         {list.map((a) => (
           <div key={a.id} className={cx('rounded-[12px] border p-3', a.pinned ? 'border-forest/40 bg-cream/50' : 'border-line bg-paper')}>
             <div className="flex items-start gap-2">
               {a.pinned && <Pin size={15} className="text-forest mt-0.5 shrink-0" />}
               <div className="flex-1 min-w-0">
                 <div className="font-semibold text-[15px] text-ink">{stamp(a) > seenAtOpen && <span className="mr-1.5 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-extrabold text-paper align-middle">NEW</span>}{a.title}</div>
                 {a.body && <div className="text-[13.5px] text-ink/80 whitespace-pre-line mt-0.5">{a.body}</div>}
                 <div className="text-[11.5px] text-muted mt-1">{fmtDay(a.updatedAt || a.createdAt)}</div>
               </div>
               {canEdit && (
                 <div className="flex gap-1 shrink-0">
                   <button onClick={() => setEditing(a)} className="haptic p-1.5 text-muted hover:text-forest" aria-label="Edit"><Pencil size={15} /></button>
                   <button onClick={async () => { if (await uiConfirm('Delete this announcement?')) del.mutate(a.id); }} className="haptic p-1.5 text-muted hover:text-clay" aria-label="Delete"><Trash2 size={15} /></button>
                 </div>
               )}
             </div>
           </div>
         ))}
       </div>}
    </div>
  );
}

function AnnEditor({ initial, onClose, onSaved }: { initial: Announcement | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [pinned, setPinned] = useState(initial?.pinned ?? false);
  const save = useMutation({
    mutationFn: () => annApi.save({ id: initial?.id, title: title.trim(), body: body.trim(), pinned }),
    onSuccess: onSaved,
  });
  const input = 'w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px] text-ink focus:outline-none focus:border-forest';
  return (
    <div className="rounded-[12px] border border-forest/40 bg-paper p-3 space-y-2">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className={input} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="Details (optional)" className={input} />
      <label className="flex items-center gap-2 text-[13px] text-ink">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="h-4 w-4 accent-forest" /> Pin to top
      </label>
      <div className="flex gap-2">
        <Button size="sm" variant="forest" onClick={() => save.mutate()} disabled={!title.trim() || save.isPending}>Save</Button>
        {save.isError && <span className="self-center text-[12px] text-red-700">Couldn't save. Try again.</span>}
        <button onClick={onClose} className="haptic rounded-full border border-line bg-paper px-4 py-1.5 text-[13px] font-bold text-ink">Cancel</button>
      </div>
    </div>
  );
}

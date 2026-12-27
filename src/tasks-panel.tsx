/**
 * Task Management (client New UI Plan §6, Oct 2 2026).
 * One list for recruiting, prospect, follow-up and general office tasks:
 * assignee, due date, priority, status, notes, next follow-up and history.
 * Driver / supplier conversations stay under Messaging.
 * Backend: apps/api/src/routes/tasks.ts (zlz.tasks / zlz.task_history).
 *
 * Dec 10 client: "Move to To-Do" (task-from-message.tsx) — filters My tasks / Assigned by me /
 * Office & shared / All open / Overdue / Completed; the task card shows the message it came from,
 * and Take responsibility / Start / Mark completed (note) / Reopen / Pass to someone else.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getUser } from './api';
import { cx, SearchBar, DateInput } from './design';
import { ReporterBox } from './report-problem'; // Oct 16 client: Text them + Copy for Claude
import { readCoordNav, writeCoordNav } from './nav-state';
import { GROUP_LABEL, taskStatusWords, takePendingTask, openConversation, openChat } from './task-from-message';

type Can = { view: boolean; claim: boolean; assign: boolean; work: boolean; complete: boolean; reopen: boolean; edit: boolean };
type Source = { type: string; id: string; key: string; channel: 'text' | 'whatsapp' | 'app' | 'store_app'; direction: 'in' | 'out'; text: string; at: string; phone10: string | null; volunteerId: number | null; name: string | null; link: string; peerUserId?: number | null; chatKind?: 'volunteers' | 'stores' | null };
const CHANNEL_WORD: Record<string, string> = { text: 'Text', whatsapp: 'WhatsApp', app: 'App chat', store_app: 'Store chat' }; // Dec 11 client
type Task = {
  id: number; title: string; kind: Kind; relatedType: 'volunteer' | 'supplier' | 'prospect' | null;
  relatedId: number | null; relatedName: string | null; assigneeUserId: number | null; assigneeName: string | null;
  dueDate: string | null; priority: Priority; status: Status; notes: string | null; nextFollowupDate: string | null;
  createdAt: string; updatedAt: string; completedAt: string | null;
  createdByUserId: number | null; createdByName: string | null; group: 'coordinator' | 'office' | null;
  source: Source | null; overdue: boolean; can: Can;
  followerIds?: number[] | null; // Dec 22 client: followers
};
type Kind = 'general' | 'recruiting' | 'prospect' | 'follow_up';
type Priority = 'low' | 'normal' | 'high' | 'urgent';
type Status = 'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled';
type View = 'mine' | 'by_me' | 'shared' | 'all_open' | 'overdue' | 'done';

const KIND_LABEL: Record<Kind, string> = { general: 'General', recruiting: 'Recruiting', prospect: 'Prospect', follow_up: 'Follow-up' };
const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const STATUS_LABEL: Record<Status, string> = { open: 'New', in_progress: 'Working on it', waiting: 'Waiting', done: 'Done', cancelled: 'Cancelled' }; // Dec 22 client: New → Working on it → Done
const PRIORITY_TONE: Record<Priority, string> = {
  urgent: 'bg-clay text-paper', high: 'bg-clay-soft text-clay', normal: 'bg-line/70 text-muted', low: 'bg-cream text-muted',
};
const STATUS_TONE: Record<Status, string> = {
  open: 'bg-sky-soft text-sky-deep', in_progress: 'bg-amber-100 text-amber-800', waiting: 'bg-line/70 text-muted', done: 'bg-sage text-forest', cancelled: 'bg-cream text-muted',
};
const FIELD_LABEL: Record<string, string> = {
  title: 'Title', kind: 'Type', relatedType: 'Related to', relatedId: 'Related record', assigneeUserId: 'Assignee',
  dueDate: 'Due date', priority: 'Priority', status: 'Status', notes: 'Notes', nextFollowupDate: 'Next follow-up',
};
const VIEW_LABEL: Record<View, string> = {
  mine: 'Mine', by_me: 'I assigned', shared: 'Not taken yet', all_open: 'Team', overdue: 'Overdue', done: 'Done', // Dec 22 client
};

function fmtDay(d: string | null): string {
  if (!d) return '';
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const ownerWords = (t: Task) => t.assigneeName ?? (t.assigneeUserId ? 'Someone' : `${GROUP_LABEL[t.group ?? 'office']} — not taken yet`);
const isManager = () => ['admin', 'staff', 'coordinator'].includes(String(getUser()?.role ?? '').toLowerCase());

export function TasksPanel() {
  const [view, setView] = useState<View>(() => (isManager() ? 'all_open' : 'mine'));
  const [kind, setKind] = useState<'' | Kind>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Task | 'new' | null>(null);
  const [showGroups, setShowGroups] = useState(false);
  const qc = useQueryClient();
  // Dec 22 client: one-tap Done from the list (who made it + followers get the "Done" email).
  const quickDone = useMutation({
    mutationFn: (id: number) => api(`/api/tasks/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'done' }) }),
    onSettled: () => { qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['tasks-count'] }); },
    onError: (e: any) => window.alert(e?.message || 'Didn’t work'),
  });
  const params = new URLSearchParams();
  params.set('view', view);
  if (kind) params.set('kind', kind);
  params.set('bugReports', 'hide'); // Oct 16 client: they have their own "Bug reports" tab
  const tasks = useQuery({
    queryKey: ['tasks', view, kind],
    queryFn: () => api<{ data: Task[]; meta?: { manager: boolean; canWrite: boolean } }>(`/api/tasks?${params.toString()}`),
    refetchInterval: 60_000,
  });
  // Dec 10 client: a link (#coord/tasks/<id>, a notification, a message's status) opens that task.
  const openById = async (id: number) => {
    try {
      const r = await api<{ data: Task }>(`/api/tasks/${id}`);
      setOpen(r.data);
    } catch (e: any) { window.alert(e?.message || 'Couldn’t open that task.'); }
  };
  useEffect(() => {
    const n = readCoordNav();
    const first = takePendingTask() ?? (n.tab === 'tasks' && /^\d{1,9}$/.test(n.sub ?? '') ? Number(n.sub) : null);
    if (first) void openById(first);
    const h = (e: Event) => { const id = Number((e as CustomEvent).detail?.id); takePendingTask(); if (id > 0) void openById(id); };
    window.addEventListener('zlz:open-task', h);
    return () => window.removeEventListener('zlz:open-task', h);
  }, []);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = tasks.data?.data ?? [];
    if (!needle) return all;
    return all.filter((t) => [t.title, t.notes, t.assigneeName, t.createdByName, t.relatedName, t.source?.text, t.source?.name, KIND_LABEL[t.kind], STATUS_LABEL[t.status]]
      .filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [tasks.data, q]);
  const chip = (on: boolean) => cx('haptic px-3 py-1.5 rounded-full text-[12px] font-bold border',
    on ? 'bg-forest text-paper border-forest' : 'bg-paper text-muted border-line hover:text-ink');
  // Dec 22 client: Mine / Team / Overdue / Done first (Team = every open to-do this login can see).
  const views: View[] = ['mine', 'all_open', 'overdue', 'done', 'by_me', 'shared'];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {views.map((k) => (
          <button key={k} onClick={() => setView(k)} className={chip(view === k)}>{VIEW_LABEL[k]}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value as any)}
                className="rounded-[9px] border border-line bg-paper px-2 py-1.5 text-[12px]">
          <option value="">All types</option>
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <SearchBar value={q} onChange={setQ} placeholder="Search tasks…" />
        {tasks.data?.meta?.canWrite !== false && ( // Dec 23 bug: a look-only login got a button that could only fail
        <button onClick={() => setOpen('new')}
                className="haptic rounded-[10px] bg-forest px-3 py-1.5 text-[12.5px] font-bold text-paper shadow-ctag hover:brightness-110">
          + New task
        </button>)}
        {String(getUser()?.role ?? '') === 'admin' && (
          <button onClick={() => setShowGroups((v) => !v)} className="haptic text-[12px] font-bold text-forest underline">
            Who gets Coordinator / Office tasks
          </button>
        )}
      </div>
      {showGroups && <GroupsEditor onClose={() => setShowGroups(false)} />}

      {tasks.isLoading ? (
        <div className="text-[13px] text-muted">Loading…</div>
      ) : tasks.isError ? (
        <div className="rounded-[14px] border border-line bg-paper px-4 py-3 text-[13px] text-clay">
          Couldn't load tasks. <button onClick={() => tasks.refetch()} className="font-bold underline">Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-[14px] border border-line bg-paper px-4 py-3 text-[13px] text-muted">No tasks here.</div>
      ) : (
        <div className="space-y-2">
          {rows.map((t) => {
            const followDue = t.nextFollowupDate && t.status !== 'done' && t.status !== 'cancelled'
              && t.nextFollowupDate <= new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
            return (
              <div key={t.id} onClick={() => setOpen(t)}
                   className={cx('cursor-pointer hover:shadow-card transition bg-paper rounded-[14px] px-4 py-3 border',
                                 t.overdue ? 'border-clay/60' : 'border-line')}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[13.5px] text-ink">{t.source ? '📩 ' : ''}{t.title}</span>
                  {t.kind !== 'general' && <span className="text-[10.5px] font-extrabold uppercase tracking-wide bg-sky-soft text-sky-deep px-1.5 py-0.5 rounded-full">{KIND_LABEL[t.kind]}</span>}
                  {t.priority !== 'normal' && <span className={cx('text-[10.5px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded-full', PRIORITY_TONE[t.priority])}>{PRIORITY_LABEL[t.priority]}</span>}
                  <span className={cx('ml-auto text-[11px] font-extrabold px-2 py-0.5 rounded-full', STATUS_TONE[t.status])}>{STATUS_LABEL[t.status]}</span>
                  {t.can?.complete && t.assigneeUserId != null && t.status !== 'done' && (
                    <button disabled={quickDone.isPending} onClick={(e) => { e.stopPropagation(); quickDone.mutate(t.id); }}
                            className="haptic rounded-full border border-forest/40 px-2 py-0.5 text-[11px] font-extrabold text-forest hover:bg-sage disabled:opacity-50">✓ Done</button>
                  )}
                </div>
                <div className="mt-1 text-[11.5px] text-muted flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>To: <b className="text-ink">{ownerWords(t)}</b></span>
                  {t.createdByName && <span>By: {t.createdByName}</span>}
                  <span>Made {fmtDay(new Date(t.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }))}</span>
                  {t.dueDate && <span className={t.overdue ? 'text-clay font-bold' : ''}>Due {fmtDay(t.dueDate)}{t.overdue ? ' · overdue' : ''}</span>}
                  {t.nextFollowupDate && <span className={followDue ? 'text-clay font-bold' : ''}>Follow up {fmtDay(t.nextFollowupDate)}</span>}
                  {t.relatedName && <span>Re: {t.relatedName}</span>}
                  {(t.followerIds?.length ?? 0) > 0 && <span>{t.followerIds!.length} following</span>}
                </div>
                {t.notes && <div className="mt-1 text-[11.5px] text-ink line-clamp-1">{t.notes}</div>}
              </div>
            );
          })}
        </div>
      )}
      {open && <TaskModal key={open === 'new' ? 'new' : open.id} task={open === 'new' ? null : open} canWrite={tasks.data?.meta?.canWrite !== false} onClose={() => { setOpen(null); writeCoordNav({ tab: 'tasks' }); qc.invalidateQueries({ queryKey: ['tasks-count'] }); }} />}
    </div>
  );
}

/** Dec 10 client: admins pick who is in Coordinator and Office. */
function GroupsEditor({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const people = useQuery({ queryKey: ['task-assignees'], queryFn: () => api<{ data: { id: number; name: string | null; role: string }[] }>('/api/tasks/assignees') });
  const groups = useQuery({ queryKey: ['task-groups'], queryFn: () => api<{ data: Record<string, number[]> }>('/api/tasks/groups') });
  const [draft, setDraft] = useState<Record<string, number[]> | null>(null);
  const g = draft ?? groups.data?.data ?? { coordinator: [], office: [] };
  const save = useMutation({
    mutationFn: () => api('/api/tasks/groups', { method: 'PUT', body: JSON.stringify(g) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['task-groups'] }); onClose(); },
  });
  const toggle = (k: string, id: number) => setDraft({ ...g, [k]: g[k]?.includes(id) ? g[k].filter((x) => x !== id) : [...(g[k] ?? []), id] });
  const staff = (people.data?.data ?? []).filter((p) => p.name && p.role !== 'dispatcher');
  return (
    <div className="rounded-[14px] border border-line bg-paper p-3 space-y-2">
      {(['coordinator', 'office'] as const).map((k) => (
        <div key={k}>
          <div className="text-[12px] font-extrabold">{GROUP_LABEL[k]}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
            {staff.map((p) => (
              <label key={p.id} className="inline-flex items-center gap-1.5 text-[12.5px]">
                <input type="checkbox" checked={!!g[k]?.includes(Number(p.id))} onChange={() => toggle(k, Number(p.id))} className="h-4 w-4 accent-forest" />
                {p.name}
              </label>
            ))}
          </div>
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[12px] font-bold text-muted">Cancel</button>
        <button onClick={() => save.mutate()} disabled={!draft || save.isPending} className="haptic rounded-[10px] bg-forest px-3 py-1.5 text-[12px] font-bold text-paper disabled:opacity-50">Save</button>
      </div>
    </div>
  );
}

type Hist = { id: number; action: string; changes: any; note: string | null; createdAt: string; userName: string | null; toName: string | null };

function TaskModal({ task: initial, onClose, canWrite = true }: { task: Task | null; onClose: () => void; canWrite?: boolean /* Dec 23: false = look-only login */ }) {
  const qc = useQueryClient();
  const [task, setTask] = useState<Task | null>(initial);
  const assignees = useQuery({ queryKey: ['task-assignees'], queryFn: () => api<{ data: { id: number; name: string | null; role: string }[] }>('/api/tasks/assignees') });
  const volunteers = useQuery({ queryKey: ['admin-volunteers'], queryFn: () => api<{ data: any[] }>('/api/volunteers?limit=500'), enabled: !task || !!task.can?.edit });
  const suppliers = useQuery({ queryKey: ['admin-suppliers'], queryFn: () => api<{ data: any[] }>('/api/suppliers?limit=500&logo=url'), enabled: !task || !!task.can?.edit });
  const history = useQuery({
    queryKey: ['task-history', task?.id], enabled: !!task,
    queryFn: () => api<{ data: Hist[] }>(`/api/tasks/${task!.id}/history`),
  });
  const [title, setTitle] = useState(task?.title ?? '');
  const [kind, setKind] = useState<Kind>(task?.kind ?? 'general');
  const [assignee, setAssignee] = useState<number | ''>(task?.assigneeUserId ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'normal');
  const [status, setStatus] = useState<Status>(task?.status ?? 'open');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [follow, setFollow] = useState(task?.nextFollowupDate ?? '');
  const [relType, setRelType] = useState<'' | 'volunteer' | 'supplier' | 'prospect'>(task?.relatedType ?? '');
  const [relId, setRelId] = useState<number | ''>(task?.relatedId ?? '');
  const [note, setNote] = useState('');
  const [actNote, setActNote] = useState('');
  const [passTo, setPassTo] = useState('');
  // Dec 22 client: "Request update" emails each picked office person (several at once).
  const [askOpen, setAskOpen] = useState(false);
  const [askIds, setAskIds] = useState<number[]>([]);
  const [askNote, setAskNote] = useState('');
  const [askMsg, setAskMsg] = useState<{ t: string; bad?: boolean } | null>(null); // Dec 23 bug: errors showed green like a success
  const ask = useMutation({
    mutationFn: () => api<{ data: { sent: string[] } }>(`/api/tasks/${task!.id}/request-update`, { method: 'POST', body: JSON.stringify({ userIds: askIds, note: askNote.trim() || null }) }),
    onSuccess: (r) => { setAskMsg({ t: `Emailed ${r.data.sent.join(', ')}.` }); setAskIds([]); setAskNote(''); setAskOpen(false); refresh(); },
    onError: (e: any) => setAskMsg({ t: e?.message || 'Could not send. Try again.', bad: true }),
  });
  const [err, setErr] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(!task || !task.source);
  const body = {
    title: title.trim(), kind, ...(task && assignee === (task.assigneeUserId ?? '') ? {} : { assigneeUserId: assignee === '' ? null : assignee }),
    dueDate: dueDate || null, priority, ...(task ? {} : { status }), notes: notes.trim() || null, nextFollowupDate: follow || null,
    relatedType: relType || null, relatedId: relType && relId !== '' ? relId : null,
  };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['task-history'] });
    qc.invalidateQueries({ queryKey: ['task-by-source'] }); qc.invalidateQueries({ queryKey: ['tasks-count'] });
  };
  const save = useMutation({
    mutationFn: () => task
      ? api(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      : api('/api/tasks', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { refresh(); onClose(); },
    onError: (e: any) => setErr(e?.message || 'Save failed'),
  });
  // Dec 10 client: the buttons (claim / start / complete / reopen / pass on).
  const act = useMutation({
    mutationFn: (a: { path: string; body?: any }) => api<{ data: Task }>(`/api/tasks/${task!.id}/${a.path}`, { method: 'POST', body: JSON.stringify(a.body ?? {}) }),
    onSuccess: (r) => { if (r?.data) { setTask(r.data); setStatus(r.data.status); setAssignee(r.data.assigneeUserId ?? ''); } setActNote(''); setPassTo(''); setErr(null); refresh(); },
    onError: (e: any) => { setErr(e?.message || 'Didn’t work'); refresh(); },
  });
  const addNote = useMutation({
    mutationFn: () => api(`/api/tasks/${task!.id}/notes`, { method: 'POST', body: JSON.stringify({ note: note.trim() }) }),
    onSuccess: () => { setNote(''); refresh(); },
    onError: (e: any) => setErr(e?.message || 'Could not add note'),
  });
  const inp = 'mt-1 w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[13px] font-normal';
  const lbl = 'block text-[12px] font-bold';
  const btn = 'haptic rounded-[10px] px-3 py-2 text-[13px] font-bold disabled:opacity-50';
  const relOptions: { id: number; name: string }[] = relType === 'volunteer'
    ? (volunteers.data?.data ?? []).map((v: any) => ({ id: Number(v.id), name: `${v.firstName} ${v.lastName}` }))
    : relType === 'supplier'
    ? (suppliers.data?.data ?? []).map((s: any) => ({ id: Number(s.id), name: s.name }))
    : [];
  const toWords = (h: Hist) => h.toName ?? (h.changes?.group ? GROUP_LABEL[h.changes.group] : null);
  const describe = (h: Hist) => {
    if (h.action === 'note') return h.note ?? '';
    if (h.action === 'created') {
      const to = toWords(h);
      return `Made the task${h.changes?.source ? ' from a message' : ''}${to ? ` and gave it to ${to}` : ''}`;
    }
    if (h.action === 'assigned') return `Passed it to ${toWords(h) ?? 'someone'}${h.note ? `: ${h.note}` : ''}`;
    if (h.action === 'claimed') return 'Took responsibility';
    if (h.action === 'started') return 'Started working on it';
    if (h.action === 'completed') return `Marked it done${h.note ? `: ${h.note}` : ''}`;
    if (h.action === 'reopened') return `Reopened it${h.note ? `: ${h.note}` : ''}`;
    if (h.action === 'overdue_reminded') return 'Overdue reminder sent';
    if (h.action === 'email_reminded') return 'Reminder email sent'; // Dec 22 client
    if (h.action === 'followers') {
      const nm = (ids: unknown) => (Array.isArray(ids) ? ids : []).map((i) => (assignees.data?.data ?? []).find((a) => Number(a.id) === Number(i))?.name ?? 'someone').join(', ');
      const add = h.changes?.added?.length ? `Added ${nm(h.changes.added)} as follower${h.changes.added.length > 1 ? 's' : ''}` : '';
      const rem = h.changes?.removed?.length ? `Removed ${nm(h.changes.removed)} from followers` : '';
      return [add, rem].filter(Boolean).join('; ') || 'Changed followers';
    }
    const c = h.changes && typeof h.changes === 'object' ? Object.keys(h.changes) : [];
    if (c.length === 1 && c[0] === 'status' && Array.isArray(h.changes.status)) return `Changed status to ${STATUS_LABEL[h.changes.status[1] as Status] ?? h.changes.status[1]}`;
    return c.length ? `Changed ${c.map((k) => FIELD_LABEL[k] ?? k).join(', ')}` : 'Updated';
  };
  const can = task?.can;
  const staffOpts = (assignees.data?.data ?? []).filter((a) => a.name && a.role !== 'dispatcher'); // Dec 22 client: office only, no volunteers

  return (
    <div className="fixed inset-0 z-[2100] bg-ink/50 flex items-start justify-center pt-10 px-3 overflow-y-auto" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="relative z-[2101] bg-paper rounded-[18px] shadow-lift border border-line w-full max-w-lg p-4 sm:p-5 space-y-3 mb-10">
        <div className="flex items-center justify-between gap-2">
          <div className="font-display font-semibold text-[16px]">{task ? task.title : 'New task'}</div>
          <button onClick={onClose} className="haptic grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-cream text-muted">✕</button>
        </div>

        {task && (
          <div className="rounded-[12px] border border-line bg-cream/40 p-3 space-y-1.5 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cx('text-[11px] font-extrabold px-2 py-0.5 rounded-full', STATUS_TONE[task.status])}>{STATUS_LABEL[task.status]}</span>
              <span className="font-bold">{taskStatusWords({ status: task.status, assigneeName: task.assigneeName, group: task.group })}</span>
              {task.overdue && <span className="text-clay font-bold">Overdue (was due {fmtDay(task.dueDate)})</span>}
            </div>
            <div className="text-muted">
              {task.createdByName ? `Made by ${task.createdByName} · ` : ''}{fmtWhen(task.createdAt)}
              {task.dueDate && !task.overdue ? ` · Due ${fmtDay(task.dueDate)}` : ''}
              {task.status === 'done' && task.completedAt ? ` · Completed ${fmtWhen(task.completedAt)}` : ''}
            </div>
            {task.notes && <div className="whitespace-pre-wrap"><b>Instructions:</b> {task.notes}</div>}
            {task.source && (
              <div className="rounded-[10px] bg-paper border border-line p-2.5 mt-1">
                <div className="text-[11px] text-muted mb-1">
                  {task.source.direction === 'in' ? 'From' : 'To'} <b className="text-ink">{task.source.name ?? (task.source.type === 'app_chat' ? 'unknown' : (task.source.phone10 ? `(${task.source.phone10.slice(0, 3)}) ${task.source.phone10.slice(3, 6)}-${task.source.phone10.slice(6)}` : 'unknown number'))}</b>
                  {' · '}{CHANNEL_WORD[task.source.channel] ?? 'Text'} · {fmtWhen(task.source.at)}
                </div>
                <div className="text-[13px] whitespace-pre-wrap break-words">{task.source.text}</div>
                <button onClick={() => { onClose(); const src = task.source!; if (src.type === 'app_chat' && src.peerUserId) openChat(src.chatKind === 'stores' ? 'stores' : 'volunteers', src.peerUserId); else openConversation(src.phone10); }}
                        className="haptic mt-1.5 text-[12px] font-bold text-forest underline">Open the conversation</button>
              </div>
            )}
            {/* actions */}
            <div className="flex flex-wrap gap-2 pt-1.5">
              {can?.claim && <button disabled={act.isPending} onClick={() => act.mutate({ path: 'claim' })} className={cx(btn, 'bg-forest text-paper')}>Take responsibility</button>}
              {can?.work && task.status === 'open' && task.assigneeUserId != null && (
                <button disabled={act.isPending} onClick={() => act.mutate({ path: 'status', body: { status: 'in_progress' } })} className={cx(btn, 'border border-line text-ink')}>Working on it</button>
              )}
              {can?.complete && task.assigneeUserId != null && (
                <button disabled={act.isPending} onClick={() => act.mutate({ path: 'status', body: { status: 'done', note: actNote.trim() || null } })} className={cx(btn, 'bg-forest text-paper')}>✓ Done</button>
              )}
              {can?.reopen && (
                <button disabled={act.isPending} onClick={() => act.mutate({ path: 'status', body: { status: 'open', note: actNote.trim() || null } })} className={cx(btn, 'border border-line text-ink')}>Reopen</button>
              )}
            </div>
            {((can?.complete && task.assigneeUserId != null) || can?.reopen) && (
              <input value={actNote} onChange={(e) => setActNote(e.target.value)} maxLength={2000}
                     placeholder={can?.reopen ? 'Why reopen? (optional)' : 'Note for the team when it’s done (optional)'}
                     className="w-full rounded-[10px] border border-line bg-paper px-3 py-1.5 text-[13px]" />
            )}
            {can?.assign && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <select value={passTo} onChange={(e) => setPassTo(e.target.value)} className="flex-1 min-w-[180px] rounded-[10px] border border-line bg-paper px-2 py-1.5 text-[13px]">
                  <option value="">Pass to someone else…</option>
                  <option value="group:coordinator">Coordinator</option>
                  <option value="group:office">Office</option>
                  <option value="me">Myself</option>
                  {staffOpts.map((a) => <option key={a.id} value={`user:${a.id}`}>{a.name}</option>)}
                </select>
                <button disabled={!passTo || act.isPending} onClick={() => {
                  const [k, v] = passTo.split(':');
                  const assignTo = k === 'me' ? { kind: 'me' } : k === 'group' ? { kind: 'group', group: v } : { kind: 'user', userId: Number(v) };
                  act.mutate({ path: 'assign', body: { assignTo } });
                }} className={cx(btn, 'border border-line text-forest py-1.5')}>Pass on</button>
              </div>
            )}
            {isManager() && (
              <div className="pt-1">
                {!askOpen ? (
                  <button onClick={() => { setAskOpen(true); setAskMsg(null); setAskIds(task.assigneeUserId && staffOpts.some((s) => Number(s.id) === Number(task.assigneeUserId)) ? [Number(task.assigneeUserId)] : []); }} className={cx(btn, 'border border-line text-forest py-1.5')}>✉️ Request update</button>
                ) : (
                  <div className="rounded-[10px] border border-line bg-paper p-2.5 space-y-2">
                    <div className="text-[13px] font-bold text-ink">Ask for an update (they get an email). Pick one or more:</div>
                    <div className="flex flex-wrap gap-1.5">
                      {staffOpts.map((s) => {
                        const on = askIds.includes(Number(s.id));
                        return (
                          <button key={s.id} type="button" onClick={() => setAskIds(on ? askIds.filter((x) => x !== Number(s.id)) : [...askIds, Number(s.id)])}
                                  className={cx('rounded-full border px-2.5 py-1 text-[12.5px]', on ? 'border-forest bg-forest text-paper' : 'border-line text-ink')}>
                            {on ? '✓ ' : ''}{s.name}
                          </button>
                        );
                      })}
                    </div>
                    <input value={askNote} onChange={(e) => setAskNote(e.target.value)} maxLength={2000} placeholder="Note (optional)"
                           className="w-full rounded-[10px] border border-line bg-paper px-3 py-1.5 text-[13px]" />
                    <div className="flex gap-2">
                      <button disabled={!askIds.length || ask.isPending} onClick={() => ask.mutate()} className={cx(btn, 'bg-forest text-paper py-1.5')}>
                        {ask.isPending ? 'Sending…' : `Email ${askIds.length || ''} ${askIds.length === 1 ? 'person' : 'people'}`.replace('  ', ' ')}
                      </button>
                      <button onClick={() => setAskOpen(false)} className={cx(btn, 'border border-line text-ink py-1.5')}>Cancel</button>
                    </div>
                  </div>
                )}
                {askMsg && <div className={cx('pt-1 text-[12px] font-bold', askMsg.bad ? 'text-clay' : 'text-forest')}>{askMsg.t}</div>}
              </div>
            )}
            {/* Dec 22 client: followers (emailed when it's done and on new comments) */}
            <Followers task={task} canWrite={canWrite} staff={staffOpts} all={assignees.data?.data ?? []} onChange={(t) => { setTask(t); refresh(); }} />
            {err && <div className="text-[12px] font-bold text-clay">{err}</div>}
          </div>
        )}

        {/* Oct 16 client: report/comment → From + 💬 Text them + 📋 Copy for Claude; other tasks → 📋 Copy for Claude */}
        {task && !task.source && can?.edit && <ReporterBox taskId={task.id} rev={history.dataUpdatedAt} onSent={refresh} copyAlways />}

        {task && task.source && can?.edit && !showEdit && (
          <button onClick={() => setShowEdit(true)} className="haptic text-[12px] font-bold text-muted underline">Edit title, due date, instructions…</button>
        )}
        {(!task || (can?.edit && showEdit)) && (
          <>
            <label className={lbl}>Title<input value={title} onChange={(e) => setTitle(e.target.value)} className={inp} /></label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className={lbl}>Type
                <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={inp}>
                  {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select></label>
              {/* Dec 22 client: on an existing to-do, Pass on / Done do this (with the email + history), so these two boxes show only on "+ New task". */}
              {!task && <label className={lbl}>Assignee
                <select value={assignee} onChange={(e) => setAssignee(e.target.value ? Number(e.target.value) : '')} className={inp}>
                  <option value="">Nobody yet (shared)</option>
                  {staffOpts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select></label>}
              <label className={lbl}>Priority
                <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className={inp}>
                  {(Object.keys(PRIORITY_LABEL) as Priority[]).map((k) => <option key={k} value={k}>{PRIORITY_LABEL[k]}</option>)}
                </select></label>
              {!task && <label className={lbl}>Status
                <select value={status} onChange={(e) => setStatus(e.target.value as Status)} className={inp}>
                  {(Object.keys(STATUS_LABEL) as Status[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
                </select></label>}
              <label className={lbl}>Due date<DateInput value={dueDate} onChange={setDueDate} className={inp} /></label>
              <label className={lbl}>Next follow-up<DateInput value={follow} onChange={setFollow} className={inp} /></label>
              <label className={lbl}>Related to
                <select value={relType} onChange={(e) => { setRelType(e.target.value as any); setRelId(''); }} className={inp}>
                  <option value="">Nothing</option>
                  <option value="volunteer">Volunteer</option>
                  <option value="supplier">Store</option>
                  {relType === 'prospect' && <option value="prospect">Prospect</option>}
                </select></label>
              {relType && relType !== 'prospect' && (
                <label className={lbl}>{relType === 'volunteer' ? 'Volunteer' : 'Store'}
                  <select value={relId} onChange={(e) => setRelId(e.target.value ? Number(e.target.value) : '')} className={inp}>
                    <option value="">Choose…</option>
                    {relOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select></label>
              )}
              {relType === 'prospect' && <div className="text-[12px] text-muted pt-6">{task?.relatedName ?? 'Prospect'}</div>}
            </div>
            <label className={lbl}>{task?.source ? 'Instructions' : 'Notes'}<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={inp} /></label>
            {!task && err && <div className="text-[12px] text-clay">{err}</div>}
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="haptic rounded-[10px] border border-line px-4 py-2 text-[13px] font-bold text-muted hover:bg-cream">Cancel</button>
              <button disabled={!title.trim() || save.isPending} onClick={() => { setErr(null); save.mutate(); }}
                      className="haptic rounded-[10px] bg-forest px-4 py-2 text-[13px] font-bold text-paper disabled:opacity-50">
                {save.isPending ? 'Saving…' : task ? 'Save changes' : 'Create task'}
              </button>
            </div>
          </>
        )}

        {task && (
          <div className="border-t border-line pt-3 space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted">Comments & history</div>
            {canWrite && <div className="flex gap-2">{/* Dec 23 bug: a look-only login's comment could only fail */}
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a comment (the team gets an email)…"
                     className="flex-1 min-w-0 rounded-[10px] border border-line bg-paper px-3 py-1.5 text-[13px]" />
              <button disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}
                      className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[12px] font-bold text-forest disabled:opacity-50">Add</button>
            </div>}
            <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
              {(history.data?.data ?? []).map((h) => (
                <div key={h.id} className="text-[12px]">
                  <span className="text-muted">{fmtWhen(h.createdAt)}</span>
                  {' · '}<span className="font-bold">{h.userName ?? (h.action === 'overdue_reminded' || h.action === 'email_reminded' ? 'The app' : 'Someone')}</span>{' · '}{describe(h)}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Dec 22 client: followers get the Done and comment emails. Who made it follows automatically. */
function Followers({ task, staff, all, onChange, canWrite = true }: { task: Task; canWrite?: boolean; staff: { id: number; name: string | null }[]; all: { id: number; name: string | null }[]; onChange: (t: Task) => void }) {
  const me = Number(getUser()?.id ?? 0);
  const ids = (task.followerIds ?? []).map(Number);
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (next: number[]) => api<{ data: Task }>(`/api/tasks/${task.id}/followers`, { method: 'POST', body: JSON.stringify({ userIds: next }) }),
    onSuccess: (r) => { setErr(null); if (r?.data) onChange(r.data); },
    onError: (e: any) => setErr(e?.message || 'Didn’t work'),
  });
  const nameOf = (id: number) => all.find((s) => Number(s.id) === id)?.name ?? 'Someone';
  const creator = Number(task.createdByUserId ?? 0);
  const canEdit = !!task.can?.edit;
  const following = ids.includes(me) || creator === me;
  const options = staff.filter((s) => s.name && !ids.includes(Number(s.id)) && Number(s.id) !== creator);
  return (
    <div className="pt-1 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        <span className="text-muted">Following:</span>
        {task.createdByName && <span className="rounded-full bg-paper border border-line px-2 py-0.5">{task.createdByName} <span className="text-muted">(made it)</span></span>}
        {ids.map((id) => (
          <span key={id} className="rounded-full bg-paper border border-line px-2 py-0.5 inline-flex items-center gap-1">
            {nameOf(id)}
            {canWrite && (canEdit || id === me) && <button disabled={save.isPending} onClick={() => save.mutate(ids.filter((x) => x !== id))} className="haptic text-muted hover:text-clay" title="Remove">✕</button>}
          </span>
        ))}
        {canWrite && !following && me > 0 && <button disabled={save.isPending} onClick={() => save.mutate([...ids, me])} className="haptic font-bold text-forest underline">Follow</button>}
      </div>
      {canEdit && options.length > 0 && (
        <select value="" disabled={save.isPending} onChange={(e) => { const v = Number(e.target.value); if (v) save.mutate([...ids, v]); }}
                className="w-full rounded-[10px] border border-line bg-paper px-2 py-1.5 text-[12.5px]">
          <option value="">+ Add a follower (they get an email when it’s done)…</option>
          {options.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {err && <div className="text-[12px] font-bold text-clay">{err}</div>}
    </div>
  );
}

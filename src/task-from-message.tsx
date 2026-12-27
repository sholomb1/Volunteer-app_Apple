/**
 * Dec 10 client: "Move to To-Do" — turn one message into a task (routes/tasks.ts POST /tasks/from-message).
 * Reusable: <MessageTaskButton sourceType="driver_text" sourceId={mkey} …/> next to a message.
 * Driver messages → Texts & WhatsApp uses it now; App chat / Store chat can pass their own sourceType
 * once the server knows how to look their messages up (task-flow.ts resolveSource).
 * Nothing is sent to the driver / store and the message stays where it is.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { cx, DateInput } from './design';
import { writeCoordNav } from './nav-state';

export type TaskSourceType = 'driver_text' | 'app_chat'; // Dec 11 client: + App chat / Store chat
export type TaskLink = { id: number; status: string; assigneeName: string | null; group: 'coordinator' | 'office' | null };
export const GROUP_LABEL: Record<string, string> = { coordinator: 'Coordinator', office: 'Office' };

// The Tasks page and the messages list load later (lazy) and the menu rewrites the address, so the
// task / conversation to open waits here. A notification link (#coord/tasks/<id>) is read at start.
let pendingTask: number | null = (() => {
  try { const m = /^#\/?coord\/tasks\/(\d{1,9})/.exec(window.location.hash); return m ? Number(m[1]) : null; } catch { return null; }
})();
let pendingThread: string | null = null;
let pendingChat: { kind: 'volunteers' | 'stores'; userId: number } | null = null;
/** Dec 11 client: the chat to open (App chat / Store chat), taken once by that list. */
export function takePendingChat(kind: 'volunteers' | 'stores'): number | null {
  if (!pendingChat || pendingChat.kind !== kind) return null;
  const u = pendingChat.userId; pendingChat = null; return u;
}
/** Open an App chat (driver) or Store chat conversation. */
export function openChat(kind: 'volunteers' | 'stores', userId: number) {
  pendingChat = { kind, userId };
  if (kind === 'stores') writeCoordNav({ tab: 'chat-stores' }); else writeCoordNav({ tab: 'driver-messages', sub: 'chat' });
  window.dispatchEvent(new CustomEvent('zlz:open-chat', { detail: { kind, userId } }));
}
export function takePendingTask(): number | null { const p = pendingTask; pendingTask = null; return p; }
export function takePendingThread(): string | null { const p = pendingThread; pendingThread = null; return p; }

/** Open a task (Tasks page + its card). */
export function openTask(id: number) {
  pendingTask = id;
  writeCoordNav({ tab: 'tasks', sub: String(id) });
  window.dispatchEvent(new CustomEvent('zlz:open-task', { detail: { id } }));
}

/** Open the conversation a task came from (Driver messages → Texts & WhatsApp). */
export function openConversation(phone10: string | null) {
  pendingThread = phone10;
  if (phone10) writeCoordNav({ tab: 'driver-messages', sub: 'texts', thread: phone10 });
  window.dispatchEvent(new CustomEvent('zlz:open-dm-thread', { detail: { phone: phone10 } }));
}

/** "Assigned to Yakov Taub" / "Office (not taken yet)" / "In progress" / "Completed" */
export function taskStatusWords(t: Pick<TaskLink, 'status' | 'assigneeName' | 'group'>): string {
  if (t.status === 'done') return 'Done'; // Dec 22 client: New → Working on it → Done
  if (t.status === 'cancelled') return 'Cancelled';
  if (t.status === 'in_progress') return `Working on it${t.assigneeName ? ` (${t.assigneeName})` : ''}`;
  if (t.status === 'waiting') return 'Waiting';
  if (t.assigneeName) return `Assigned to ${t.assigneeName}`;
  return `${GROUP_LABEL[t.group ?? 'office'] ?? 'Office'} (not taken yet)`;
}

const NO_LINKS: Record<string, TaskLink> = {};

/** The tasks already made from these messages (keys like "driver_text:s123"). */
export function useTaskLinks(keys: string[]) {
  const k = keys.slice().sort().join(',');
  const q = useQuery({
    queryKey: ['task-by-source', k],
    queryFn: () => api<{ data: Record<string, TaskLink> }>(`/api/tasks/by-source?keys=${encodeURIComponent(k)}`),
    enabled: keys.length > 0,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  return q.data?.data ?? NO_LINKS;
}

/** The small button under a message: "📋 To-Do", or the task's status once there is one. */
export function MessageTaskButton({ sourceType, sourceId, text, link, dark }: {
  sourceType: TaskSourceType; sourceId: string; text: string; link?: TaskLink; dark?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState(false); // Dec 17 client: the To-Do button is hidden until tapped
  if (link) {
    const done = link.status === 'done';
    return (
      <button type="button" onClick={() => openTask(link.id)} title="Open the task"
              className={cx('haptic mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
                dark ? 'bg-paper/20 text-paper' : done ? 'bg-sage text-forest' : 'bg-clay-soft text-clay')}>
        {done ? '✅' : '📋'} {taskStatusWords(link)}
      </button>
    );
  }
  // Dec 17 client: don't put a "📋 To-Do" button on every message — it looked messy. Show a faint 📋 only;
  // tapping it reveals the real "📋 To-Do" button, which opens the move-to-to-do form.
  return (
    <>
      {revealed ? (
        <button type="button" onClick={() => setOpen(true)} aria-label="Move to To-Do" title="Move to To-Do"
                className={cx('haptic mt-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold',
                  dark ? 'border-paper/40 text-paper/90' : 'border-line text-muted hover:text-ink bg-paper')}>
          📋 To-Do
        </button>
      ) : (
        <button type="button" onClick={() => setRevealed(true)} aria-label="Move to To-Do" title="Make a To-Do"
                className={cx('haptic mt-1.5 inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] leading-none opacity-40 hover:opacity-100',
                  dark ? 'text-paper/80' : 'text-muted')}>
          📋
        </button>
      )}
      {open && <MoveToTodoModal sourceType={sourceType} sourceId={sourceId} text={text} onClose={() => { setOpen(false); setRevealed(false); }} />}
    </>
  );
}

type Assignee = { id: number; name: string | null; role: string };

export function MoveToTodoModal({ sourceType, sourceId, text, onClose }: {
  sourceType: TaskSourceType; sourceId: string; text: string; onClose: () => void;
}) {
  const qc = useQueryClient();
  const firstLine = text.replace(/\s+/g, ' ').trim();
  const [title, setTitle] = useState(firstLine.length > 120 ? firstLine.slice(0, 117) + '…' : firstLine);
  const [assign, setAssign] = useState<string>('group:coordinator');
  const [instructions, setInstructions] = useState('');
  const [due, setDue] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const people = useQuery({ queryKey: ['task-assignees'], queryFn: () => api<{ data: Assignee[] }>('/api/tasks/assignees') });
  const groups = useQuery({ queryKey: ['task-groups'], queryFn: () => api<{ data: Record<string, number[]> }>('/api/tasks/groups') });
  const nameOf = (id: number) => (people.data?.data ?? []).find((p) => Number(p.id) === id)?.name ?? null;
  const groupNames = (g: string) => (groups.data?.data?.[g] ?? []).map(nameOf).filter(Boolean).join(', ');
  const create = useMutation({
    mutationFn: () => {
      const [kind, val] = assign.split(':');
      const assignTo = kind === 'me' ? { kind: 'me' } : kind === 'group' ? { kind: 'group', group: val } : { kind: 'user', userId: Number(val) };
      return api<{ data: any }>('/api/tasks/from-message', { method: 'POST', body: JSON.stringify({
        sourceType, sourceId, title: title.trim(), assignTo, instructions: instructions.trim() || null, dueDate: due || null,
      }) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['task-by-source'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['tasks-count'] });
      onClose();
    },
    onError: (e: any) => {
      // Already has a task (double click / someone else just did it): show it.
      qc.invalidateQueries({ queryKey: ['task-by-source'] });
      setErr(e?.message || 'Couldn’t create the task.');
    },
  });
  const inp = 'mt-1 w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[13px] font-normal';
  const lbl = 'block text-[12px] font-bold';
  return (
    <div className="fixed inset-0 z-[2100] bg-ink/50 flex items-start justify-center pt-10 px-3 overflow-y-auto" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="relative bg-paper text-ink rounded-[18px] shadow-lift border border-line w-full max-w-md p-4 space-y-3 mb-10 text-left">
        <div className="flex items-center justify-between">
          <div className="font-display font-semibold text-[16px]">Move to To-Do</div>
          <button type="button" onClick={onClose} className="haptic grid h-8 w-8 place-items-center rounded-full hover:bg-cream text-muted">✕</button>
        </div>
        <div className="rounded-[10px] bg-cream/60 px-3 py-2 text-[12px] whitespace-pre-wrap break-words max-h-[120px] overflow-y-auto">{text}</div>
        <div className="text-[11px] text-muted -mt-1">The message, who sent it, the time and a link back are saved with the task. Nothing is sent to the driver.</div>
        <label className={lbl}>Task<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className={inp} /></label>
        <label className={lbl}>Assign to
          <select value={assign} onChange={(e) => setAssign(e.target.value)} className={inp}>
            <option value="group:coordinator">Coordinator{groupNames('coordinator') ? ` (${groupNames('coordinator')})` : ''}</option>
            <option value="group:office">Office{groupNames('office') ? ` (${groupNames('office')})` : ''}</option>
            <option value="me">Myself</option>
            <optgroup label="A person">
              {(people.data?.data ?? []).filter((p) => p.name).map((p) => <option key={p.id} value={`user:${p.id}`}>{p.name}</option>)}
            </optgroup>
          </select>
        </label>
        <label className={lbl}>More instructions (optional)<textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} className={inp} /></label>
        <label className={lbl}>Due date (optional)<DateInput value={due} onChange={setDue} className={inp} /></label>
        {err && <div className="text-[12px] font-bold text-clay">{err}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="haptic rounded-[10px] border border-line px-4 py-2 text-[13px] font-bold text-muted hover:bg-cream">Cancel</button>
          <button type="button" disabled={!title.trim() || create.isPending || create.isSuccess} onClick={() => { setErr(null); create.mutate(); }}
                  className="haptic rounded-[10px] bg-forest px-4 py-2 text-[13px] font-bold text-paper disabled:opacity-50">
            {create.isPending ? 'Creating…' : 'Create & Assign'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Number on the Tasks menu: my open tasks + my group's tasks nobody took yet. */
export function TasksBadge() {
  const q = useQuery({ queryKey: ['tasks-count'], // Dec 24 speed: one office request; the office timer refreshes it (60 s, not while hidden)
    queryFn: () => summaryPart<{ data: { open: number } }>('tasks-count') });
  const n = q.data?.data?.open ?? 0;
  if (!n) return null;
  return <span className="ml-auto inline-grid place-items-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-paper text-[11px] font-extrabold" title="Open tasks for you">{n > 99 ? '99+' : n}</span>;
}

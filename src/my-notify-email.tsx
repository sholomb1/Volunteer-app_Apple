/**
 * Dec 22 client: "Send my emails to" — where this login's to-do and office emails go.
 * Some logins sign in with a short name (not an email), so their emails had nowhere to go.
 * The sign-in never changes. API: GET/PUT /api/me/notify-email (apps/api/src/notify-email.ts).
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

const KEY = ['me-notify-email'];
const looksLikeEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim());

export function MyNotifyEmailBox() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<{ data: { email: string | null } }>('/api/me/notify-email').then((r) => r.data), retry: false, staleTime: 60_000 });
  const saved = q.data?.email ?? '';
  const [v, setV] = useState('');
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  useEffect(() => { setV(saved); }, [saved]);
  const save = useMutation({
    mutationFn: (email: string) => api<{ data: { email: string | null } }>('/api/me/notify-email', { method: 'PUT', body: JSON.stringify({ email }) }),
    onSuccess: (r) => { qc.setQueryData(KEY, r.data); setMsg({ t: r.data.email ? 'Saved.' : 'Removed.' }); },
    onError: (e: any) => setMsg({ t: e?.body?.error || e?.message || "Couldn't save.", bad: true }),
  });
  if (q.isError || !q.data) return null; // not an office / dispatcher login (or still loading)
  const changed = v.trim() !== saved;
  const bad = v.trim() !== '' && !looksLikeEmail(v);
  return (
    <div data-my-notify-email className="max-w-[520px] rounded-[12px] border border-line bg-paper px-3 py-2">
      <label className="block text-[13px] font-bold text-ink" htmlFor="my-notify-email">📧 Send my emails to</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input id="my-notify-email" type="email" inputMode="email" autoComplete="email" value={v}
               onChange={(e) => { setV(e.target.value); setMsg(null); }} placeholder="name@example.com"
               className="min-w-0 flex-1 rounded-[10px] border border-line bg-white px-3 py-1.5 text-[14px]" />
        <button type="button" disabled={!changed || bad || save.isPending} onClick={() => save.mutate(v.trim())}
                className="haptic rounded-[10px] bg-forest px-4 py-1.5 text-[13px] font-bold text-white disabled:opacity-50">
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="pt-1 text-[11.5px] text-muted">To-do and office emails go here. Your sign-in doesn't change.</div>
      {bad && <div className="text-[12px] font-bold text-clay">That doesn't look like an email address.</div>}
      {msg && <div className={msg.bad ? 'text-[12px] font-bold text-clay' : 'text-[12px] font-bold text-forest'}>{msg.t}</div>}
    </div>
  );
}

/**
 * Dec 21 client (Moshe): Pantry Stock - Admin -> Pantry Stock.
 * Check which center items are needed and roughly how many, plus a note.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { cx, Button } from './design';
import { fmtDay } from './time-format';

type PantryItem = { key: string; needed: boolean; qty: string };
type PantryLabel = { key: string; label: string };
type PantryState = { items: PantryItem[]; note: string; updatedAt: string | null; updatedBy: string | null; labels: PantryLabel[] };

const pantryApi = {
  get: () => api<{ data: PantryState }>('/api/pantry-stock'),
  save: (body: { items: PantryItem[]; note: string }) => api<{ data: unknown }>('/api/pantry-stock', { method: 'POST', body: JSON.stringify(body) }),
};

export function PantryStockPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pantry-stock'], queryFn: pantryApi.get });
  const [items, setItems] = useState<PantryItem[]>([]);
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const d = q.data?.data;
    if (d && !dirty) { setItems(d.items ?? []); setNote(d.note ?? ''); }
  }, [q.data, dirty]);

  const labelOf = (key: string) => q.data?.data?.labels?.find((l) => l.key === key)?.label ?? key;
  const setItem = (key: string, patch: Partial<PantryItem>) => {
    setDirty(true);
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const save = useMutation({
    mutationFn: () => pantryApi.save({ items, note }),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: ['pantry-stock'] }); },
  });

  const d = q.data?.data;
  return (
    <div className="space-y-4 max-w-[560px]">
      <div className="text-[13px] text-muted">Check off what the center needs and about how many. Add a note if you want. The office sees this.</div>
      {q.isLoading ? (
        <div className="text-[13.5px] text-muted text-center py-8">Loading...</div>
      ) : (
        <>
          <div className="rounded-[14px] border border-line bg-paper divide-y divide-line">
            {items.map((it) => (
              <div key={it.key} className={cx('flex items-center gap-3 px-4 py-3', it.needed && 'bg-cream/50')}>
                <label className="flex items-center gap-3 flex-1 cursor-pointer">
                  <input type="checkbox" checked={it.needed} onChange={(e) => setItem(it.key, { needed: e.target.checked })} className="h-5 w-5 accent-forest" />
                  <span className="text-[15px] font-semibold text-ink">{labelOf(it.key)}</span>
                </label>
                <input value={it.qty} onChange={(e) => setItem(it.key, { qty: e.target.value })} placeholder="How many?" maxLength={40} disabled={!it.needed}
                       className="w-[120px] rounded-[9px] border border-line bg-paper px-2.5 py-1.5 text-[13.5px] text-ink focus:outline-none focus:border-forest disabled:opacity-40" />
              </div>
            ))}
          </div>
          <label className="block">
            <span className="text-[12.5px] font-bold text-ink">Note</span>
            <textarea value={note} onChange={(e) => { setDirty(true); setNote(e.target.value); }} rows={3} placeholder="Anything else the office should know"
                      className="w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px] text-ink focus:outline-none focus:border-forest" />
          </label>
          <div className="flex items-center gap-3">
            <Button variant="forest" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>{dirty ? 'Save' : 'Saved'}</Button>
            {save.isError && <span className="text-[12px] text-red-700">Couldn't save. Try again.</span>}
            {d?.updatedAt && <span className="text-[12px] text-muted">Last updated {fmtDay(d.updatedAt)}{d.updatedBy ? ` by ${d.updatedBy}` : ''}</span>}
          </div>
        </>
      )}
    </div>
  );
}

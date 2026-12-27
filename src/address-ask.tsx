/**
 * Nov 23 client: "📬 Ask for address" (office Drivers list). Texts the ticked drivers whose mailing
 * address is missing or not complete (never the ones with a full address):
 *   "Hi Moshe, this is Zeh L'Zeh. We're updating our mailing list. We have your address as: 12 Edison Ct,
 *    but some details are missing. Please reply with your full mailing address: house number, street,
 *    town and ZIP code."
 * Their reply is looked up (Google) and texted back "Is this correct? … Reply YES"; YES saves it.
 * The window also shows who was asked: waiting for a reply / checking (got "Is this correct?") / saved.
 * API: /api/address-ask/preview, /send, /status (vp-api routes/address-ask.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { useNightSend } from './late-night';

type Preview = { count: number; sample: { name: string; text: string } | null; words: { sendTo: string; skipped: string; from?: string } };
type SendResult = { data: { sending?: number; scheduled?: number } };
type Status = { list: Array<{ name: string; state: 'waiting' | 'checking' | 'saved'; address: string | null }>; counts: Record<'asked' | 'saved' | 'checking' | 'waiting', number> };

const ask = {
  preview: (ids: number[], again: boolean) => api<{ data: Preview }>('/api/address-ask/preview', { method: 'POST', body: JSON.stringify({ ids, again }) }),
  send: (ids: number[], again: boolean, extra: { confirmNight?: boolean; sendAt?: string } = {}) =>
    api<SendResult>('/api/address-ask/send', { method: 'POST', body: JSON.stringify({ ids, again, ...extra }) }),
  status: () => api<{ data: Status }>('/api/address-ask/status'),
};
const plural = (n: number) => `${n} driver${n === 1 ? '' : 's'}`;

export { isFullAddress } from './mailing-address';

type PickMissing = { missing: number; onPickMissing: () => void };
export function AskAddressButton({ selectedIds, missing, onPickMissing }: { selectedIds: number[] } & PickMissing) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-address-ask onClick={() => setOpen(true)}
              className="haptic text-[12px] font-bold border border-forest/50 bg-paper text-forest px-3 py-1.5 rounded-[8px] hover:bg-sage/40">
        📬 Ask for address{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
      </button>
      {open && <AskAddressModal selectedIds={selectedIds} missing={missing} onPickMissing={onPickMissing} onClose={() => setOpen(false)} />}
    </>
  );
}

function AskAddressModal({ selectedIds, missing, onPickMissing, onClose }: { selectedIds: number[]; onClose: () => void } & PickMissing) {
  const [again, setAgain] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const scheduledN = useRef(0);
  const has = selectedIds.length > 0;

  useEffect(() => { ask.status().then((r) => setStatus(r.data)).catch(() => {}); }, []);
  useEffect(() => {
    if (!has) return;
    let live = true;
    setLoading(true); setErr(null);
    ask.preview(selectedIds, again)
      .then((r) => { if (live) setPreview(r.data); })
      .catch((e: any) => { if (live) { setPreview(null); setErr(e?.message || "Couldn't load the preview."); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.join(','), again]);

  const n = preview?.count ?? 0;
  const night = useNightSend<SendResult>({
    send: (confirmNight) => ask.send(selectedIds, again, confirmNight ? { confirmNight: true } : {}),
    schedule: async (iso) => { const r = await ask.send(selectedIds, again, { sendAt: iso }); scheduledN.current = Number(r.data.scheduled ?? 0); },
    onSent: (r) => setDone(`Texting ${plural(Number(r.data.sending ?? n))}. When they reply, the app checks the address and asks them to confirm. Open this window again to see who answered.`),
    onScheduled: (label) => setDone(`⏰ Scheduled for ${label}: ${plural(scheduledN.current)}.`),
    onError: (e) => setErr(e?.message || 'Not sent. Please try again.'),
  });

  const box = 'rounded-[12px] border border-line bg-cream/40 px-3 py-2';
  const word = { waiting: 'No reply yet', checking: 'Asked "Is this correct?"', saved: '✓ Saved' } as const;
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/35 p-4"
         onClick={(e) => { if (e.target === e.currentTarget && !night.busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Ask for address" data-address-ask-modal
           className="w-full max-w-[480px] max-h-[90vh] overflow-y-auto space-y-3 rounded-[16px] border border-line bg-paper p-4 shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="font-display text-[17px] font-bold text-ink">📬 Ask for address</div>
          <button type="button" onClick={onClose} disabled={night.busy} title="Close"
                  className="haptic grid h-7 w-7 place-items-center rounded-full text-muted hover:bg-cream">✕</button>
        </div>
        {done ? (
          <div className="rounded-[12px] border border-sage-line bg-sage px-3 py-2 text-[13.5px] font-bold text-forest">{done}</div>
        ) : !has ? (
          <div className="space-y-2 text-[13px] text-ink">
            {missing > 0 && (
              <button type="button" data-pick-missing onClick={onPickMissing}
                      className="haptic w-full rounded-[10px] bg-forest px-3 py-2 text-[13.5px] font-bold text-paper">
                ✓ Tick all {plural(missing)} missing a full address
              </button>
            )}
            <div className="text-muted">Or tick drivers in the list yourself. Drivers who already have a full address are never texted.</div>
          </div>
        ) : (
          <>
            <div className={box}>
              <div className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted">The text{preview?.sample?.name ? ` (for ${preview.sample.name})` : ''}</div>
              <div className="mt-1 whitespace-pre-wrap text-[13.5px] text-ink">{loading && !preview ? 'Loading…' : preview?.sample ? `“${preview.sample.text}”` : 'Nobody to text.'}</div>
              <div className="mt-1 text-[11.5px] text-muted">When they reply, the app looks the address up and texts back “Is this correct? … Reply YES”. YES saves it on their profile.</div>
            </div>
            {preview?.words && <div className="text-[13.5px] text-ink"><b>{preview.words.sendTo}</b> <span className="text-muted">{preview.words.skipped}</span></div>}
            {preview?.words?.from && <div className="text-[12.5px] font-bold text-forest" data-address-ask-from>📞 {preview.words.from}</div>}{/* Nov 23 client */}
            <label className="flex items-start gap-2 text-[12.5px] text-ink">
              <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} className="mt-0.5 h-4 w-4 accent-forest" />
              <span>Ask again <span className="text-muted">(also drivers asked in the last 7 days)</span></span>
            </label>
            {err && <div className="rounded-[10px] bg-clay-soft px-3 py-1.5 text-[12.5px] font-bold text-clay">{err}</div>}
            <div className="flex gap-1.5">
              <button type="button" onClick={onClose} disabled={night.busy} className="haptic rounded-[10px] border border-line bg-paper px-3 py-2 text-[13px] font-bold text-muted">Cancel</button>
              <button type="button" disabled={loading || n === 0 || night.busy} onClick={() => { setErr(null); void night.start(); }}
                      className="haptic flex-1 rounded-[10px] bg-forest px-3 py-2 text-[13.5px] font-bold text-paper disabled:opacity-50">
                {night.busy ? 'Sending…' : n > 0 ? `Send to ${plural(n)}` : 'Send'}
              </button>
            </div>
          </>
        )}
        {status?.counts && status.counts.asked > 0 && (
          <div className="border-t border-line pt-2">
            <div className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted">
              Asked in the last 14 days: {status.counts.asked} · saved {status.counts.saved} · checking {status.counts.checking} · no reply {status.counts.waiting}
            </div>
            <div className="mt-1 space-y-0.5 max-h-[180px] overflow-y-auto">
              {status.list.map((r, i) => (
                <div key={i} className="flex items-baseline justify-between gap-2 text-[12.5px]">
                  <span className="font-bold text-ink truncate">{r.name}</span>
                  <span className={r.state === 'saved' ? 'text-forest font-bold whitespace-nowrap' : 'text-muted whitespace-nowrap'}>{word[r.state]}{r.address ? ` · ${r.address}` : ''}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {night.prompt}
      </div>
    </div>,
    document.body,
  );
}

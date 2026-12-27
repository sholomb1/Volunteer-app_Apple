/**
 * Dec 22 client: "If they have the app, they should also be able to open it by clicking a button."
 * Drivers the office turned on for the door (Admin, same list as the "door" text) see this button on
 * their pickup. Same rules as the text: only around the time of their pickup, and once per pickup
 * unless the office set them to unlimited. No camera for drivers.
 * GET /api/me/door only when this screen is open (no polling; again when the app comes back to the front).
 * Dec 22 bug: the check is for the pickup on screen (?pi= from the /pickup/:mode/:id route), not the driver's latest one.
 */
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { uiConfirm, uiNotify } from './ui-dialogs';

type MyDoor = { show: boolean; canOpen: boolean; reason?: string | null; once?: boolean };

export function DriverDoorButton() {
  const qc = useQueryClient();
  const { id } = useParams<{ id?: string }>();
  const pi = Number(id) > 0 ? Number(id) : null;
  const q = useQuery({ queryKey: ['me-door', pi], queryFn: () => api<{ data: MyDoor }>(`/api/me/door${pi ? `?pi=${pi}` : ''}`),
    staleTime: 30_000, refetchOnWindowFocus: 'always', retry: false });
  const [busy, setBusy] = useState(false);
  const d = q.data?.data;
  if (!d?.show) return null;
  const tap = async () => {
    const ok = await uiConfirm(d.once ? 'Open the front door now? (You can open it once for this pickup.)' : 'Open the front door now?', { okLabel: '\u{1F6AA} Open', cancelLabel: 'Cancel' });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ data: { ok: boolean; message: string } }>('/api/me/door/open', { method: 'POST', body: JSON.stringify(pi ? { pi } : {}) });
      uiNotify(r.data.message, r.data.ok ? 'ok' : 'err');
    } catch (e: any) {
      uiNotify(e?.body?.error ?? "Couldn't open the door. Please ring the bell.", 'err');
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['me-door'] }); // the status after opening ("already opened" for a once driver)
    }
  };
  return (
    <div className="mt-3" data-driver-door>
      <button type="button" disabled={busy || !d.canOpen} onClick={() => void tap()}
              className="haptic w-full min-h-[48px] rounded-[14px] border border-forest bg-paper text-forest font-bold text-[16px] px-4 py-2 disabled:opacity-50">
        {'\u{1F6AA}'} {busy ? 'Opening\u2026' : 'Open the front door'}
      </button>
      {!d.canOpen && d.reason && <p className="text-muted text-[13px] mt-1">{d.reason}</p>}
    </div>
  );
}

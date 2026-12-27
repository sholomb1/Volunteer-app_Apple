/**
 * AdminPickupDetail — dedicated admin/coordinator view for a single pickup.
 *
 * Client feedback (Aug 6): the old flow routed the live-board card click to
 * `/pickup/mine/:id` which is the DRIVER page. Wrong context for an admin
 * (says "No driver claimed" while showing "Claimed by you", hides the admin
 * actions, exposes driver-only workflow buttons and empty chat).
 *
 * This page is read-first, admin-only, and reuses the same modals the live
 * board's cards use for Edit (QuickPickupModal) and Assign Driver
 * (DriverPickerModal) — no duplicate write path.
 */
import { Tip } from '../design';
import { SteadyOpenNote } from '../steady-open'; // Nov 6 Yakov: usual driver off — open for others
import { RunTag, runPlaceOf } from '../runs'; // Oct 30 client: 🚚 Run to Lakewood / Fallsburg
import { ContactNoticeLine } from '../food-check'; // Oct 14 client
import { StorePhotoCard } from '../store-photo'; // Oct 14 client
import { uiConfirm, uiNotify } from '../ui-dialogs';
import { cancelledByText } from '../cancelled-by'; // Oct 14 client: who cancelled
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PickupFoodResult } from '../food-handle'; // Oct 30 client
import { StockAddedLine } from '../stock-link'; // Oct 30 client: ordering portal adds credited to this pickup
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, UserPlus, Trash2 } from 'lucide-react';
import { adminCRUD, api, canOfficeOnly, getUser, upcomingSms } from '../api';
import { sendPickupNowConfirmed } from '../pickup-send-now';
import { smsReasonText, textedText } from '../sms-reason';
import { repostedLabel, nyToday } from '../time-format';
import { lazyNamed } from '../lazy-load';
const QuickPickupModal = lazyNamed(() => import('../portal-sections'), 'QuickPickupModal'); // Nov 3 client: speed — the edit form loads when opened
import { DriverAvatar, usePhotoMap } from '../driver-photo'; // Oct 30 client: driver photo on the driver line
import { DriverPickerModal, TakeDriverOffModal, DriverCancelModal } from './CoordinatorPortal'; // Dec 24 client: one "Take driver off"
import { SuggestedDriversCard } from '../profiles';
import { TextedDriversLink, PickupTextLines, markSending, clearSending, afterSendAnswer, useSendingSince } from '../text-recipients'; // Oct 11 client: who got the pickup text; Oct 12: next text + times sent
import { submittedByLabel } from '../submitted-by'; // Oct 12 client
import { readExtraContacts, telHref } from '../extra-contacts'; // Oct 12 client
import { FindDriverButton } from '../driver-finder'; // Nov 3 client: ranked drivers for an open pickup
import { PickupTextButton } from '../pickup-text'; // Nov 3 client: text a whole pickup
import { DriverCallButtons } from '../call-driver'; // Oct 16 client (idea 8): one-tap call the driver, logged
import { NoDriverHelp } from '../closeout'; // Oct 21 client: usual drivers to call; 1h late → choose
import { pickupLabel } from '../pickup-label'; // Oct 22 client: pickups by name, never by id
import { OnlyNeedsButton, showOnlyNeeds, driversOnOf, CancelDriverWarningModal } from '../drivers-needed'; // Oct 23 client: "✓ Only needs N driver(s)"
import { STATUS, displayPhone, shortAddress, statusKeyOf, stripUnit, whenAt, whenText } from '../display'; // Oct 23 client: same style everywhere
import { Name, StatusPill } from '../display-ui';
import { shortTimeline, type HistoryRow } from '../pickup-timeline'; // Oct 24 client: short History timeline

type Signup = {
  volunteer_id: number;
  first_name: string;
  last_name: string;
  unit_number?: number | null;
  role: string;
  assignment_status: string;
};
type PickupRow = {
  id: number;
  scheduled_date: string;
  scheduled_time: string;
  status: string;
  urgency_level?: string | null;
  pickup_type?: string | null;
  steady_pickup_id?: number | null;
  steady_name?: string | null;
  notes: string | null;
  is_one_time?: boolean;
  must_pickup_by?: string | null;
  actual_end_at?: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email?: string | null;
  pickup_address: string | null;
  food_description: string | null;
  estimated_quantity?: string | null;
  special_instructions?: string | null;
  suppliers: string | null;
  supplier_address: string | null;
  supplier_contact_name?: string | null;
  supplier_contact_phone?: string | null;
  supplier_instructions?: string | null;
  signups?: Signup[];
  slots_capacity: number;
  slots_filled?: number;
};

// Oct 13 client: "Submitted through the store app by <store> (<login>) · Oct 13, 3:05 PM · Ready now".
function storeAppLine(row: any): string {
  const store = String(row.suppliers ?? '').trim() || 'the store';
  const user = String(row.store_app_user ?? '').trim();
  const at = row.created_at ? whenAt(row.created_at) : '';
  return [`Submitted through the store app by ${store}${user && !store.toLowerCase().includes(user.toLowerCase()) ? ` (${user})` : ''}`, at, storeAppKind(row)]
    .filter(Boolean).join(' · ');
}
/** What the store chose in its app (me.ts KIND_LABEL, kept at the start of notes). */
function storeAppKind(row: any): string {
  const n = String(row.notes ?? '');
  if (/^Food left behind/i.test(n)) return 'Left behind';
  if (/^Additional pickup/i.test(n)) return 'Additional pickup';
  if (!/^Food ready for pickup/i.test(n)) return '';
  // "Ready now" uses the time it was sent; "Later today" picks a later time.
  const sent = row.created_at ? new Date(row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/New_York' }) : '';
  const m = /^(\d{1,2}):(\d{2})/.exec(String(row.scheduled_time ?? ''));
  const s = /^(\d{1,2}):(\d{2})/.exec(sent);
  if (!m || !s) return 'Ready';
  return Number(m[1]) * 60 + Number(m[2]) > Number(s[1]) * 60 + Number(s[2]) + 15 ? 'Later today' : 'Ready now';
}

// C1 Aug 13 — dual-mode: default route uses useParams (deep-link stays live),
// but the Live Board opens this inside a modal and passes pickupIdOverride +
// onClose so back-button / delete-success dismisses the modal instead of
// hard-navigating to `/`.
export function AdminPickupDetail({ pickupIdOverride, onClose }: { pickupIdOverride?: number; onClose?: () => void } = {}) {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const qc = useQueryClient();
  // Oct 2 client fix (UI plan §2 "pickup-not-found"): the list API returns
  // bigint ids as strings ("553957"). Number.isFinite("553957") is false, so
  // the single-fetch query below stayed disabled and the modal showed
  // "not found" without ever asking the server. Coerce to a number here.
  const pickupId = Number(pickupIdOverride != null ? pickupIdOverride : id);
  const dismiss = onClose ?? (() => nav('/'));
  const photoMap = usePhotoMap(); // Oct 30 client

  // abc862 (Aug 15): stop depending on the Live Board list cache. Previously
  // we fetched today->+7d and searched client-side; if that list query failed
  // or was slow, the fallback below never fired (it was gated on
  // `!!listQ.data`) and the modal read "Pickup #NNN not found" for every
  // pickup. Now we hit the single-fetch endpoint directly, always.
  const listQ = { data: undefined as { data: PickupRow[] } | undefined, isLoading: false } as const;

  // Volunteer list — needed for the DriverPickerModal we reuse.
  const volunteersQ = useQuery({
    queryKey: ['admin-volunteers'],
    queryFn:  () => api<{ data: any[] }>('/api/volunteers?limit=500'),
  });

  const pickup: PickupRow | undefined = useMemo(() => {
    const rows = listQ.data?.data ?? [];
    return rows.find((r) => Number(r.id) === pickupId);
  }, [listQ.data, pickupId]);

  // Fallback: if not in the recent-week list (e.g. a past pickup), pull it
  // via a wider single-fetch. We only trigger this once the list has loaded
  // and confirmed the id isn't there.
  const fallbackQ = useQuery({
    queryKey: ['admin-pickup-single', pickupId],
    enabled: Number.isFinite(pickupId),
    queryFn:  async () => {
      // abc859 + abc862: single-fetch endpoint. Direct hit, no list dependency.
      try {
        const r = await api<{ data: PickupRow }>(`/api/pickup-instances/${pickupId}`);
        return r.data ?? null;
      } catch (e: any) {
        if (e?.status === 404) return null;
        throw e;
      }
    },
  });
  const row = pickup ?? fallbackQ.data ?? null;

  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [cancelWarn, setCancelWarn] = useState(false); // Oct 23 client: a driver is on it → warn before cancelling
  const del = useMutation({
    mutationFn: () => adminCRUD.deletePickup(pickupId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-pickups'] });
      dismiss();
    },
  });
  // batch abc812 Aug 10 — release a pre-assigned steady driver from THIS
  // day's instance only. Steady template is not touched.
  const release = useMutation({
    mutationFn: () => api<{ data: any }>(`/api/pickup-instances/${pickupId}/release?reason=unavailable_today`, { method: 'POST' }),
    onSuccess: (r: any) => {
      // Oct 11 client: driver told + pickup re-sent as new (or why not).
      const n = r?.data?.driverRemoved?.notice; if (n) uiNotify(n, Number(r?.data?.driverRemoved?.resend?.sent ?? 0) > 0 ? 'ok' : 'info');
      qc.invalidateQueries({ queryKey: ['admin-pickups'] });
      qc.invalidateQueries({ queryKey: ['admin-pickup-detail', pickupId] });
    },
  });
  const closedRef = useRef(false); const _closedNow = () => closedRef.current; // set below, once the pickup is loaded
  const rowRef = useRef<any>(null);
  // Nov 22 client: after Remove on a Done / past pickup, "still need a driver?" Yes → a new pickup, filled in like this one.
  const [again, setAgain] = useState<any | null>(null);
  const [takeOff, setTakeOff] = useState<any | null>(null); // Dec 24 client: the driver row "Take driver off" was tapped on
  const [cantMake, setCantMake] = useState<number | null>(null); // Dec 24 client: "Driver can't make it" → the driver-cancel box
  // Nov 13 client (Yakov: "how do i remove a driver?"): Remove next to the driver on this page.
  // Same as the X in the driver list: the driver gets a text, the pickup is texted again if it now needs one.
  const removeDrv = useMutation({
    // Nov 20 Yakov (Golden Taste): on a Done pickup, take off a driver who never came — quietly (no texts, nothing re-sent).
    // Nov 22 client: after Remove the office says if we still need another driver.
    //   open pickup:  Yes → texted again as new (as before) · No → nothing texted, and it needs one driver less (2 → 1).
    //   Done / past:  Yes → a new pickup for today, filled in like this one (1 driver), goes out as new · No → nothing.
    mutationFn: async ({ vid, more }: { vid: number; more: boolean }) => {
      const closed = _closedNow();
      const q = closed ? '?tell=0&textNow=0' : more ? '' : '?textNow=0';
      const r = await api<any>(`/api/pickup-instances/${pickupId}/volunteers/${vid}${q}`, { method: 'DELETE' });
      const cap = Number(rowRef.current?.slots_capacity ?? 1) || 1;
      if (!closed && !more && cap > 1) {
        await api(`/api/pickup-instances/${pickupId}`, { method: 'PATCH', body: JSON.stringify({ slotsCapacity: cap - 1 }) }).catch(() => {});
      }
      return r;
    },
    onSuccess: (r: any, v) => {
      const closed = _closedNow();
      if (closed && v.more && rowRef.current) setAgain({ ...rowRef.current, slots_capacity: 1 });
      const n = closed ? null : r?.data?.driverRemoved?.notice; uiNotify(n || 'Driver removed.', Number(r?.data?.driverRemoved?.resend?.sent ?? 0) > 0 ? 'ok' : 'info');
      qc.invalidateQueries({ queryKey: ['admin-pickups'] });
      qc.invalidateQueries({ queryKey: ['admin-pickup-detail', pickupId] });
      qc.invalidateQueries({ queryKey: ['admin-pickup-single', pickupId] });
    },
    onError: (e: any) => uiNotify(`Couldn't remove the driver: ${e?.body?.error ?? e?.message ?? 'try again'}`, 'err'),
  });
  // upsms (Aug 20): per-pickup Send Now — same endpoint as the Live Board card.
  const sendingNow = useSendingSince(pickupId); // Oct 25 client
  const sendNowMut = useMutation({
    // Oct 8: real sends go through sendPickupNowConfirmed (asks before re-sending).
    mutationFn: async (dryRun: boolean) => (dryRun
      ? (await upcomingSms.pickupSendNow(pickupId, true)).data
      : await sendPickupNowConfirmed(pickupId)),
    onMutate: (dryRun) => { if (!dryRun) markSending(pickupId); }, // Oct 25 client: "Sending now…" right away
    onSuccess: (d, dryRun) => {
      if (!dryRun) { afterSendAnswer(pickupId, d); qc.invalidateQueries({ queryKey: ['pickup-text-info', pickupId] }); }
      if (!d) return; // office chose not to re-send
      // Oct 9 client: in-page notices, not browser alert boxes.
      if (dryRun) {
        uiNotify(`Preview (dry run) — would go to ${d.wouldGoTo ?? 0} driver(s):\n\n${d.preview ?? '(no preview body)'}`, 'info');
      } else if (d.reason && !d.sent) {
        uiNotify(smsReasonText(d.reason), 'info');
      } else {
        uiNotify(`${textedText(d.sent, d.attempted)}${d.code ? ` (reply code: ${d.code})` : ''}`, 'ok');
      }
      qc.invalidateQueries({ queryKey: ['admin-pickups'] });
      qc.invalidateQueries({ queryKey: ['upcoming-drop'] });
    },
    onError: (e: Error) => { clearSending(pickupId); uiNotify(`Send now failed: ${e.message}`, 'err'); },
  });

  function onCancelClick() {
    if (!row) return;
    if (driversOnOf(row) >= 1) { setCancelWarn(true); return; } // Oct 23 client
    const label = pickupLabel(row as any); // Oct 22 client: never the pickup number
    void uiConfirm(`Cancel this pickup (${label})?\n\nThis marks it cancelled and removes it from the live board. You can Un-cancel later.`).then((ok) => { if (ok) {
      del.mutate();
    } });
  }

  if (listQ.isLoading || (!row && fallbackQ.isFetching)) {
    return (
      <div className="min-h-screen bg-cream px-4 py-6">
        <div className="max-w-[960px] mx-auto text-[13px] text-muted">Loading pickup…</div>
      </div>
    );
  }
  if (!row) {
    // Oct 2 client fix (UI plan §2 "pickup-not-found"): only a real 404 means
    // the pickup is gone. A network blip or server error used to show the same
    // "not found" text, so the office thought the pickup had been deleted.
    const loadFailed = fallbackQ.isError;
    return (
      <div className="min-h-screen bg-cream px-4 py-6">
        <div className="max-w-[960px] mx-auto">
          <button onClick={dismiss} className="haptic inline-flex items-center gap-1.5 text-forest font-bold text-[13px] mb-4">
            <ArrowLeft size={16} /> Back to Board
          </button>
          <div className="rounded-[14px] border border-line bg-paper p-6 text-[14px] text-muted">
            {loadFailed ? (
              <>
                Couldn't load this pickup — the connection or server had a problem. The pickup itself is fine.
                <button onClick={() => fallbackQ.refetch()} className="haptic ml-2 font-bold text-forest underline">Try again</button>
              </>
            ) : (
              <>This pickup was not found. It may have been cancelled or archived.</>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Oct 23 client: the one status word + color (same as the Live Board and every list).
  const stKey = statusKeyOf(row as any);
  const supplierName = row.suppliers?.trim() || row.steady_name?.trim() || '';
  // xyz126 (Aug 20): user's manually-picked pickup_address always wins over
  // the supplier's stored default. Fall back to supplier_address only when
  // pickup_address is empty.
  const address      = row.pickup_address?.trim() || row.supplier_address?.trim() || '';
  const contactName  = row.supplier_contact_name?.trim() || row.contact_name?.trim() || '';
  const contactPhone = row.supplier_contact_phone?.trim() || row.contact_phone?.trim() || '';
  const contactEmail = row.contact_email?.trim() || '';
  const instructions = row.supplier_instructions?.trim() || row.special_instructions?.trim() || '';
  const signups      = row.signups ?? [];
  // batch abc812 Aug 10 — surface "Mark driver unavailable today" only on
  // steady-materialized instances that currently have a primary driver
  // assigned. Uses steady_pickup_id (canonical) or steady_name as fallback.
  const isSteadyPickup   = row.steady_pickup_id != null || !!row.steady_name;
  const hasPrimaryDriver = signups.some((s) => s.role === 'primary');
  const showReleaseBtn   = isSteadyPickup && hasPrimaryDriver;
  // batch abc820 · nav consolidation — Hide the "Assign Driver" button when
  // the pickup is either fully covered or completed / delivered / cancelled.
  const _statusLower     = String(row.status || '').toLowerCase();
  const _resolved        = ['completed', 'delivered', 'cancelled'].includes(_statusLower);
  const _slotsNeeded     = Number(row.slots_capacity ?? 1) || 1;
  const _slotsFilled     = signups.length;
  const _isFullyCovered  = _slotsFilled >= _slotsNeeded;
  // Oct 28 client (Yakov): a closed pickup (completed / done no kiosk / missed / expired) gets
  // "Set driver" / "Change driver" instead (who did it; credit moves; no texts).
  const _closedForDriver = ['completed', 'delivered', 'missed'].includes(_statusLower);
  closedRef.current = _closedForDriver || String(row.scheduled_date ?? '').slice(0, 10) < new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  rowRef.current = row;
  const showAssignBtn    = !_resolved && !_closedForDriver && !_isFullyCovered;
  // Same remaining-slot rule as the cards and every SMS (server outcome.ts).
  const _remaining       = _resolved ? 0 : Math.max(0, Number((row as any).slots_remaining ?? (_slotsNeeded - _slotsFilled)));

  function onReleaseClick() {
    if (!row) return;
    const drivers = signups.filter((s) => s.role === 'primary').map((s) => `${s.first_name} ${s.last_name}`).join(', ') || 'the driver';
    void uiConfirm(`Mark ${drivers} unavailable for today?\n\nThey will be un-assigned from this instance only (the steady template stays put — future days still auto-assign the same driver). They get a text that they're off it. The pickup re-opens and is texted to the Default text group right away as a new pickup so someone else can take it.`).then((ok) => { if (ok) {
      release.mutate();
    } });
  }
  // Oct 7 client: fall back to the address before the generic label.
  const title        = supplierName || contactName || shortAddress(address) || 'One-time pickup';

  return (
    <div className="min-h-screen bg-cream">
      <div className="max-w-[960px] mx-auto px-4 py-5">
        {/* Top bar: back + title/status + primary actions */}
        <button onClick={dismiss} className="haptic inline-flex items-center gap-1.5 text-forest font-bold text-[13px] mb-3">
          <ArrowLeft size={16} /> Back to Board
        </button>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4 mb-4">
          <div className="min-w-0">
            <h1 className="font-display font-bold text-[24px] leading-tight text-ink sm:truncate">
              <Name>{title}</Name>
              {/* Oct 22 client: a tiny grey ref for support only (people go by the name). */}
              {(row as any).reply_code != null ? (
                <span className="ml-2 align-middle inline-flex items-center rounded-full bg-sky-soft px-2.5 py-0.5 text-[12px] font-bold text-sky-deep">Text code {(row as any).reply_code}<Tip text="The number drivers see in their text. They reply with it to take the pickup." /></span>
              ) : (row as any).ref_code != null && (
                <span className="ml-2 align-middle inline-flex items-center rounded-full border border-line bg-paper px-2.5 py-0.5 text-[12px] font-bold text-ink/80">Code {(row as any).ref_code}<Tip text="This pickup's code (from its text). If someone calls about it, they may say this number." /></span>
              )}
              {/* Oct 11 client: who got the pickup text */}<TextedDriversLink pickupId={Number(row.id)} eager className="ml-2 align-middle text-[13px]" />
            </h1>
            {/* Oct 12 client: next text (drivers + time) and every time it was sent. */}
            <PickupTextLines pickupId={Number(row.id)} sig={`${(row as any).auto_broadcast_sent_at ?? ''}|${(row as any).status ?? ''}|${(row as any).reply_code ?? ''}`} className="mt-1 text-[12.5px]" />
            {/* Oct 30 client: what came out of this pickup's kiosk drop-off (Food to handle ticks). */}
            {(row as any).kiosk_verified && <div className="mt-1.5"><PickupFoodResult pickupId={Number(row.id)} /></div>}
            {/* Oct 30 client: what was added to the ordering portal from this pickup (nothing until connected). */}
            {String((row as any).status ?? '') === 'completed' && <StockAddedLine pickupId={Number(row.id)} className="mt-1.5" />}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              {(_resolved || (stKey !== 'needs_driver' && stKey !== 'covered')) && <StatusPill k={stKey} className="px-2.5 text-[11.5px]" />}
              {/* Oct 5: kiosk verification is separate from the outcome. */}
              {String((row as any).outcome ?? '').startsWith('completed') && (
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border ${(row as any).kiosk_verified ? 'bg-sage text-forest border-sage-line' : 'bg-line/50 text-muted border-line'}`}>
                  {(row as any).kiosk_verified ? '✓ Kiosk verified' : 'No kiosk verification'}
                </span>
              )}
              {!_resolved && !['missed', 'expired', 'cancelled', 'no_dropoff'].includes(stKey) && (
                <span data-status={_remaining > 0 ? 'needs_driver' : 'covered'} className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border ${STATUS[_remaining > 0 ? 'needs_driver' : 'covered'].pill}`}>
                  {_remaining > 0 ? `Needs ${_remaining} more ${_remaining === 1 ? 'driver' : 'drivers'}` : STATUS.covered.word}
                </span>
              )}
              {row.urgency_level === 'urgent' && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border border-clay/40 bg-clay-soft text-clay">⚠️ URGENT</span>
              )}
              {row.steady_pickup_id != null && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold uppercase tracking-[.05em] bg-sage text-forest">Steady</span>
              )}
              {/* Nov 6 Yakov: set on the steady — the usual driver is off these days, open for others. */}
              {row.steady_pickup_id != null && <SteadyOpenNote steadyId={row.steady_pickup_id} date={row.scheduled_date} big />}
              {/* Oct 30 client: a run to Lakewood / Fallsburg (texted only to drivers who go there). */}
              <RunTag pickupType={row.pickup_type} big />
              {row.is_one_time && !runPlaceOf(row.pickup_type) && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold uppercase tracking-[.05em] bg-amber-soft text-amber-deep">One-time</span>
              )}
              {/* Oct 13 client: reposted → when, and the time it was for (drivers see "now"). */}
              {(row as any).requeued_at && !_resolved && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border bg-sage text-forest border-sage-line">🔁 {repostedLabel((row as any).requeued_at, row.scheduled_date, row.scheduled_time)}</span>
              )}
              {/* Oct 12 client: who filled out the pickup form */}
              {(row as any).submitted_by && (
                <span className="text-[11.5px] text-muted">Form by: {submittedByLabel((row as any).submitted_by)}</span>
              )}
              {/* Oct 21 client: confirm / decline only on the pickup's day. */}
              {(row as any).confirmation_state === 'pending' && !(row as any).cancelled_at && (
                String(row.scheduled_date ?? '').slice(0, 10) === nyToday()
                  ? <span className="text-[11.5px] font-bold text-[#9a7415]" data-testid="needs-confirmation-today">✋ Needs confirmation today — Confirm or Decline on the Live Board</span>
                  : <span className="text-[11.5px] font-semibold text-muted" data-testid="confirm-on-the-day">Confirm on the day</span>
              )}
            </div>
            {/* Oct 13 client: food a store sent through its app — say so clearly. */}
            {(row as any).posted_via_supplier && (
              <div className="mt-1.5 inline-flex items-center rounded-[9px] bg-[#EFE4F6] text-[#6B3B8C] px-2.5 py-1 text-[12.5px] font-bold">📱 {storeAppLine(row)}</div>
            )}
            {/* Oct 14 client: the office ticked "Text the contact when a driver is on the way". */}
            <div className="mt-1"><ContactNoticeLine p={row} /></div>
          </div>
          <div className="flex items-center gap-2 sm:shrink-0 flex-wrap sm:justify-end">
            {showAssignBtn && (
              <button onClick={() => setAssigning(true)}
                      className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-paper bg-forest px-3 py-2 rounded-[8px] shadow-ctag">
                <UserPlus size={14} /> Assign Driver
              </button>
            )}
            {showAssignBtn && <FindDriverButton pickupId={Number((row as any).id ?? pickupId)} />}{/* Nov 3 client: smart driver finder */}
            <PickupTextButton pickupId={Number((row as any).id ?? pickupId)} />{/* Nov 3 client: text a whole pickup (driver / store / both) */}
            {_closedForDriver && (
              <button onClick={() => setAssigning(true)} data-testid="closed-driver-btn"
                      title="Record who did this pickup. They get the credit. No texts are sent."
                      className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-paper bg-forest px-3 py-2 rounded-[8px] shadow-ctag">
                <UserPlus size={14} /> {signups.length > 0 ? 'Change driver' : 'Set driver'}
              </button>
            )}
            {/* Oct 23 client: has a driver but still "needs more" → the drivers on it are enough. */}
            {showOnlyNeeds(row, _resolved || _statusLower === 'missed') && (
              <OnlyNeedsButton p={row} className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-forest bg-sage border border-sage-line px-3 py-2 rounded-[8px] hover:bg-sage/60" />
            )}
            {/* upsms (Aug 20): "Send now" — Needs-a-Driver only. Fires this
                one pickup to the default group. Mirrors the Live Board card
                button so coordinators have the same control from either view. */}
            {_remaining > 0 && !(row as any).posted_via_supplier && (
              <button onClick={() => {
                        const ref = pickupLabel(row as any);
                        void uiConfirm(`Text drivers about ${ref} now?\n\nIt asks for ${_remaining} more ${_remaining === 1 ? 'driver' : 'drivers'}.`).then((ok) => { if (ok) sendNowMut.mutate(false); });
                      }}
                      disabled={sendNowMut.isPending || !!sendingNow}
                      title={sendingNow ? 'Sending now — wait for the text to go out' : 'Broadcast just this pickup to the default driver group'}
                      className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-sky bg-paper border border-sky/40 px-3 py-2 rounded-[8px] hover:bg-sky/10 disabled:opacity-50">
                {sendNowMut.isPending || sendingNow ? 'Sending…' : 'Send SMS'}
              </button>
            )}
            {showReleaseBtn && (
              <button onClick={onReleaseClick} disabled={release.isPending}
                      title="Un-assign the steady driver from THIS day's instance only. Auto-broadcasts to the group."
                      className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-clay bg-paper border border-clay/40 px-3 py-2 rounded-[8px] hover:bg-clay/10 disabled:opacity-50">
                {release.isPending ? 'Releasing…' : 'Mark driver unavailable today'}
              </button>
            )}
            <button onClick={() => setEditing(true)}
                    className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-ink bg-paper border border-line px-3 py-2 rounded-[8px] hover:bg-cream">
              <Pencil size={14} /> Edit
            </button>
            {_statusLower !== 'cancelled' && canOfficeOnly(getUser()?.role) && ( /* Oct 14 review: no 'Cancel pickup' next to 'Un-cancel'. Dec 22: office only (server refuses dispatchers) */
            <button onClick={onCancelClick} disabled={del.isPending}
                    className="haptic inline-flex items-center gap-1.5 text-[12.5px] font-bold text-clay bg-paper border border-clay/40 px-3 py-2 rounded-[8px] hover:bg-clay/10 disabled:opacity-50">
              <Trash2 size={14} /> {del.isPending ? 'Cancelling…' : 'Cancel pickup'}
            </button>
            )}
          </div>
          {release.error && (
            <div className="text-clay text-[12px] mt-2">{(release.error as Error).message}</div>
          )}
          {/* Oct 9 client: say so when cancelling didn't work (was silent). */}
          {cancelWarn && (
            <CancelDriverWarningModal p={row} notTold="the driver isn't texted" onBack={() => setCancelWarn(false)}
              onFewerDone={() => setCancelWarn(false)} onCancelAnyway={() => { setCancelWarn(false); del.mutate(); }} />
          )}
          {del.error && (
            <div role="alert" className="text-clay text-[12.5px] font-bold mt-2">Couldn't cancel this pickup — {(del.error as Error).message || 'please try again'}</div>
          )}
        </div>

        {/* Body — read-first, tight card spacing (no whitespace fluff). */}
        <div className="space-y-3">
          {/* Oct 5 client: expired with no driver → offer to put it back in the queue. */}
          {/* Oct 11 client: make a cancel obvious at the top, with a way back. */}
          {String((row as any).status ?? '').toLowerCase() === 'cancelled' && <CancelledBanner pickupId={pickupId} row={row} />}
          {(row as any).outcome === 'expired' && <RequeueBanner pickupId={pickupId} />}
          {/* Oct 6 client: taken but not checked in — the office settles it. */}
          {(row as any).outcome === 'taken' && <SettleTakenBanner pickupId={pickupId} />}
          {/* Oct 21 client: no driver close to / past its time → call the usual drivers; 1h late → choose. */}
          <NoDriverHelp pickupId={pickupId} pickupRef={(row as any).ref_number ?? null} pickup={row as any} date={row.scheduled_date} time={row.scheduled_time}
                        remaining={_remaining} has={_slotsFilled} resolved={_resolved || _statusLower === 'missed'}
                        onTextAgain={(row as any).posted_via_supplier ? undefined : () => void uiConfirm('Text drivers about this pickup again now?').then((ok) => { if (ok) sendNowMut.mutate(false); })}
                        onCancel={canOfficeOnly(getUser()?.role) ? onCancelClick : undefined} />
          {/* 1. Donor / supplier + contact */}
          <Card title="Donor / Store">
            <Row label="Name" value={supplierName || contactName ? <Name>{supplierName || contactName}</Name> : <em className="text-muted">(none)</em>} />
            {/* Oct 14 client: who filled out the form — clearly, in the donor box. */}
            <Row label="Form submitted by" value={(row as any).posted_via_supplier ? '📱 The store (app)'
              : (row as any).submitted_by ? `✍️ ${submittedByLabel((row as any).submitted_by)}` : <em className="text-muted">Not recorded</em>} />
            {contactName && supplierName && contactName !== supplierName && (
              <Row label="Contact name" value={<Name>{contactName}</Name>} />
            )}
            <Row label="Contact phone" value={contactPhone
              ? <a href={telHref(contactPhone)} className="text-forest font-bold hover:underline">{displayPhone(contactPhone)}</a>
              : <em className="text-muted">(none)</em>} />
            {/* Oct 12 client: the pickup's other contacts. */}
            {readExtraContacts((row as any).extra_contacts).map((c, i) => (
              <Row key={`xc${i}`} label="Other contact" value={<span data-extra-contact>
                {c.name ? <><Name>{c.name}</Name> — </> : null}
                <a href={telHref(c.phone)} className="text-forest font-bold hover:underline">{displayPhone(c.phone)}</a>
              </span>} />
            ))}
            {contactEmail && <Row label="Email" value={<a href={`mailto:${contactEmail}`} className="text-forest hover:underline">{contactEmail}</a>} />}
            {/* Oct 5 client: a one-time donor who gives now and then can become a store. */}
            {!row.suppliers?.trim() && !row.steady_pickup_id && <SaveAsStore pickupId={pickupId} row={row} />}
          </Card>

          {/* 2. Pickup address + time window */}
          <Card title="Pickup Address & Time">
            <Row label="Address" value={address
              ? <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}
                   target="_blank" rel="noreferrer"
                   className="text-forest hover:underline">{address}</a>
              : <em className="text-muted">(no address)</em>} />
            <Row label="Pickup time" value={whenText(row.scheduled_date, row.scheduled_time)} />
            {row.must_pickup_by && (
              <Row label="Must be picked up by" value={whenAt(row.must_pickup_by)} />
            )}
            <OfferWindow pickupId={pickupId} />

            {instructions && <Row label="Access instructions" value={instructions} />}
          </Card>

          {/* 3. Food + quantity */}
          <Card title="Food">
            <Row label="Description" value={row.food_description || <em className="text-muted">(none)</em>} />
            {(row as any).caterer && <Row label="🍽 Caterer" value={<b>{(row as any).caterer}</b>} />/* Nov 6 client */}
            {row.estimated_quantity && <Row label="Estimated quantity" value={row.estimated_quantity} />}
            {/* Oct 14 client: the photo the store added when posting. */}
            <StorePhotoCard url={(row as any).store_photo_url} className="max-w-[420px]" />
          </Card>

          {/* 4. Drivers */}
          <Card title={`Drivers (${Math.min(signups.length, _slotsNeeded)} of ${_slotsNeeded} needed)${
            // Nov 17 client: "when there's two drivers and one's at a kiosk, it's unclear"
            signups.length > 1 && signups.some((s: any) => s.kiosk) ? ` · ${signups.filter((s: any) => s.kiosk).length} of ${signups.length} checked in at the kiosk` : ''}`}>
            {signups.length === 0 ? (
              <div className="text-[13px] text-muted italic">No driver assigned.{showAssignBtn && <> Tap <b>Assign Driver</b> above.</>}{_closedForDriver && <> Tap <b>Set driver</b> above to record who did it.</>}</div>
            ) : (
              <div className="space-y-1.5">
                {[...signups].sort((a: any, b: any) => (a.role === 'backup' ? 1 : 0) - (b.role === 'backup' ? 1 : 0)).map((s, i) => (
                  <div key={s.volunteer_id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1 border-b border-line/50 last:border-b-0">{/* Dec 24: wraps on a phone so the full name shows */}
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 basis-[10rem]">
                      {photoMap?.[String(s.volunteer_id)] && <DriverAvatar url={photoMap[String(s.volunteer_id)]} first={s.first_name} last={s.last_name} size={26} />}
                      <span className="font-bold text-[13.5px] text-ink truncate"><Name first={s.first_name} last={s.last_name} /></span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted">{i >= _slotsNeeded || s.role === 'backup' ? 'Backup' : 'Driver'}</span>
                      <span className="text-[11px] font-bold text-forest">
                        {(s as any).kiosk ? '✓ Checked in at the kiosk' : signups.some((x: any) => x.kiosk) && ['assigned', 'accepted'].includes(String(s.assignment_status)) ? (_closedForDriver ? "Didn't check in" : 'Not at the kiosk yet') : ({ assigned: 'On the schedule', accepted: 'Driver confirmed', completed: STATUS.done.word, no_show: 'No-show' } as Record<string, string>)[String(s.assignment_status)] ?? String(s.assignment_status ?? '')}
                      </span>
                      {((!_resolved && !_closedForDriver) || (_closedForDriver && !(s as any).kiosk && ['assigned', 'accepted'].includes(String(s.assignment_status)))) && String(row.status).toLowerCase() !== 'cancelled' && (
                        <button type="button" data-remove-driver disabled={removeDrv.isPending}
                                onClick={() => setTakeOff(s)}
                                className="haptic ml-1 rounded-[8px] border border-clay/40 px-2 py-0.5 text-[11.5px] font-bold text-clay hover:bg-clay/10 disabled:opacity-50">
                          {removeDrv.isPending && removeDrv.variables?.vid === Number(s.volunteer_id) ? 'Removing…' : 'Take driver off'}
                        </button>
                      )}
                      {takeOff && Number(takeOff.volunteer_id) === Number(s.volunteer_id) && (
                        <TakeDriverOffModal name={`${s.first_name ?? ''} ${s.last_name ?? ''}`.trim()} closed={closedRef.current}
                          onClose={() => setTakeOff(null)}
                          onCantMake={closedRef.current ? undefined : () => { setTakeOff(null); setCantMake(Number(s.volunteer_id)); }}
                          onOffice={async () => { // the old "Remove" (same calls as before)
                                  setTakeOff(null);
                                  const closed = closedRef.current;
                                  const more = await uiConfirm(closed
                                    ? `Do we still need another driver?\n\nYes: a new pickup opens for today, filled in like this one, for 1 driver. Check the time, save, and it goes out to drivers as a new pickup.`
                                    : `Do we still need another driver?\n\nYes: the pickup goes out to drivers again as new.\nNo: nothing is texted${_slotsNeeded > 1 ? `, and it needs ${_slotsNeeded - 1} driver${_slotsNeeded - 1 === 1 ? '' : 's'} instead of ${_slotsNeeded}` : ' (if the pickup is not needed at all, use Cancel pickup)'}.`,
                                    { okLabel: 'Yes, we need a driver', cancelLabel: 'No' });
                                  removeDrv.mutate({ vid: Number(s.volunteer_id), more });
                                }} />
                      )}
                    </div>
                  </div>
                ))}
                {cantMake != null && <DriverCancelModal p={{ ...(row as any), signups } as any} presetVid={cantMake} onClose={() => setCantMake(null)} />}
                {/* Oct 16 client (idea 8): 📞 call a driver in one tap — logged in their call log. */}
                {String(row.status).toLowerCase() !== 'cancelled' && (
                  <div className="pt-1.5">
                    <DriverCallButtons big pickupId={Number((row as any).id ?? pickupId)} pickupRef={(row as any).ref_number ?? null} pickup={row as any} drivers={signups as any[]} />
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* 5. Notes + recurrence */}
          {(row.notes || row.steady_pickup_id != null) && (
            <Card title="Notes & Recurrence">
              {row.notes && <Row label="Notes" value={<span className="whitespace-pre-wrap">{row.notes}</span>} />}
              {row.steady_pickup_id != null && (
                <Row label="Steady" value={`Made automatically from the steady schedule${row.steady_name ? ` "${row.steady_name}"` : ''}`} />
              )}
            </Card>
          )}

          {/* Sep 15 client #6 — every attempt to accept this pickup that was
              rejected (already covered / code not found / phone not
              recognized). Data is written by the SMS webhook. */}
          {/* Oct 5 client (idea 4): who covered this place before — ask or assign. */}
          {_remaining > 0 && <SuggestedDriversCard pickupId={pickupId} />}
          {/* Oct 5 client (declutter #4): history, past drivers and failed replies in one place. */}
          <ActivityCard pickupId={pickupId} pickupDate={String(row.scheduled_date ?? '').slice(0, 10) || null} />
        </div>
      </div>

      {/* Reused modals from the live board — same write paths, no duplication. */}
      {editing && (
        <Suspense fallback={<div className="text-[13px] text-muted">Loading…</div>}>{/* Nov 3 client */}
        <QuickPickupModal
          pickup={row as any}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            qc.invalidateQueries({ queryKey: ['admin-pickups'] });
            qc.invalidateQueries({ queryKey: ['admin-pickup-single', pickupId] });
          }}
        />
        </Suspense>
      )}
      {again && (
        <Suspense fallback={<div className="text-[13px] text-muted">Loading…</div>}>
        <QuickPickupModal
          duplicateFrom={again}
          title={`Still need a driver: new pickup${again.donor_name ? ` · ${again.donor_name}` : ''}`}
          onClose={() => setAgain(null)}
          onDone={() => { setAgain(null); qc.invalidateQueries({ queryKey: ['admin-pickups'] }); qc.invalidateQueries({ queryKey: ['admin-pickups-range'] }); }}
        />
        </Suspense>
      )}
      {assigning && (
        <DriverPickerModal
          pickup={row as any}
          closed={_closedForDriver}
          volunteers={volunteersQ.data?.data ?? []}
          onClose={() => setAssigning(false)}
          onChanged={() => {
            qc.invalidateQueries({ queryKey: ['admin-pickups'] });
            qc.invalidateQueries({ queryKey: ['admin-pickup-single', pickupId] });
          }}
        />
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[14px] border border-line bg-paper px-4 py-3">
      <h2 className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted mb-2">{title}</h2>
      <div className="space-y-1.5">{children}</div>
    </section>
  );
}
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
      <div className="text-muted font-semibold shrink-0">{label}</div>
      <div className="text-ink text-right min-w-0 break-words">{value}</div>
    </div>
  );
}

// Sep 15 client #6 — attempts to accept THIS pickup that did not create
// coverage (already covered, unknown driver, expired). Sourced from
// zlz.pickup_attempt_log (written by the SMS webhook's reject branches).
type PickupAttempt = {
  id: number;
  volunteer_name: string | null;
  unit_number: number | null;
  phone_last10: string;
  method: string;
  reason: string;
  reason_label: string;
  created_at: string;
};
function PickupAttemptsCard({ pickupId, bare }: { pickupId: number; bare?: boolean }) {
  const q = useQuery({
    queryKey: ['pickup-attempts', pickupId],
    queryFn:  () => api<{ data: PickupAttempt[] }>(`/api/pickup-attempts?pickup_id=${pickupId}&limit=30`),
    refetchInterval: 30_000,
  });
  const rows = q.data?.data ?? [];
  return (
    <MaybeCard bare={bare} title={`Acceptance attempts${rows.length ? ` · ${rows.length}` : ''}`}>
      {q.isLoading ? (
        <div className="text-[12.5px] text-muted italic">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-[13px] text-ink">No failed text replies — nobody tried to take this pickup after it was covered.</div>
      ) : (
        <div className="space-y-1">
          {rows.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 text-[12.5px] py-1 border-b border-line/50 last:border-b-0">
              <div className="min-w-0 flex-1">
                <div className="font-bold text-ink truncate">
                  {r.volunteer_name ? <Name>{stripUnit(r.volunteer_name)}</Name> : `Unknown (${displayPhone(r.phone_last10)})`}
                </div>
                <div className="text-[11.5px] text-muted truncate">{r.reason_label} · via {r.method}</div>
              </div>
              <div className="text-[11px] text-muted shrink-0">{whenAt(r.created_at)}</div>
            </div>
          ))}
        </div>
      )}
    </MaybeCard>
  );
}


// Oct 5 (UI pass item 1): what happened to this pickup, oldest first.
// Oct 24 client ("too many steps … make it shorter"): a short plain timeline by default
// (src/pickup-timeline.ts); "Show all details" opens the full list.
function PickupHistoryCard({ pickupId, bare, pickupDate }: { pickupId: number; bare?: boolean; pickupDate?: string | null }) {
  const q = useQuery({
    queryKey: ['pickup-history', pickupId],
    enabled: Number.isFinite(pickupId),
    queryFn: () => api<{ data: HistoryRow[] }>(`/api/pickup-instances/${pickupId}/history`),
  });
  const rows = q.data?.data ?? [];
  const [all, setAll] = useState(false);
  const short = useMemo(() => shortTimeline(rows, pickupDate), [rows, pickupDate]);
  const tone: Record<string, string> = { done: 'bg-forest', bad: 'bg-clay', plain: 'bg-line' };
  const dot: Record<string, string> = {
    created: 'bg-line', texted: 'bg-sky', assigned: 'bg-forest', accepted: 'bg-forest', claimed: 'bg-forest',
    driver_cancel: 'bg-clay', released: 'bg-amber', kiosk: 'bg-forest', completed: 'bg-forest', closed: 'bg-clay',
    confirm: 'bg-amber', // Oct 21 client: office Confirm / Decline
    dropoff_ask: 'bg-sky', dropoff_answer: 'bg-forest', // Oct 22 client: Ask driver: dropped off?
  };
  return (
    <section className={bare ? '' : 'rounded-[14px] border border-line bg-paper px-4 py-3'}>
      {!bare && <h2 className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted mb-2">History</h2>}
      {q.isLoading ? <div className="text-[13px] text-muted">Loading…</div> :
       q.isError ? <div className="text-[13px] text-clay">Couldn't load the history. <button onClick={() => q.refetch()} className="underline font-bold">Try again</button></div> :
       rows.length === 0 ? <div className="text-[13px] text-muted">Nothing recorded yet.</div> :
       !all ? (<>
        <ol className="space-y-1.5">
          {short.map((l, i) => (
            <li key={i} className="flex items-baseline gap-3">
              <span className={`h-2 w-2 shrink-0 translate-y-[-1px] rounded-full ${tone[l.tone] ?? 'bg-line'}`} />
              <span className="w-[68px] shrink-0 text-[12px] tabular-nums text-muted whitespace-nowrap">{l.when.includes(' · ') ? l.when.split(' · ')[1] : l.when}</span>
              <div className="min-w-0">
                <div className={`text-[13.5px] ${l.tone === 'done' ? 'font-semibold text-forest' : l.tone === 'bad' ? 'text-clay' : 'text-ink'}`}>
                  {l.when.includes(' · ') && <span className="text-[11.5px] text-muted">{l.when.split(' · ')[0]} · </span>}
                  {l.text}
                </div>
                {l.note && <div className="text-[11.5px] text-muted">{l.note}</div>}
              </div>
            </li>
          ))}
        </ol>
        <button onClick={() => setAll(true)} className="haptic mt-2 text-[12px] font-bold text-forest hover:underline">Show all details</button>
       </>) : (<>
        <ol className="space-y-2">
          {rows.map((h, i) => (
            <li key={i} className="flex gap-3">
              <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot[h.kind] ?? 'bg-line'}`} />
              <div className="min-w-0">
                <div className="text-[13px] text-ink">{h.text}</div>
                <div className="text-[11.5px] text-muted">
                  {whenAt(h.at)}
                  {h.detail ? ` · ${h.detail}` : ''}
                </div>
              </div>
            </li>
          ))}
        </ol>
        <button onClick={() => setAll(false)} className="haptic mt-2 text-[12px] font-bold text-forest hover:underline">Show short timeline</button>
       </>)}
    </section>
  );
}


// Oct 5 client: who covered this pickup before (same recurring schedule or supplier).
function PastCoverageCard({ pickupId, bare }: { pickupId: number; bare?: boolean }) {
  const q = useQuery({
    queryKey: ['pickup-past-coverage', pickupId],
    enabled: Number.isFinite(pickupId),
    queryFn: () => api<{ data: { id: number; ref_number: string | null; date: string; time: string | null; outcome_label: string | null; kiosk_verified: boolean; drivers: string }[] }>(`/api/pickup-instances/${pickupId}/past-coverage`),
  });
  const all = q.data?.data ?? [];
  // Oct 5 client: short by default — click to see all.
  const [open, setOpen] = useState(false);
  const rows = open ? all : all.slice(0, 3);
  const lastCovered = all.find((r) => r.drivers);
  const fmt = (d: string, t: string | null) => whenText(d, t);
  return (
    <section className={bare ? '' : 'rounded-[14px] border border-line bg-paper px-4 py-3'}>
      {!bare && <h2 className="text-[11px] font-extrabold uppercase tracking-[.05em] text-muted mb-2">Who covered it before</h2>}
      {q.isLoading ? <div className="text-[13px] text-muted">Loading…</div> :
       q.isError ? <div className="text-[13px] text-clay">Couldn't load past pickups. <button onClick={() => q.refetch()} className="underline font-bold">Try again</button></div> :
       rows.length === 0 ? <div className="text-[13px] text-muted">No earlier pickups from this place yet.</div> : (<>
        <div className="text-[12.5px] text-muted mb-1">{lastCovered ? <>Last covered by <b className="text-ink"><Name>{lastCovered.drivers}</Name></b> on {fmt(lastCovered.date, lastCovered.time)}</> : 'No driver covered it in the recent past.'}</div>
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-ink">{r.drivers ? <Name>{r.drivers}</Name> : <span className="italic font-normal text-muted">No driver</span>}</div>
                <div className="text-[11.5px] text-muted">{fmt(r.date, r.time)}</div>
              </div>
              <div className="shrink-0 text-right text-[11.5px]">
                <div>{r.outcome_label ? <StatusPill of={{ outcome_label: r.outcome_label, kiosk_verified: r.kiosk_verified }} /> : <span className="font-bold text-ink">Still open</span>}</div>
                {String(r.outcome_label ?? '').startsWith('Completed') && (
                  <div className={r.kiosk_verified ? 'text-forest font-bold' : 'text-muted'}>{r.kiosk_verified ? '✓ Kiosk' : 'No kiosk'}</div>
                )}
              </div>
            </li>
          ))}
        </ul>
        {all.length > 3 && (
          <button onClick={() => setOpen(!open)} className="haptic mt-1 text-[12.5px] font-bold text-forest hover:underline">
            {open ? 'Show less' : `View all ${all.length}`}
          </button>
        )}
      </>)}
    </section>
  );
}


function MaybeCard({ bare, title, children }: { bare?: boolean; title: string; children: any }) {
  return bare ? <>{children}</> : <Card title={title}>{children}</Card>;
}

// Oct 5 client (declutter #4): one Activity box with tabs.
function ActivityCard({ pickupId, pickupDate }: { pickupId: number; pickupDate?: string | null }) {
  const [t, setT] = useState<'history' | 'before' | 'failed'>('history');
  const tabs: [typeof t, string][] = [['history', 'History'], ['before', 'Who covered it before'], ['failed', 'Failed replies']];
  return (
    <section className="rounded-[14px] border border-line bg-paper px-4 py-3">
      <div className="mb-3 flex items-center gap-1 border-b border-line overflow-x-auto">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setT(k)}
                  className={`haptic -mb-px whitespace-nowrap border-b-2 px-2.5 py-1.5 text-[12.5px] font-bold ${t === k ? 'border-forest text-forest' : 'border-transparent text-muted hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </div>
      {t === 'history' ? <PickupHistoryCard pickupId={pickupId} pickupDate={pickupDate} bare />
        : t === 'before' ? <PastCoverageCard pickupId={pickupId} bare />
        : <PickupAttemptsCard pickupId={pickupId} bare />}
    </section>
  );
}


function SaveAsStore({ pickupId, row }: { pickupId: number; row: any }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(String(row.donor_name ?? row.contact_name ?? '').trim());
  const [address, setAddress] = useState(String(row.pickup_address ?? '').trim());
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api<{ data: { supplierId: number; name: string; linked: number } }>(`/api/pickup-instances/${pickupId}/save-as-store`, {
      method: 'POST', body: JSON.stringify({ name, address, contactName: row.contact_name ?? null, contactPhone: row.contact_phone ?? null }) }),
    onSuccess: (r) => {
      setDone(`Saved "${r.data.name}" as a store and linked ${r.data.linked} ${r.data.linked === 1 ? 'pickup' : 'pickups'} to it.`);
      for (const k of ['admin-pickup-single', 'admin-pickup-detail', 'pickup-past-coverage', 'suggested-drivers', 'admin-suppliers']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setErr(e?.message || 'Could not save the store'),
  });
  if (done) return <div className="mt-2 text-[12.5px] font-semibold text-forest">✅ {done}</div>;
  if (!open) return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <span className="text-[12px] text-muted">Gives now and then? Save them as a store to keep their history together.</span>
      <button onClick={() => setOpen(true)} className="haptic shrink-0 rounded-[10px] border border-forest/40 px-3 py-1.5 text-[12.5px] font-bold text-forest hover:bg-sage/60">Save as a store</button>
    </div>
  );
  const inp = 'mt-1 w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[13px] font-normal';
  return (
    <div className="mt-3 space-y-2 rounded-[12px] border border-line bg-cream/40 p-3">
      <label className="block text-[12px] font-bold">Store name<input value={name} onChange={(e) => setName(e.target.value)} className={inp} /></label>
      <label className="block text-[12px] font-bold">Address<input value={address} onChange={(e) => setAddress(e.target.value)} className={inp} /></label>
      <div className="text-[11.5px] text-muted">Earlier one-time pickups at this address or from this donor are linked to the new store too.</div>
      {err && <div className="text-[12px] text-clay">{err}</div>}
      <div className="flex justify-end gap-2">
        <button onClick={() => setOpen(false)} className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[12.5px] font-bold text-muted">Cancel</button>
        <button disabled={!name.trim() || save.isPending} onClick={() => { setErr(null); save.mutate(); }}
                className="haptic rounded-[10px] bg-forest px-3 py-1.5 text-[12.5px] font-bold text-paper disabled:opacity-50">{save.isPending ? 'Saving…' : 'Save store'}</button>
      </div>
    </div>
  );
}


/** Oct 9 client: how much longer drivers are offered this pickup, with
 *  buttons to make that longer or shorter. Hidden once it's not waiting for a driver. */
function OfferWindow({ pickupId }: { pickupId: number }) {
  const qc = useQueryClient();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const q = useQuery({
    queryKey: ['offer-window', pickupId],
    queryFn: () => api<{ data: { offeredUntil: string | null; open: boolean } }>(`/api/pickup-instances/${pickupId}/offer-window`),
    refetchInterval: 60_000,
  });
  const m = useMutation({
    mutationFn: (addMinutes: number) => api(`/api/pickup-instances/${pickupId}/offer-window`, { method: 'POST', body: JSON.stringify({ addMinutes }) }),
    onSuccess: () => {
      for (const k of ['offer-window', 'admin-pickup-single', 'admin-pickups', 'admin-pickups-range']) qc.invalidateQueries({ queryKey: [k] });
    },
  });
  // Dec 2 client: "Add custom time option" — pick the exact day and time drivers can take it until.
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState('');
  const [pickErr, setPickErr] = useState<string | null>(null);
  const d = q.data?.data;
  if (!d?.open || !d.offeredUntil) return null;
  const until = new Date(d.offeredUntil);
  const localInput = (x: Date) => { const z = new Date(x.getTime() - x.getTimezoneOffset() * 60_000); return z.toISOString().slice(0, 16); };
  const savePick = () => {
    setPickErr(null);
    const t = new Date(pick);
    if (!pick || isNaN(t.getTime())) { setPickErr('Pick a day and time.'); return; }
    if (t.getTime() <= Date.now()) { setPickErr('Pick a time later than now.'); return; }
    const add = Math.round((t.getTime() - until.getTime()) / 60_000);
    if (add === 0) { setPicking(false); return; }
    if (Math.abs(add) > 7 * 24 * 60) { setPickErr('That is more than a week from the current end. Pick a time within a week of it.'); return; }
    m.mutate(add, { onSuccess: () => setPicking(false) });
  };
  const mins = Math.max(0, Math.round((until.getTime() - Date.now()) / 60_000));
  // Oct 12 client: plain English for people less comfortable with English —
  // "8 more days" instead of "192 hrs 21 min more".
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const days = Math.floor(mins / 1440), hrs = Math.floor((mins % 1440) / 60), mm = mins % 60;
  const left = days >= 2 ? (hrs >= 12 ? `${days} and a half days` : plural(days, 'day'))
    : days === 1 ? `1 day${hrs ? `, ${plural(hrs, 'hour')}` : ''}`
    : hrs > 0 ? `${plural(hrs, 'hour')}${mm ? `, ${plural(mm, 'minute')}` : ''}`
    : plural(mm, 'minute');
  const at = whenAt(until);
  const btn = 'haptic rounded-[8px] border border-line bg-paper px-2.5 py-1 text-[12px] font-bold text-ink hover:bg-cream disabled:opacity-50';
  return (
    <Row label="Drivers can take it for" value={
      <div>
        <div><b>{left} more</b> <span className="text-muted">(until {at})</span></div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-muted">Change:</span>
          <button className={btn} disabled={m.isPending || mins <= 60} onClick={() => m.mutate(-60)}>1 hour less</button>
          <button className={btn} disabled={m.isPending} onClick={() => m.mutate(60)}>1 hour more</button>
          <button className={btn} disabled={m.isPending} onClick={() => m.mutate(180)}>3 hours more</button>
          <button className={btn} disabled={m.isPending} onClick={() => m.mutate(360)}>6 hours more</button>
          <button className={btn} disabled={m.isPending} onClick={() => { setPick(localInput(until)); setPickErr(null); setPicking((v) => !v); }}>Pick a time…</button>
        </div>
        {picking && (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
            <span className="text-[12px] text-muted">Drivers can take it until</span>
            <input type="datetime-local" value={pick} onChange={(e) => setPick(e.target.value)} min={localInput(new Date())}
                   aria-label="Drivers can take it until"
                   className="rounded-[8px] border border-line bg-paper px-2 py-1 text-[13px] text-ink" />
            <button className={btn + ' !bg-forest !text-paper !border-forest'} disabled={m.isPending} onClick={savePick}>{m.isPending ? 'Saving…' : 'Save'}</button>
            <button className={btn} disabled={m.isPending} onClick={() => setPicking(false)}>Cancel</button>
          </div>
        )}
        {pickErr && <div className="mt-1 text-[12px] text-clay">{pickErr}</div>}
        {m.isError && <div className="mt-1 text-[12px] text-clay">{(m.error as Error).message}</div>}
      </div>
    } />
  );
}


/** Oct 9 client: repost an expired pickup (used by the banner here and the
 *  small Repost button on the pickup cards). */
function useRequeue(pickupId: number) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (textNow: boolean) => api<{ data: { sent: number; skipped: string | null } }>(`/api/pickup-instances/${pickupId}/requeue`, { method: 'POST', body: JSON.stringify({ textNow }) }),
    onSuccess: (r) => {
      setMsg((r.data as any).sending ? `Reposted for 6 more hours. ${(r.data as any).note ?? 'Texting drivers now.'}` // Oct 20 client
        : r.data.skipped === 'not-texted' ? 'Back in the queue for 6 more hours — no text sent. Drivers see it in the app and in PICKUPS.'
        : r.data.sent > 0 ? 'Reposted for 6 more hours — texted to drivers now.'
        : r.data.skipped === 'dry-run' ? 'Reposted for 6 more hours — texted to drivers now (test site — not really sent).'
        : String(r.data.skipped ?? '').startsWith('quiet-hours') ? 'Reposted for 6 more hours — it goes out in the morning text (quiet hours now).' /* Oct 12 client: was 9 AM */ /* Oct 14 client: 9 AM, or 8 AM if before 9 */
        : 'Reposted for 6 more hours.');
      for (const k of ['admin-pickup-single', 'admin-pickup-detail', 'pickup-history', 'admin-pickups', 'admin-pickups-range']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setMsg(`⚠️ ${e?.message || 'Could not put it back in the queue'}`),
  });
  return { m, msg };
}

/** Oct 9 client: small "Repost" for an expired pickup's card — same "Text drivers now?" choice as the banner. */
export function RepostButton({ pickupId, className }: { pickupId: number; className?: string }) {
  const { m, msg } = useRequeue(pickupId);
  const [asking, setAsking] = useState(false);
  if (msg) return <div className="col-span-2 sm:col-span-1 text-[11.5px] font-semibold text-forest">{msg}</div>;
  if (!asking) return <button onClick={() => setAsking(true)} className={className} title="Food's still there — offer it to drivers again">Repost</button>;
  const b = 'haptic w-full rounded-[9px] px-2.5 py-1.5 text-[12px] font-bold disabled:opacity-50';
  return (
    <div className="col-span-2 sm:col-span-1 space-y-1">
      <div className="text-[11.5px] font-bold text-ink">Text drivers now?</div>
      <button disabled={m.isPending} onClick={() => m.mutate(true)} className={b + ' bg-forest text-paper'}>
        {m.isPending && m.variables ? 'Reposting…' : 'Yes, text now'}
      </button>
      <button disabled={m.isPending} onClick={() => m.mutate(false)} className={b + ' border border-forest/50 text-forest'}>
        {m.isPending && !m.variables ? 'Reposting…' : 'No, just the queue'}
      </button>
      <button disabled={m.isPending} onClick={() => setAsking(false)} className="haptic w-full text-[11.5px] font-bold text-muted">Back</button>
    </div>
  );
}

/** Oct 11 client: "Cancelled <when> — <why>" + Un-cancel (text drivers now, or just put it back). */
function CancelledBanner({ pickupId, row }: { pickupId: number; row: any }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const m = useMutation({
    mutationFn: (textNow: boolean) => api<{ data: { sent: number; skipped: string | null } }>(`/api/pickup-instances/${pickupId}/uncancel`, { method: 'POST', body: JSON.stringify({ textNow }) }),
    onSuccess: (r) => {
      setMsg((r.data as any).sending ? `Un-cancelled. ${(r.data as any).note ?? 'Texting drivers now.'}` // Oct 20 client
        : r.data.skipped === 'not-texted' ? 'Un-cancelled — back as an open pickup. No text sent.'
        : r.data.sent > 0 ? 'Un-cancelled — texted to drivers now.'
        : r.data.skipped === 'dry-run' ? 'Un-cancelled — texted to drivers (test site — not really sent).'
        : 'Un-cancelled.');
      for (const k of ['admin-pickup-single', 'admin-pickup-detail', 'pickup-history', 'admin-pickups', 'admin-pickups-range']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setMsg(`⚠️ ${e?.message || 'Could not un-cancel'}`),
  });
  // Nov 22 Yakov: "keep this as a credit for the driver even if it was canceled?" — per driver on it.
  const credit = useMutation({
    mutationFn: ({ vid, on }: { vid: number; on: boolean }) => api(`/api/pickup-instances/${pickupId}/cancel-credit`, { method: 'POST', body: JSON.stringify({ volunteerId: vid, on }) }),
    onSuccess: () => { for (const k of ['admin-pickup-single', 'admin-pickup-detail', 'pickup-history', 'vol-history']) qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e: any) => setMsg(`⚠️ ${e?.message || 'Could not save'}`),
  });
  const onIt = ((row?.signups ?? []) as any[]).filter((s) => ['assigned', 'accepted', 'completed'].includes(String(s.assignment_status)));
  const when = row?.cancelled_at ? whenAt(row.cancelled_at) : null;
  const why = String(row?.cancellation_reason ?? '').replace(/^dismissed:\s*/i, '').trim();
  const by = cancelledByText(row?.cancelled_by); // Oct 14 client
  // Oct 28 client: cancelled because the steady schedule changed -> who changed it and when (API computes the line).
  const schedCancel = String(row?.cancelled_by?.source ?? '') === 'auto-schedule' || /^recurring schedule changed$/i.test(why);
  const schedQ = useQuery({
    queryKey: ['schedule-cancel', pickupId], enabled: schedCancel && Number.isFinite(pickupId), staleTime: 60_000,
    queryFn: () => api<{ data: { line: string | null } }>(`/api/pickup-instances/${pickupId}/schedule-cancel`),
  });
  const schedLine = schedCancel ? (schedQ.data?.data?.line ?? null) : null;
  return (
    <section className="rounded-[14px] border border-clay/40 bg-clay/10 px-4 py-3 flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[220px] text-[13px] text-ink">
        {msg ?? (asking ? 'Text the drivers about it now?' : (
          schedLine ? <b data-testid="schedule-cancel-line">{schedLine}.</b> // Oct 28 client
          : <><b>Cancelled{by ? ` ${by}` : ''}{when ? ` · ${when}` : ''}.</b>{why ? ` ${why}` : ''}</>
        ))}
      </div>
      {!msg && !asking && (
        <button onClick={() => setAsking(true)} className="haptic rounded-[10px] bg-forest px-3.5 py-2 text-[13px] font-bold text-paper">Un-cancel</button>
      )}
      {!msg && !asking && onIt.length > 0 && (
        <div className="basis-full flex flex-col gap-1.5 border-t border-clay/30 pt-2" data-testid="cancel-credit">
          {onIt.map((d) => {
            const done = String(d.assignment_status) === 'completed';
            return (
              <div key={d.volunteer_id} className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink">
                {done ? (
                  <>
                    <span className="font-bold text-forest">✓ Counts for <Name first={d.first_name} last={d.last_name} /> (was on the way)</span>
                    <button disabled={credit.isPending} onClick={() => credit.mutate({ vid: Number(d.volunteer_id), on: false })}
                            className="haptic px-2 text-[12px] font-bold text-muted underline disabled:opacity-50">Undo</button>
                  </>
                ) : (
                  <>
                    <span className="text-muted">Was <Name first={d.first_name} last={d.last_name} /> already on the way?</span>
                    <button disabled={credit.isPending} onClick={() => credit.mutate({ vid: Number(d.volunteer_id), on: true })}
                            className="haptic rounded-[10px] border border-forest/50 bg-paper px-3 py-1.5 text-[12.5px] font-bold text-forest disabled:opacity-50">
                      Count it for <Name first={d.first_name} last={d.last_name} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
          <div className="text-[11px] text-muted">Counts as a done pickup for the driver (History and rewards). The pickup stays cancelled and nobody is texted.</div>
        </div>
      )}
      {!msg && asking && (
        <div className="flex flex-wrap gap-2">
          <button disabled={m.isPending} onClick={() => m.mutate(true)}
                  className="haptic rounded-[10px] bg-forest px-3.5 py-2 text-[13px] font-bold text-paper disabled:opacity-50">Yes, text them now</button>
          <button disabled={m.isPending} onClick={() => m.mutate(false)}
                  className="haptic rounded-[10px] border border-forest/50 bg-paper px-3.5 py-2 text-[13px] font-bold text-forest disabled:opacity-50">No, just put it back</button>
          <button disabled={m.isPending} onClick={() => setAsking(false)} className="haptic px-2 text-[12.5px] font-bold text-muted">Back</button>
        </div>
      )}
    </section>
  );
}


function RequeueBanner({ pickupId }: { pickupId: number }) {
  const { m, msg } = useRequeue(pickupId);
  // Oct 9 client: ask whether to text drivers now or just put it back in the queue.
  const [asking, setAsking] = useState(false);
  return (
    <section className="rounded-[14px] border border-clay/40 bg-clay/10 px-4 py-3 flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[220px] text-[13px] text-ink">
        {msg ?? (asking ? 'Text the drivers about it now?' : 'No driver took this pickup in 6 hours, so it closed. Food still there?')}
      </div>
      {!msg && !asking && (
        <button onClick={() => setAsking(true)}
                className="haptic rounded-[10px] bg-forest px-3.5 py-2 text-[13px] font-bold text-paper">
          Food's still there — repost
        </button>
      )}
      {!msg && asking && (
        <div className="flex flex-wrap gap-2">
          <button disabled={m.isPending} onClick={() => m.mutate(true)}
                  className="haptic rounded-[10px] bg-forest px-3.5 py-2 text-[13px] font-bold text-paper disabled:opacity-50">
            {m.isPending && m.variables ? 'Reposting…' : 'Yes, text them now'}
          </button>
          <button disabled={m.isPending} onClick={() => m.mutate(false)}
                  className="haptic rounded-[10px] border border-forest/50 bg-paper px-3.5 py-2 text-[13px] font-bold text-forest disabled:opacity-50">
            {m.isPending && !m.variables ? 'Reposting…' : 'No, just put it in the queue'}
          </button>
          <button disabled={m.isPending} onClick={() => setAsking(false)} className="haptic px-2 text-[12.5px] font-bold text-muted">Back</button>
        </div>
      )}
    </section>
  );
}


function SettleTakenBanner({ pickupId }: { pickupId: number }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (done: boolean) => api(`/api/pickup-instances/${pickupId}/${done ? 'mark-done' : 'mark-missed'}`, { method: 'POST' }),
    onSuccess: (_r, done) => {
      setMsg(done ? 'Marked done.' : 'Marked missed.');
      for (const k of ['admin-pickup-single', 'admin-pickup-detail', 'pickup-history', 'admin-pickups', 'admin-pickups-range', 'not-checked-in']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => setMsg(`⚠️ ${e?.message || 'Could not save'}`),
  });
  return (
    <section className="rounded-[14px] border border-amber/50 bg-amber-soft/50 px-4 py-3 flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[220px] text-[13px] text-ink">
        {msg ?? 'A driver took this pickup but never checked in at the kiosk. Do you know if it was done?'}
      </div>
      {!msg && (
        <div className="flex gap-1.5">
          <button disabled={m.isPending} onClick={() => m.mutate(true)}
                  className="haptic rounded-[10px] bg-forest px-3.5 py-2 text-[13px] font-bold text-paper disabled:opacity-50">Mark done</button>
          <button disabled={m.isPending} onClick={() => { void uiConfirm('Mark this pickup as missed?\n\nIt will count as not done.', { okLabel: 'Yes, mark missed' }).then((ok) => { if (ok) m.mutate(false); }); }}
                  className="haptic rounded-[10px] border border-clay px-3.5 py-2 text-[13px] font-bold text-clay disabled:opacity-50">Mark missed</button>
        </div>
      )}
    </section>
  );
}

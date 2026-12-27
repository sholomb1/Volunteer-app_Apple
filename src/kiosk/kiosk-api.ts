/**
 * Kiosk API client. The kiosk is unauthenticated — access is gated by a
 * shared secret embedded in the URL (matches the backend /kiosk/:secret/*
 * routes). No JWT header. All calls go through here so nothing in the
 * regular authed api.ts leaks into the kiosk flow.
 */
import { API_BASE, maybeForcePortalReload, friendlyError, NETWORK_ERROR_TEXT, decodeEnc, filterBlockedError, encNeeded, markEncNeeded, GZ_OK } from '../api';

async function ksh<T>(secret: string, path: string, init: RequestInit = {}): Promise<T> {
  const url = API_BASE.replace(/\/$/, '') + `/api/kiosk/${encodeURIComponent(secret)}${path}`;
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  // Oct 11 client: filter-proof (base64) replies — see api.ts decodeEnc.
  // Speed: only once a filter block was seen on this device (api.ts encNeeded).
  const encSent = encNeeded();
  if (encSent) headers.set('X-Zlz-Enc', '1');
  if (GZ_OK) headers.set('X-Zlz-Gz', '1'); // Oct 11 client: speed — gzip'd JSON (browsers only)
  const go = () => fetch(url, { ...init, headers }).catch(() => { throw Object.assign(new Error(NETWORK_ERROR_TEXT), { status: 0 }); });
  const read = async (resp: Response) => {
    const text = await resp.text();
    let json: any = null;
    let parsed = !text;
    try { json = text ? decodeEnc(JSON.parse(text)) : null; parsed = true; } catch { /* leave null */ }
    return { json, blocked: resp.ok && (!parsed || /text\/html/i.test(resp.headers.get('content-type') || '')) };
  };
  let r = await go();
  // Honor the portal-wide reload epoch so a stale kiosk bundle self-heals
  // on its next API call instead of shipping day-old print code forever.
  maybeForcePortalReload(r.headers.get('X-Portal-Reload-Since'));
  let { json, blocked } = await read(r);
  // Speed: blocked without the header → remember it; reads ask again with it.
  if (blocked && !encSent) {
    markEncNeeded();
    if ((init.method ?? 'GET').toUpperCase() === 'GET') {
      headers.set('X-Zlz-Enc', '1');
      r = await go();
      ({ json, blocked } = await read(r));
    }
  }
  // Oct 11 client: an OK reply that isn't JSON = an internet filter's block page.
  if (blocked) throw filterBlockedError(r.status);
  if (!r.ok) {
    const err = new Error(friendlyError(r.status, json)) as any;
    err.status = r.status;
    err.body = json;
    throw err;
  }
  return json as T;
}

/** Dec 24: the server's words for a PIN problem ("Wrong PIN.", "Too many wrong PINs. Please wait 5 minutes and try again."). */
export function pinErrorText(e: any, wrongStatus: number, fallback: string): string {
  const m = e?.body?.message;
  if (typeof m === 'string' && m.trim()) return m.trim();
  return e?.status === wrongStatus ? 'Wrong PIN.' : (e?.message || fallback);
}

export type KioskStore = {
  supplierId: number;
  supplierName: string;
  pickupIds: number[];
  scheduledDate: string;
};

// C5 Aug 13 — recently-completed pickups the driver can reprint labels for.
// Oct 27 client: pickupId is for linking only, never shown (no ref numbers).
export type KioskRecentCompleted = {
  pickupId: number;
  supplierId: number;
  supplierName: string;
  scheduledDate: string;
  completedAt: string | null;
  labelsPrinted: boolean;
};

// Aug 26 client rule: when a driver has multiple accepted pickups still in
// their queue (accepted within the last 12 hours), the kiosk shows a picker
// so they can select one, some, or none of them before proceeding. Each
// option is a supplier plus the pickup ids at that supplier.
export type KioskPickupOption = {
  supplierId: number;
  supplierName: string;
  pickupIds: number[];
  scheduledDate: string;
  scheduledTime: string | null;
};

export type KioskSigninResp = {
  data:
    | { needsDriverPick: true; adminName: string; drivers: Array<{ volunteerId: number; name: string; pendingPickups: number }> }
    | { needsVolunteerPick: true; code: string; candidates: Array<{ volunteerId: number; name: string }> }
    | { needsPickupSelection: true; volunteerId: number; volunteerName: string; greeting: string; options: KioskPickupOption[]; allSuppliers: Array<{ supplierId: number; supplierName: string; city: string }> }
    | { needsVendorPick: true; dropoffId: number; volunteerId: number; volunteerName: string; greeting: string; allSuppliers: Array<{ supplierId: number; supplierName: string; city: string }> }
    // Aug 19 client bug 1: assigned-driver signin now also returns allSuppliers
    // so the kiosk's Stores screen can offer a "Choose a different store" option.
    | { dropoffId: number; volunteerId: number; volunteerName: string; stores: KioskStore[]; recentCompleted?: KioskRecentCompleted[]; allSuppliers?: Array<{ supplierId: number; supplierName: string; city: string }>; needsDriverPick?: false; needsVolunteerPick?: false; needsVendorPick?: false; needsPickupSelection?: false };
};

export type KioskLine = {
  id: number;
  dropoffId: number;
  supplierId: number;
  pickupInstanceId: number | null;
  category: string;
  description: string;   // may be empty when the driver skipped it
  quantity: number;
  unit: string;
};

export type KioskLabel = {
  supplierName: string;
  caterer?: string | null; // Nov 6 client: the pickup's caterer (top line of the label)
  note?: string | null; // Nov 8 client: the line's note ("Add note"), printed at the bottom
  acceptedTime?: string | null; // Nov 8 client: small "Accepted 1:52 PM" (his pickup only)
  dropTime?: string | null;     // Nov 8 client: small "Drop-off 2:35 PM"
  code?: string | null;         // Nov 8 client: QR code — store + line + box (ZLZ-S22-L5123-3)
  date: string;
  description: string;
  category: string;
  unit: string;
  index: number;
  total: number;
};

// Quick drop-off: who typed the code (or scanned the tag). unitNumber: Oct 30 client ("Hi Moshe K. #20").
/** Dec 24 client: kiosk Admin → Food on the way (taken, not signed in at the kiosk yet). */
export type KioskOnTheWay = {
  pickupInstanceId: number; placeName: string; timeText: string; day: 'today' | 'yesterday'; statusText: string;
  drivers: { volunteerId: number; fullName: string; statusText: string }[];
};

/** Dec 24 client (mockup C): idle Driver screen "On the way to the center" (public: no ids / phones / full last names). */
export type KioskOnTheWayPublic = { placeName: string; driverLabel: string; acceptedAtText: string; sortAt: number };

/** Dec 24 client: one of today's pickups that still needs a driver (kiosk "Pickups needed"). */
export type KioskOpenPickup = {
  pickupInstanceId: number; placeName: string; town?: string | null; timeText?: string | null;
  driversNeeded: number; driversOn: number; kind?: string | null;
  openNow?: boolean; opensAtText?: string; // not open to drivers yet → "opens at 2:00 PM"
};

export type QuickLookupData = {
  needsPick?: boolean; candidates?: { volunteerId: number; name: string }[];
  volunteerId: number; name: string; firstName: string; unitNumber?: number | null;
  pickups: { pickupId: number | null; supplierId: number | null; label: string; date: string; time: string | null; caterer?: string | null; dropOff?: boolean }[]; // Dec 23 client: + drop-off stores (pickupId null) // Nov 6 client: + caterer
  allSuppliers: { supplierId: number; supplierName: string; city: string }[];
  center?: CenterCard | null; // Nov 4 Yakov: center help card (null = not a center helper)
  lastDropoff?: { at: string; stores: string[] } | null; // Dec 24: this driver's last drop-off (any tablet); missing on an older API
};

// Nov 4 Yakov: center help punch in / out on the quick kiosk (center-help-card.tsx).
export type CenterCard = {
  onList: boolean;
  helper?: boolean;     // Dec 24: a real center helper (missing on an older API)
  shiftToday?: boolean; // Dec 24: signed up on a center help shift today
  open: { inAt: string; groupSize: number; shiftEndsAt: string | null } | null;
  shifts: { startsAt: string; endsAt: string; task: string; today: boolean }[];
  recent: { inAt: string; outAt: string | null; minutes: number; groupSize: number; noPunchOut: boolean; fixed: boolean }[];
};

// Dec 23 client (kiosk #12): Pantry Stock on the kiosk (same data as Admin -> Pantry Stock).
export type KioskPantry = {
  items: { key: string; needed: boolean; qty: string }[];
  note: string; updatedAt: string | null; updatedBy: string | null;
  labels: { key: string; label: string }[];
};

export const kiosk = {
  // Dec 23 client (kiosk #12): side menu forms. New Volunteer -> the office's New sign-ups; New Store -> Suppliers, waiting for approval.
  newVolunteer: (secret: string, body: { name: string; phone: string }) =>
    ksh<{ data: { ok: true; alreadySignedUp: boolean } }>(secret, '/new-volunteer', { method: 'POST', body: JSON.stringify(body) }),
  newStore: (secret: string, body: { storeName: string; contactName: string; phone: string; address: string }) =>
    ksh<{ data: { ok: true } }>(secret, '/new-store', { method: 'POST', body: JSON.stringify(body) }),
  // Dec 26 owner ("kiosk vol signup shjould be full reg and store"): the website's full sign-up forms. Same body as
  // /api/public/vol-registration and /api/public/sup-registration; the server passes it on to them (marked "from the kiosk").
  newVolunteerFull: (secret: string, body: Record<string, any>) =>
    ksh<{ data: { ok: true; alreadySignedUp: boolean } }>(secret, '/new-volunteer', { method: 'POST', body: JSON.stringify({ ...body, full: true }) }),
  newStoreFull: (secret: string, body: Record<string, any>) =>
    ksh<{ data: { ok: true } }>(secret, '/new-store', { method: 'POST', body: JSON.stringify({ ...body, full: true }) }),
  // Pantry Stock: the kiosk Admin PIN is checked by the server on both calls (wrong PIN = 403).
  pantryOpen: (secret: string, pin: string) =>
    ksh<{ data: KioskPantry }>(secret, '/pantry/open', { method: 'POST', body: JSON.stringify({ pin }) }),
  pantrySave: (secret: string, body: { pin: string; items: KioskPantry['items']; note: string }) =>
    ksh<{ data: { ok: true } }>(secret, '/pantry/save', { method: 'POST', body: JSON.stringify(body) }),
  // Nov 4 Yakov: center help punch in / punch out.
  // Dec 24 client: unscheduled = "You don't have a shift today. Would you like to sign in?" → Yes (Help in the Center).
  // Dec 24 client: + clientRequestId / clientAt (offline outbox: saved once, dated from the tablet).
  centerPunch: (secret: string, body: { volunteerId: number; action: 'in' | 'out'; groupSize?: number; unscheduled?: boolean; clientRequestId?: string; clientAt?: string }) =>
    ksh<{ data: { did: 'in' | 'out' | 'already-in' | 'not-in'; at: string | null; minutes?: number; groupSize?: number; center: CenterCard | null } }>(
      secret, '/center/punch', { method: 'POST', body: JSON.stringify(body) }),
  // Oct 6 client: quick drop-off (code → stores → item count → labels).
  // Oct 30 client: "📷 Scan my name tag" on the quick kiosk — same reply as quickLookup.
  // Dec 24 client: forCenter = signed in from Help in the Center → the center card for anyone (not only helpers).
  quickLookupQr: (secret: string, qrToken: string, forCenter?: boolean) =>
    ksh<{ data: QuickLookupData }>(secret, '/quick/lookup-qr', { method: 'POST', body: JSON.stringify(forCenter ? { qrToken, forCenter: true } : { qrToken }) }),
  quickLookup: (secret: string, body: { code: string; resolveVolunteerId?: number; forCenter?: boolean }) =>
    ksh<{ data: QuickLookupData }>(secret, '/quick/lookup', { method: 'POST', body: JSON.stringify(body) }),
  // Dec 24 client: "Pickups needed" on the kiosk menu — today's pickups that still need a driver (no sign-in),
  // and Accept (same sign-in fields as quick/lookup / lookup-qr). Replies may come bare or inside { data }.
  openPickups: async (secret: string): Promise<KioskOpenPickup[]> => {
    const r = await ksh<any>(secret, '/quick/open-pickups');
    return (r?.data?.pickups ?? r?.data?.items ?? r?.items ?? []) as KioskOpenPickup[];
  },
  onTheWayPublic: async (secret: string): Promise<KioskOnTheWayPublic[]> => {
    const r = await ksh<any>(secret, '/quick/on-the-way-public');
    return (r?.data?.onTheWay ?? []) as KioskOnTheWayPublic[];
  },
  // Dec 24 client: a pickup not open to drivers yet answers needsConfirm ("This pickup is for today, 6:00 PM. Are you
  // sure …?"); the same call again with confirmEarly: true takes it.
  acceptPickup: async (secret: string, body: { pickupInstanceId: number; code?: string; resolveVolunteerId?: number; qrToken?: string; confirmEarly?: boolean }): Promise<
    { ok: boolean; message: string; needsPick?: false; needsConfirm?: boolean } | { needsPick: true; candidates: { volunteerId: number; name: string }[] }> => {
    const r = await ksh<any>(secret, '/quick/accept-pickup', { method: 'POST', body: JSON.stringify(body) });
    const d = r?.data ?? r;
    if (d?.needsPick) return { needsPick: true, candidates: d.candidates ?? [] };
    return { ok: !!d?.ok, message: String(d?.message ?? ''), needsConfirm: d?.needsConfirm === true || d?.outcome === 'needs_confirm' };
  },
  // Dec 24 client (owner): Admin → Food on the way (the Admin PIN goes in the x-kiosk-pin header; memory only).
  onTheWay: async (secret: string, pin: string): Promise<KioskOnTheWay[]> => {
    const r = await ksh<any>(secret, '/quick/on-the-way', { headers: { 'x-kiosk-pin': pin } });
    return (r?.data?.pickups ?? []) as KioskOnTheWay[];
  },
  markDroppedOff: async (secret: string, pin: string, pickupInstanceId: number, volunteerId: number): Promise<{ ok: boolean; message: string }> => {
    try {
      const r = await ksh<any>(secret, `/quick/on-the-way/${pickupInstanceId}/dropped-off`, {
        method: 'POST', headers: { 'x-kiosk-pin': pin }, body: JSON.stringify({ volunteerId }),
      });
      const d = r?.data ?? r;
      return { ok: !!d?.ok, message: String(d?.message ?? '') };
    } catch (e: any) {
      const m = e?.body?.data?.message; // some answers are 4xx with data.message
      if (e?.status !== 403 && typeof m === 'string' && m) return { ok: false, message: m };
      throw e;
    }
  },
  quickStores: (secret: string) =>
    ksh<{ data: { supplierId: number; supplierName: string; city: string; steadyNames?: string[] }[] }>(secret, '/quick/stores'),
  quickFinish: (secret: string, body: {
    volunteerId: number | null; guestName?: string; guestPhone?: string; printLabels: boolean; note?: string;
    clientRequestId?: string; // Oct 9 client: same id on retry = saved once
    clientAt?: string;        // Dec 24 client: saved offline on the tablet at this time, sent later
    // Oct 30 client (new kiosk): one item per food line; container + kind (no kind = "Not sure").
    items: { pickupId: number | null; supplierId: number | null; otherName: string | null; count: number;
             container?: string | null; kind?: string | null }[];
  }) => ksh<{ data: { dropoffId: number; name: string; labels: KioskLabel[] } }>(
      secret, '/quick/finish', { method: 'POST', body: JSON.stringify(body) }),
  // Nov 18 Yakov: a guest finishing at the kiosk: "Want to join? Text me a sign-up link."
  joinLink: (secret: string, body: { dropoffId: number; phone: string }) =>
    ksh<{ data: { ok: true; repeated?: boolean } }>(secret, '/quick/join-link', { method: 'POST', body: JSON.stringify(body) }),
  // Oct 30 client: "Any feedback, or any problem we should know about?" → the office (text + bell + problem reports).
  // Dec 26 owner ("feedback should ask nuber if no vol ask full name and num"): from the side menu (nobody signed in) it sends
  // the volunteer number (unitNumber), or for someone who isn't a volunteer their full name + phone (reporterName / reporterPhone).
  feedback: (secret: string, body: { dropoffId?: number | null; volunteerId?: number | null; name?: string | null; text: string;
                                     unitNumber?: number | null; reporterName?: string | null; reporterPhone?: string | null;
                                     // Dec 26 owner ("feedback use last 4 of phone likew all sign in"): the sign-in's 4 digits; two people
                                     // share them → throws status 409, body { error: 'needs_pick', candidates } → resend with pickVolunteerId.
                                     code?: string | null; pickVolunteerId?: number | null }) =>
    ksh<{ data: { ok: true; id?: number; repeated?: boolean } }>(secret, '/feedback', { method: 'POST', body: JSON.stringify(body) }),
  // Oct 31 client: label print log — what the kiosk sent to the printer and the answer (office: Kiosk Activity).
  printLog: (secret: string, body: {
    dropoffId?: number | null; transport: 'tcp' | 'relay' | 'browser' | 'none'; ok: boolean; printed: number; total: number;
    stopped?: boolean; error?: string | null; layout?: string;
    faces?: Array<{ store: string[]; date: string; kind: string; container: string; count: string; caterer?: boolean; sub?: string }>; commands?: string | null;
  }) => ksh<{ data: { ok: true } }>(secret, '/print-log', { method: 'POST', body: JSON.stringify(body) }),
  signin: (secret: string, body: {
    code?: string;
    resolveVolunteerId?: number;
    username?: string;
    password?: string;
    simulateAsVolunteerId?: number;
    guestName?: string;
    guestPhone?: string;
  }) => ksh<KioskSigninResp>(secret, '/signin', { method: 'POST', body: JSON.stringify({ ...body, withRecent: true }) }),

  // Oct 30 client: "📷 Scan my name tag" — the QR text from the tag; same reply as the 4-digit sign-in.
  signinQr: (secret: string, qrToken: string) =>
    ksh<KioskSigninResp>(secret, '/signin-qr', { method: 'POST', body: JSON.stringify({ qrToken, withRecent: true }) }),

  // Aug 26 client rule: resolve the pickup-selection screen. `pickupIds`
  // is the subset the driver ticked; `skipAll` sends them to the walk-in
  // vendor picker instead. Server responds with the same shape as signin.
  resolvePickups: (secret: string, body: {
    volunteerId: number;
    pickupIds: number[];
    skipAll?: boolean;
  }) => ksh<KioskSigninResp>(secret, '/signin/resolve-pickups', { method: 'POST', body: JSON.stringify(body) }),

  // Auto-create a supplier from a manually-typed name + address.
  manualVendor: (secret: string, body: {
    name: string; address?: string; city?: string;
    hashgacha?: string; catering_company?: string;
  }) =>
    ksh<{ data: { supplierId: number; supplierName: string; city: string } }>(
      secret, '/manual-vendor', { method: 'POST', body: JSON.stringify(body) }),

  addLine: (secret: string, body: {
    dropoffId: number; supplierId: number; pickupInstanceId?: number | null;
    category: string; description: string | null; quantity: number; unit: string;
  }) => ksh<{ data: KioskLine }>(secret, '/lines', { method: 'POST', body: JSON.stringify(body) }),

  patchLine: (secret: string, id: number, patch: Partial<Pick<KioskLine, 'category' | 'description' | 'quantity' | 'unit'>>) =>
    ksh<{ data: KioskLine }>(secret, `/lines/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteLine: (secret: string, id: number) =>
    ksh<{ data: { id: number; deleted: true } }>(secret, `/lines/${id}`, { method: 'DELETE' }),

  complete: (secret: string, dropoffId: number, notes: string | null, timeIssues: string | null) =>
    ksh<{ data: { dropoffId: number; labels: KioskLabel[] } }>(
      secret,
      `/dropoff/${dropoffId}/complete`,
      { method: 'POST', body: JSON.stringify({ notes, timeIssues }) },
    ),

  read: (secret: string, dropoffId: number) =>
    ksh<{ data: { dropoff: any; lines: KioskLine[] } }>(secret, `/dropoff/${dropoffId}`),

  // Send pre-rendered TSPL to the printer via vp-api → Tailscale relay
  // bridge → TSC printer on the LAN. Works from any device with internet.
  printTspl: (secret: string, tsplBase64: string) =>
    ksh<{ data: { ok: boolean; sent?: number } }>(secret, '/print-tspl', {
      method: 'POST',
      body: JSON.stringify({ tspl: tsplBase64 }),
    }),

  // Aug 13 client redesign: single admin entry point via the Help popup.
  // Kiosk POSTs the entered PIN; server compares to portal_settings.kiosk_admin_pin.
  verifyAdminPin: (secret: string, pin: string) =>
    ksh<{ data: { ok: true } }>(secret, '/verify-admin-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),
};

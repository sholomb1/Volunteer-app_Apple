/**
 * Backend client → volunteer-portal Fastify API.
 *
 * JWT in localStorage (web + PWA install both have it). Auto-401 → clears
 * token. Empty-body POSTs omit Content-Type so Fastify doesn't reject.
 */
const TOKEN_KEY = 'vp.auth.token';
const USER_KEY  = 'vp.auth.user';

/**
 * Pick the right API base for whichever surface we're on:
 *  • VITE_API_BASE wins (local dev, override).
 *  • Capacitor APK runs the WebView at https://localhost/ — that has no
 *    backend, so we must hit the absolute staging URL. Detected via
 *    `Capacitor.isNativePlatform()`.
 *  • Web build served from staging.zehlzeh.org/rescue/ → same-origin
 *    `/rescue-api` (proxied to localhost:4137 by Apache).
 *  • Anything else (file://, local preview) → absolute staging URL.
 */
export const API_BASE = (() => {
  const env = (import.meta.env.VITE_API_BASE as string | undefined);
  if (env) return env;
  if (typeof window === 'undefined') return 'https://staging.zehlzeh.org/rescue-api';
  const cap = (window as any).Capacitor;
  const isNative = cap?.isNativePlatform?.() === true || cap?.getPlatform?.() === 'android' || cap?.getPlatform?.() === 'ios';
  const host = window.location.hostname || '';
  const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '';
  const isStaging   = host === 'staging.zehlzeh.org';
  if (isNative || isLocalhost) return 'https://staging.zehlzeh.org/rescue-api';
  // Hosted on staging.zehlzeh.org/rescue/ → same-origin proxy. Anywhere else
  // (Firebase Hosting, Vercel, Netlify, etc.) → hit the absolute staging URL.
  if (isStaging) return '/rescue-api';
  return 'https://staging.zehlzeh.org/rescue-api';
})();

export type AuthUser = {
  id: number; email: string | null; firstName: string; lastName: string; role: string;
  testMode?: 'sandbox' | 'live_test';
  // Oct 2: null/undefined = role default menu; array = only these sections.
  accessSections?: string[] | null;
  // Oct 29 client (one login per person): the driver profile this office login also drives as (null = none).
  driverProfileId?: number | null;
};

// Whether the API server is running in sandbox-available mode (dev box only).
// Populated from the login response (sandboxAvailable field). Persisted in
// localStorage so the pill renders instantly on subsequent loads.
const SANDBOX_AVAIL_KEY = 'zlz_sandbox_available';
export function isSandboxAvailable(): boolean {
  try { return localStorage.getItem(SANDBOX_AVAIL_KEY) === '1'; } catch { return false; }
}
export function setSandboxAvailable(v: boolean) {
  try { localStorage.setItem(SANDBOX_AVAIL_KEY, v ? '1' : '0'); } catch {}
}

export function getToken(): string | null { return localStorage.getItem(TOKEN_KEY); }
/**
 * Whether the currently signed-in user can make changes. Read-only + viewer
 * roles come back false. Used to hide destructive buttons in the portal —
 * server-side write endpoints still need to enforce the same rule.
 */
export function canWrite(role?: string | null): boolean {
  if (!role) return false;
  return ['admin', 'coordinator', 'staff', 'dispatcher'].includes(role);
}
export function canManageUsers(role?: string | null): boolean {
  return role === 'admin';
}
// Oct 21 client (Yakov, dispatcher access): office-only changes — delete a driver or store,
// create/edit/delete steady schedules, message templates, text groups, notification types and
// the admin settings. Dispatchers (and view-only logins) don't get these buttons.
export function canOfficeOnly(role?: string | null): boolean {
  return ['admin', 'coordinator', 'staff'].includes(String(role ?? ''));
}
// Sep 10 client: dispatcher visibility is a strict allow-list of THREE
// tabs — Members (volunteers), Pickups, Send Out Messages (sms-combo) —
// plus 'change-password' so the dispatcher can rotate their own login.
// Every other nav item is hidden. Prior "deny-list" was too permissive
// (dispatchers were still seeing calendars, chats, dispatchers admin,
// etc.). Now it's the opposite pattern: an allow-list.
// Oct 2 client (UI plan §6): dispatchers see Live Board, Pickups,
// Volunteers, Suppliers and their own My Shift screen (no admin roster
// controls, no SMS composer).
const DISPATCHER_ALLOWED_TABS = new Set([
  'live',              // Live Board
  'pickups',           // Pickups
  'volunteers',        // Members
  'suppliers',         // Suppliers
  'my-shift',          // My Shift
  // Nov 4 Yakov: "Food to handle" crossed out of the dispatcher menu (was Oct 30 client) — see DISPATCHER_HIDDEN_TABS.
  'donations',        // Food Donations (Oct 7 client)
  'announcements',     // Dec 20 Yakov: Announcements board
  'change-password',   // rotate own password
]);
// Oct 21 client (Yakov): "they should have it" — dispatchers get Messaging (Driver messages,
// Who gets texts, How texting works, Chat: Stores, SMS Composer), whatever their page access says.
// Oct 22 client (dispatcher view): Messaging = Driver messages only (Texts / App chat / WhatsApp).
const DISPATCHER_MESSAGING_TABS = new Set(['driver-replies', 'chat-dispatchers', 'recent-sends', 'announcements']); // Dec 17 client: dispatcher chat; Dec 21 #8: Recent sends
// Oct 22 client (dispatcher view): never shown to a dispatcher login, whatever its page access says
// (the server refuses them too: apps/api/src/dispatcher-rules.ts).
const DISPATCHER_HIDDEN_TABS = new Set(['suppliers', 'signups', 'who-gets-texts', 'texting-rules', 'chat-stores', 'chat-volunteers', 'sms-combo', 'emails', 'food-handle', 'tasks', 'recruiting', 'prospects']); // Nov 4 Yakov: + Food to handle; Dec 20 client: + Tasks & follow-ups
export function isDispatcherLogin(role?: string | null): boolean {
  return String(role ?? getUser()?.role ?? '').toLowerCase() === 'dispatcher';
}
/** Oct 22 client: true = this page is never shown to this (dispatcher) login. Pass the page key itself. */
export function dispatcherHiddenTab(role: string | null | undefined, tabKey: string): boolean {
  return String(role ?? '').toLowerCase() === 'dispatcher' && DISPATCHER_HIDDEN_TABS.has(tabKey);
}
// Oct 2 client (invite + access levels): which main-menu section each page is in.
const TAB_SECTION: Record<string, string> = {
  announcements: 'messaging',
  'recent-sends': 'messaging', // Dec 21 #8
  live: 'live', pickups: 'pickups', calendar: 'pickups', steady: 'pickups', donations: 'pickups', 'food-handle': 'pickups', // Oct 30 client
  volunteers: 'volunteers', suppliers: 'suppliers', coverage: 'map',
  tasks: 'tasks', recruiting: 'tasks', prospects: 'tasks', reports: 'reports',
  'sms-combo': 'messaging', 'chat-volunteers': 'messaging', 'chat-stores': 'messaging', 'driver-replies': 'messaging', 'chat-dispatchers': 'messaging',
  'dispatchers-combo': 'admin', shifts: 'admin', 'center-help': 'admin', 'holiday-sms': 'admin',
  'kiosk-activity': 'admin', 'app-usage': 'admin', settings: 'admin', neighborhoods: 'admin',
  pantry: 'admin', // Dec 21 fix: was missing, hid Pantry Stock from custom-access office logins
};
export function canSeeTab(role: string | null | undefined, tabKey: string): boolean {
  const isDispatcher = (role ?? '').toLowerCase() === 'dispatcher';
  if (tabKey === 'my-shift') return isDispatcher;
  if (tabKey === 'change-password') return true;
  if (isDispatcher && DISPATCHER_HIDDEN_TABS.has(tabKey)) return false; // Oct 22 client
  if (isDispatcher && DISPATCHER_MESSAGING_TABS.has(tabKey)) return true;
  if (isDispatcher && tabKey === 'tasks') return true; // Dec 10 client: dispatchers make + follow their tasks (Move to To-Do) // Oct 21 client
  const sections = getUser()?.accessSections;
  if (Array.isArray(sections) && sections.length > 0) {
    const sec = TAB_SECTION[tabKey];
    return !!sec && sections.includes(sec);
  }
  if (isDispatcher) return DISPATCHER_ALLOWED_TABS.has(tabKey);
  return true;
}
// The auth cache in vp-api refreshes role from DB every 60s, but the JWT
// itself carries the role at issue time. To be safe when an admin changes
// someone's role, tell the operator the affected user must re-login.
export function roleChangeNeedsRelogin(): boolean { return true; }
/** The login as saved (never the dispatcher preview below). Use this when saving the user back with setAuth. */
export function getRealUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as AuthUser) : null;
}
// Nov 4 Yakov: "🎧 Dispatcher view" — an office login (admin / staff / coordinator) can look at the portal
// exactly as a dispatcher login sees it. Screen only: kept for this browser tab (sessionStorage), and the
// server still uses the real login's rules (same token). getUser() then reports role 'dispatcher'.
const DISPATCHER_PREVIEW_KEY = 'zlz_dispatcher_preview';
const PREVIEW_ROLES = ['admin', 'staff', 'coordinator'];
export function canPreviewDispatcher(u: AuthUser | null = getRealUser()): boolean {
  return !!u && PREVIEW_ROLES.includes(String(u.role ?? '').toLowerCase());
}
export function isDispatcherPreview(u: AuthUser | null = getRealUser()): boolean {
  try { return canPreviewDispatcher(u) && sessionStorage.getItem(DISPATCHER_PREVIEW_KEY) === String(u!.id); } catch { return false; }
}
/** Turn the preview on/off and reload, so every screen re-reads the login. */
export function setDispatcherPreview(on: boolean) {
  const u = getRealUser();
  try {
    if (on && u && canPreviewDispatcher(u)) sessionStorage.setItem(DISPATCHER_PREVIEW_KEY, String(u.id));
    else sessionStorage.removeItem(DISPATCHER_PREVIEW_KEY);
  } catch { /* private mode */ }
  window.location.reload();
}
// Nov 5 client: "View: Office ▾ → Driver" for an office / dispatcher login with NO driver profile = a PREVIEW
// of the driver app: the driver lists come back empty (no call to the server) and nothing is saved (every
// write is stopped here, before it leaves the browser). The view choice is the same one view-switch.tsx keeps.
const VIEW_KEY = 'zlz_view_mode';
const DRIVER_PREVIEW_ROLES = ['admin', 'staff', 'coordinator', 'dispatcher'];
export const DRIVER_PREVIEW_TEXT = "This is only a preview of the driver app — nothing was saved.";
export function isDriverPreview(u: AuthUser | null = getRealUser()): boolean {
  if (!u || !DRIVER_PREVIEW_ROLES.includes(String(u.role ?? '').toLowerCase()) || Number(u.driverProfileId ?? 0) > 0) return false;
  try {
    const o = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}') as { uid?: number; view?: string };
    return o.view === 'driver' && Number(o.uid) === Number(u.id);
  } catch { return false; }
}
function driverPreviewEmpty(path: string, u: AuthUser): unknown {
  const p = path.split('?')[0]!;
  const name = String(u.firstName ?? '');
  if (p === '/api/me/open-pickups') return { data: [] };
  if (p === '/api/me/pickups') return { profile: { name, unitNumber: null }, data: [] };
  if (p === '/api/me/history') return { profile: { name }, stats: { lifetime: 0, thisMonth: 0, hoursLogged: 0, rewardPoints: 0, donorsHelped: 0, lastPickupAt: null }, data: [] };
  if (p === '/api/me/my-trips') return { data: [], stats: { pickups: 0, miles: 0, minutes: 0, stores: 0 } };
  if (p === '/api/me/pickups/chat-summary') return { data: { total: 0, byPickup: [] } };
  if (p === '/api/me/availability') return { data: { isAvailable: true, unavailableUntil: null } };
  if (/^\/api\/me\/pickups\/\d+\/messages$/.test(p)) return { data: [] };
  return undefined;
}
function previewStop(): never {
  throw Object.assign(new Error(DRIVER_PREVIEW_TEXT), { status: 0, body: { error: DRIVER_PREVIEW_TEXT } });
}

export function getUser(): AuthUser | null {
  const u = getRealUser();
  return u && isDispatcherPreview(u) ? { ...u, role: 'dispatcher', accessSections: null } : u;
}
export function setAuth(token: string | null, user: AuthUser | null) {
  if (token === null) localStorage.removeItem(TOKEN_KEY); else localStorage.setItem(TOKEN_KEY, token);
  if (user  === null) localStorage.removeItem(USER_KEY);  else localStorage.setItem(USER_KEY, JSON.stringify(user));
}

/**
 * On 401 we drop the token AND hard-reload to the login screen. Without this,
 * React Query keeps every query in an error state ("Session expired") forever
 * because the Root component captured the user once at mount; clearing
 * localStorage doesn't re-trigger the auth-gate. The reload guarantees the
 * user lands on Login instead of a portal full of red error panels.
 *
 * Login itself short-circuits this so the wrong-password 401 stays inline.
 */
/** Oct 5 client: one set of plain-English error messages everywhere
 *  (instead of "HTTP 502", "Failed to fetch", "invalid body", "not found"…).
 *  A server message that is already a readable sentence is kept. */
export const NETWORK_ERROR_TEXT = "Can't reach the server. Check the internet connection and try again.";
export function friendlyError(status: number, body: any): string {
  const raw = String(body?.message || body?.error || '').trim();
  const readable = raw.length > 0 && /\s/.test(raw) && !/^[a-z0-9_]+$/i.test(raw) && !/^invalid (body|request|id)$/i.test(raw);
  if (readable) return raw;
  if (status === 400) return 'Some information is missing or not in the right format. Please check the form and try again.';
  if (status === 401) return 'Your sign-in has expired. Please sign in again.';
  if (status === 403) return "You don't have access to do this.";
  if (status === 404) return "This wasn't found. It may have been removed, or it's no longer available.";
  if (status === 409) return 'This was already changed by someone else. Refresh and try again.';
  if (status === 413) return 'That file is too big.';
  if (status === 429) return 'Too many requests at once. Wait a few seconds and try again.';
  if (status === 502 || status === 503 || status === 504) return 'The server is busy or restarting. Please try again in a few seconds.';
  if (status >= 500) return 'Something went wrong on our side. Please try again. If it keeps happening, tell the office.';
  return raw || `Something went wrong (code ${status}).`;
}

// Oct 11 client: office internet filters (TAG/JNet-style) sometimes swap an API
// reply for their own HTML block page. Every request sends `X-Zlz-Enc: 1`, so the
// server replies {"enc":"<base64 of the JSON>"} that filters can't read; decodeEnc
// unwraps it (safe to call twice — anything that isn't exactly {enc: string} is
// returned as is). If a filter still swaps the reply, we say so plainly.
export const FILTER_BLOCKED_TEXT = "Your internet filter blocked this information. Ask your filter company to allow zlz.zehlzeh.org and staging.zehlzeh.org (Zeh L'Zeh).";
export function decodeEnc<T = any>(x: any): T {
  if (x && typeof x === 'object' && !Array.isArray(x) && typeof x.enc === 'string' && Object.keys(x).length === 1) {
    const bytes = Uint8Array.from(atob(x.enc), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8').decode(bytes)) as T;
  }
  return x as T;
}
// Oct 11 client: speed — X-Zlz-Enc (base64 replies: +33% size, compress 2x
// worse) is only sent once a filter block was seen on this device. The flag
// lives 30 days in localStorage 'zlz_enc' (time it was last set) plus memory.
// Oct 11 client: speed — gzip opt-in header for browsers only (the phone apps'
// native HTTP client stays on plain replies).
export const GZ_OK: boolean = (() => {
  try {
    const cap = (window as any).Capacitor;
    return !(cap?.isNativePlatform?.() === true || cap?.getPlatform?.() === 'android' || cap?.getPlatform?.() === 'ios');
  } catch { return false; }
})();
const ENC_LS_KEY = 'zlz_enc';
const ENC_TTL_MS = 30 * 86400e3;
let encMem = false;
export function encNeeded(): boolean {
  if (encMem) return true;
  try {
    const t = Number(localStorage.getItem(ENC_LS_KEY) || '0');
    if (t && Date.now() - t < ENC_TTL_MS) { encMem = true; return true; }
  } catch { /* storage blocked */ }
  return false;
}
export function markEncNeeded(): void {
  encMem = true;
  try { localStorage.setItem(ENC_LS_KEY, String(Date.now())); } catch { /* storage blocked */ }
}
// Oct 11 client: speed — lists asked with ?logo=url return store logos as API
// paths ('/api/suppliers/:id/logo?v=…') instead of inline images; prefix the API base.
export function apiAssetUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined;
  return u.startsWith('/api/') ? API_BASE.replace(/\/$/, '') + u : u;
}
// Oct 11 client: every filter block also fires this window event — FilterBlockedBanner (App.tsx) shows the plain message at the top.
export const FILTER_BLOCKED_EVENT = 'zlz-filter-blocked';
export function filterBlockedError(status: number): Error & { status: number; filterBlocked: true } {
  try { window.dispatchEvent(new Event(FILTER_BLOCKED_EVENT)); } catch { /* no window (tests) */ }
  return Object.assign(new Error(FILTER_BLOCKED_TEXT), { status, filterBlocked: true as const });
}
/** "Couldn't load X (reason)." — or just the plain filter message when a filter blocked it. */
export function loadFailText(what: string, err: unknown): string {
  if ((err as any)?.filterBlocked) return FILTER_BLOCKED_TEXT;
  const m = (err as Error | null)?.message;
  return `${what}${m ? ` (${m})` : ''}.`;
}
/** Error bodies: JSON (maybe {enc}) or {} if unreadable. */
async function readErrorBody(r: Response): Promise<any> {
  try { return decodeEnc(await r.json()); } catch { return {}; }
}

// Nov 8 client: "the dispatch screen loads way too slow" — a speed meter. Office logins only: every reply
// that took 500 ms or more is noted (path without ids or search words, total ms, our server's own ms from
// X-Zlz-Ms) and sent in small batches to /api/speed-log, so the slow parts can be found and fixed.
type SpeedSample = { p: string; ms: number; srv: number | null };
let speedBuf: SpeedSample[] = [];
let speedTimer: ReturnType<typeof setTimeout> | null = null;
function speedNote(path: string, method: string, ms: number, srvHeader: string | null) {
  try {
    if (path.startsWith('/api/speed-log') || ms < 500) return;
    const role = String(getUser()?.role ?? '').toLowerCase();
    if (!role || role === 'volunteer' || role === 'driver' || role === 'supplier' || role === 'store') return;
    const p = `${method === 'GET' ? '' : method + ' '}${path.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id')}`.slice(0, 120);
    const srv = srvHeader != null && /^\d+$/.test(srvHeader) ? Number(srvHeader) : null;
    if (speedBuf.length < 40) speedBuf.push({ p, ms: Math.round(ms), srv });
    if (!speedTimer) speedTimer = setTimeout(speedFlush, 20_000);
  } catch { /* never in the way */ }
}
function speedFlush() {
  speedTimer = null;
  const samples = speedBuf; speedBuf = [];
  if (!samples.length) return;
  const token = getToken();
  if (!token) return;
  let screen = '';
  try { screen = (window.location.pathname + window.location.hash).slice(-80); } catch { /* no window */ }
  fetch(API_BASE.replace(/\/$/, '') + '/api/speed-log', { method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ screen, samples }) }).catch(() => { /* ignore */ });
}

/** Dec 24 speed: the same Error api() throws for a non-OK reply (office-summary.ts: one part's error). */
export function apiErrorFrom(status: number, body: any, path: string): Error & { status?: number; body?: any } {
  const err = new Error(friendlyError(status, body)) as Error & { status?: number; body?: any };
  err.body = body;
  err.status = status;
  try { (window as any).__zlzLastApiError = { at: Date.now(), status, path, message: err.message }; } catch { /* no window */ }
  return err;
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...((init.headers as Record<string, string>) || {}) };
  // Always declare JSON content-type for body-bearing verbs. CapacitorHttp
  // (Android native client) sends an empty body without a Content-Type header
  // by default, which makes Fastify reject the request with 415 Unsupported
  // Media Type even when the endpoint doesn't read a body. Sending a `{}`
  // body + the JSON content-type satisfies the parser on both ends.
  const method = (init.method ?? 'GET').toUpperCase();
  // Include DELETE — Fastify's default JSON parser rejects DELETE requests
  // without a Content-Type header as 415 Unsupported Media Type, which
  // broke "Delete" on the Edit Steady Pickup modal. Sending a `{}` body +
  // JSON content-type is a no-op on the server side but satisfies the parser.
  const isBodyMethod = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  // Nov 5 client: driver-app preview (no driver profile) — empty driver lists, and no writes at all.
  const realU = getRealUser();
  if (realU && isDriverPreview(realU) && !path.startsWith('/api/auth/')) {
    if (method !== 'GET') previewStop();
    if (path.startsWith('/api/me/')) {
      if (path.split('?')[0] === '/api/me/sse-token') previewStop(); // no live-updates token for a preview
      const empty = driverPreviewEmpty(path, realU);
      if (empty !== undefined) return empty as T;
    }
  }
  const finalInit: RequestInit = { ...init };
  if (isBodyMethod) {
    if (init.body == null) finalInit.body = '{}';
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  // Sandbox toggle: pass current user's test mode as a header so the server-
  // side sandbox-router knows whether to redirect outbound SMS/WA. Only
  // meaningful on the dev box (where SANDBOX_PHONE is set); no-op on live.
  const u = getUser();
  if (u?.testMode) headers['X-Test-Mode'] = u.testMode;
  if (smsOverrideUntil() > Date.now()) headers['X-Sms-Pause-Override'] = '1';
  // Oct 11 client: ask for filter-proof (base64) replies — speed: only after a
  // filter block was seen on this device (see encNeeded).
  const encSent = encNeeded();
  if (encSent) headers['X-Zlz-Enc'] = '1';
  // Oct 11 client: speed — ask for gzip'd JSON (server opt-in; not in the phone apps).
  if (GZ_OK) headers['X-Zlz-Gz'] = '1';

  // Oct 5: a 502/503/504 while the server restarts used to show "HTTP 502".
  // Reads retry quietly (1.5s, then 3s); writes are never repeated.
  const doFetch = () => fetch(API_BASE.replace(/\/$/, '') + path, { ...finalInit, headers })
    .catch(() => { throw Object.assign(new Error(NETWORK_ERROR_TEXT), { status: 0 }); });
  const speedT0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let r = await doFetch();
  for (const wait of method === 'GET' ? [1500, 3000] : []) {
    if (r.status !== 502 && r.status !== 503 && r.status !== 504) break;
    await new Promise((res) => setTimeout(res, wait));
    r = await doFetch();
  }
  // Portal-wide force-refresh check. Any response can carry the epoch; if the
  // server has bumped ahead of what this tab has seen, wipe caches, unregister
  // the SW, and reload. Runs at most once per page load.
  speedNote(path, method, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - speedT0, r.headers.get('X-Zlz-Ms'));
  maybeForcePortalReload(r.headers.get('X-Portal-Reload-Since'));
  if (r.status === 401) {
    const isLoginCall = path.includes('/auth/login');
    if (!isLoginCall) {
      setAuth(null, null);
      // One redirect per page-load even if many queries 401 at once.
      if (!(window as any).__vpAuthRedirected) {
        (window as any).__vpAuthRedirected = true;
        const base = (import.meta as any).env?.BASE_URL?.replace(/\/$/, '') || '';
        window.location.replace(base + '/');
      }
    }
    const body = await readErrorBody(r);
    throw new Error((body as any).error || (isLoginCall ? 'Invalid credentials' : 'Session expired'));
  }
  if (!r.ok) {
    const body = await readErrorBody(r);
    const err = new Error(friendlyError(r.status, body)) as Error & { status?: number; body?: any };
    err.body = body;
    err.status = r.status;
    // Oct 14 client: remembered for "Report a problem" (last error the app showed).
    try { (window as any).__zlzLastApiError = { at: Date.now(), status: r.status, path, message: err.message }; } catch { /* no window */ }
    throw err;
  }
  // Oct 11 client: an OK reply that isn't JSON = a filter's block page.
  // Speed: if we hadn't asked for base64 yet, remember it (30 days) and, for
  // reads, ask again right away with X-Zlz-Enc before showing the filter message.
  const readOk = async (resp: Response): Promise<{ ok: true; v: T } | { ok: false }> => {
    if (/text\/html/i.test(resp.headers.get('content-type') || '')) return { ok: false };
    const text = await resp.text();
    if (!text && resp.status === 204) return { ok: true, v: undefined as T };
    try { return { ok: true, v: decodeEnc<T>(JSON.parse(text)) }; } catch { return { ok: false }; }
  };
  let res = await readOk(r);
  if (!res.ok && !encSent) {
    markEncNeeded();
    if (method === 'GET') {
      headers['X-Zlz-Enc'] = '1';
      const r2 = await doFetch();
      if (r2.ok) res = await readOk(r2);
    }
  }
  if (!res.ok) throw filterBlockedError(r.status);
  return res.v;
}

// Portal-wide force-refresh. On any API response, we compare the server's
// `X-Portal-Reload-Since` header with the epoch this tab last saw
// (localStorage `zlz_portal_reload_seen`). If the server is newer, we
// unregister service workers, delete every CacheStorage entry, and hard
// reload. Ignored inside the kiosk flow (no need to nuke a locked kiosk
// tablet mid-drop-off — the next kiosk boot picks up the new bundle).
const RELOAD_LS_KEY = 'zlz_portal_reload_seen';
let reloadInFlight = false;
export function maybeForcePortalReload(headerValue: string | null) {
  if (reloadInFlight) return;
  if (!headerValue) return;
  const serverEpoch = Number(headerValue);
  if (!Number.isFinite(serverEpoch) || serverEpoch <= 0) return;
  const seen = Number(localStorage.getItem(RELOAD_LS_KEY) || '0');
  // First-time capture: no prior seen value → record and don't reload.
  // Otherwise we'd nuke every tab as soon as this feature ships, which is
  // never what the admin wanted (they can bump explicitly when they want).
  if (!seen) { localStorage.setItem(RELOAD_LS_KEY, String(serverEpoch)); return; }
  if (serverEpoch <= seen) return;
  if (typeof window === 'undefined') return;
  if (window.location.pathname.includes('/kiosk/')) {
    // Kiosk gets refreshed at boot only — don't yank a driver mid-flow.
    return;
  }
  reloadInFlight = true;
  localStorage.setItem(RELOAD_LS_KEY, String(serverEpoch));
  void forceHardReload();
}
async function forceHardReload() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch { /* ignore — reload will still help */ }
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch { /* ignore */ }
  // Bypass HTTP cache with a cache-busting query string so the reload
  // picks up the freshest bundle even from a stale proxy.
  const u = new URL(window.location.href);
  u.searchParams.set('__r', String(Date.now()));
  window.location.replace(u.toString());
}


export const portalReload = {
  bump: () => api<{ data: { reloadSince: number } }>('/api/admin/portal-reload', { method: 'POST' }),
  current: () => api<{ data: { reloadSince: number } }>('/api/portal-reload-since'),
};

/**
 * Real-time pickup-changed stream (Server-Sent Events). Fetches a short-lived
 * SSE-only JWT via /api/me/sse-token, then hands back an already-open
 * EventSource pointed at /api/pickup-events/stream?token=…
 *
 * EventSource can't set an Authorization header, so we mint a 5-minute nonce
 * from the caller's Bearer token and pass it in the query string. The stream
 * endpoint accepts either form. Caller wires onmessage / addEventListener +
 * onerror + close() as normal. Auto-reconnect handling lives in the caller.
 */
export const sse = {
  async connectPickupEvents(): Promise<EventSource> {
    const { token } = await api<{ token: string; expiresIn: number }>('/api/me/sse-token');
    const base = API_BASE.replace(/\/$/, '');
    const url = `${base}/api/pickup-events/stream?token=${encodeURIComponent(token)}`;
    return new EventSource(url);
  },
};

export async function login(username: string, password: string): Promise<AuthUser> {
  const res = await api<{ token: string; user: AuthUser; sandboxAvailable?: boolean }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: username.trim(), password }),
  });
  setAuth(res.token, res.user);
  setSandboxAvailable(!!res.sandboxAvailable);
  // Push registration is handled by AuthedApp's effect in App.tsx (runs on both
  // fresh login and startup-with-session), using static plugin imports.
  return res.user;
}

// Refresh the current user's server-side state (test mode, sandbox availability).
// Called on portal mount so an existing session picks up test-mode changes
// made from a different device / after backend upgrades. Silently swallows
// network errors — a stale localStorage user still works for offline UX.
// Dec 24 speed: ONE /auth/me per page open (it was asked for 3 times: this, the office portal's access check and
// the View switch's driver link). Every caller shares the same answer for a minute; a failed ask isn't kept.
type MeReply = { user: AuthUser; sandboxAvailable?: boolean };
let meShared: { at: number; token: string | null; p: Promise<MeReply> } | null = null;
export function fetchMeShared(): Promise<MeReply> {
  const token = getToken();
  if (meShared && meShared.token === token && Date.now() - meShared.at < 60_000) return meShared.p;
  const p = api<MeReply>('/api/auth/me');
  const entry = { at: Date.now(), token, p };
  meShared = entry;
  p.catch(() => { if (meShared === entry) meShared = null; });
  return p;
}

export async function refreshMeFromServer(): Promise<void> {
  try {
    const res = await fetchMeShared();
    const existing = getUser();
    if (existing) setAuth(getToken(), { ...existing, ...res.user });
    setSandboxAvailable(!!res.sandboxAvailable);
  } catch { /* ignore — offline is fine */ }
}

// Flip the current user's test mode. Persists server-side and locally.
export async function setUserTestMode(mode: 'sandbox' | 'live_test'): Promise<void> {
  await api('/api/auth/me/test-mode', {
    method: 'PATCH',
    body: JSON.stringify({ testMode: mode }),
  });
  meShared = null; // Dec 24 speed: the next /auth/me is fresh
  const u = getUser();
  if (u) setAuth(getToken(), { ...u, testMode: mode });
}

// ---------- volunteer endpoints ----------

export type SignupRow = { slot: number; first_name: string; last_name: string; unit_number?: number | null };
export type OpenPickup = {
  store_photo_url?: string | null; // Oct 14 client: the store's photo ('/uploads/...'), store posts only
  pickup_instance_id: number; scheduled_date: string; scheduled_time: string;
  status: string; urgency_level: string; notes: string | null;
  must_pickup_by: string | null; food_description: string | null;
  estimated_quantity: string | null; is_one_time: boolean;
  slots_capacity: number;
  suppliers: string | null; supplier_address: string | null;
  supplier_contact_name: string | null; supplier_phone: string | null;
  supplier_instructions: string | null;
  // C3 Aug 13 — short 4-digit reference for phone/office lookups.
  ref_number: string | null;
  // C4 Aug 13 — populated once the driver marks Picked Up.
  picked_up_at?: string | null;
  signups: SignupRow[];
  // Oct 11 client: map pin (first stop's saved spot; a delivery pins at the office). Dec 24: "Closest first".
  lat?: number | string | null; lng?: number | string | null;
};
export type MyPickup = OpenPickup & {
  assignment_id: number; assignment_status: string;
  // Oct 9 client: the short code the texts use ("37 DONE"); null if never texted.
  text_code?: string | number | null;
};
export type HistoryStats = {
  lifetime: number; thisMonth: number; hoursLogged: number;
  rewardPoints: number; donorsHelped: number; lastPickupAt: string | null;
};
export type ChatMsg = { id: number; body: string; created_at: string; author_user_id: number; first_name: string; last_name: string; role: string };
export type ActivityRow = { id: number; pickup_instance_id: number | null; store_id: number | null; miles: number | null; minutes: number | null; completed_at: string; notes: string | null; store_name: string | null };
export type ActivityStats = { pickups: number; miles: number; minutes: number; stores: number };

export const onDuty = {
  // Consolidated brief #15 (Aug 18): action-summary counts for the
  // dispatcher on-duty banner. Cheap query; safe to poll every 20s.
  summary: () => api<{ data: { pickups_need_driver: number; pickups_within_30m: number; unread_sms: number; pending_confirmation: number; pickups_need_driver_ids?: (number | string)[]; pickups_within_30m_ids?: (number | string)[] } }>('/api/on-duty-summary'),
};

export const volunteer = {
  open:    () => api<{ data: OpenPickup[] }>('/api/me/open-pickups'),
  // Oct 14 client: a pickup the driver gave back is not theirs any more (older API still sent it).
  mine:    () => api<{ profile: { name: string; unitNumber?: number | string | null }; data: MyPickup[] }>('/api/me/pickups') // Nov 3 Yakov: + unit #
    .then((r) => ({ ...r, data: (r.data ?? []).filter((p) => !['declined', 'cancelled'].includes(String(p.assignment_status ?? ''))) })),
  history: () => api<{ profile: { name: string }; stats: HistoryStats; data: any[] }>('/api/me/history'),
  // Client Aug 18: mobile-app usage tracking. Native app calls this on
  // launch + on foreground so the office can see who actually opens the app.
  ping:    (platform?: string, version?: string, versionCode?: number) =>
    api<{ data: { ok: true } }>('/api/me/ping', { method: 'POST', body: JSON.stringify({ platform, version, versionCode }) }),
  claim:   (id: number) => api(`/api/me/open-pickups/${id}/claim`, { method: 'POST' }),
  signup:  (id: number) => api<{ data: { pickupInstanceId: number; slot: number } }>(`/api/me/pickups/${id}/signup`, { method: 'POST' }),
  release: (id: number) => api(`/api/me/pickups/${id}/signup`, { method: 'DELETE' }),
  accept:  (assignmentId: number) => api(`/api/me/pickups/${assignmentId}/respond`, { method: 'POST', body: JSON.stringify({ action: 'accept' }) }),
  decline: (assignmentId: number) => api(`/api/me/pickups/${assignmentId}/respond`, { method: 'POST', body: JSON.stringify({ action: 'decline' }) }),
  start:   (assignmentId: number) => api(`/api/me/pickups/${assignmentId}/start`, { method: 'POST' }),
  // C4 Aug 13 — new intermediate state. "pickUp" advances to status='picked_up'
  // (driver has the food); "complete" is now the "Mark delivered" step and
  // captures qty/notes/photo when the food reaches Zeh L'Zeh.
  pickUp:  (assignmentId: number) => api(`/api/me/pickups/${assignmentId}/pick-up`, { method: 'POST' }),
  complete: (assignmentId: number, body: { quantity?: string; notes?: string; photoUrl?: string; pickedUpAt?: string }) =>
    api(`/api/me/pickups/${assignmentId}/complete`, { method: 'POST', body: JSON.stringify(body) }),
  messages:    (pickupId: number) => api<{ data: ChatMsg[] }>(`/api/me/pickups/${pickupId}/messages`),
  sendMessage: (pickupId: number, body: string) => api<{ data: ChatMsg }>(`/api/me/pickups/${pickupId}/messages`, { method: 'POST', body: JSON.stringify({ body }) }),
  chatSummary: () => api<{ data: { total: number; byPickup: Array<{ pickupInstanceId: number; lastBody: string; lastAt: string; unread: number }> } }>('/api/me/pickups/chat-summary'),
  saveActivity: (body: { pickupInstanceId?: number; storeId?: number; miles?: number; minutes?: number; notes?: string }) =>
    api<{ data: any }>('/api/me/my-trips', { method: 'POST', body: JSON.stringify(body) }), // Oct 11 client: was /me/activity-log (blocked by a content filter)
  activity:    (scope: 'month' | 'all' = 'all') =>
    api<{ data: ActivityRow[]; stats: ActivityStats }>(`/api/me/my-trips?scope=${scope}`), // Oct 11 client: was /me/activity-log
  availability: () =>
    api<{ data: { isAvailable: boolean; unavailableUntil: string | null } }>('/api/me/availability'),
  setAvailability: (isAvailable: boolean, unavailableUntil?: string | null) =>
    api<{ data: { isAvailable: boolean; unavailableUntil: string | null } }>(
      '/api/me/availability',
      { method: 'PATCH', body: JSON.stringify({ isAvailable, unavailableUntil }) },
    ),
};

// ---------- direct messages (in-app chat between any two users) ----------
export type DMRow  = { id: number; body: string; created_at: string; from_user_id: number; to_user_id: number; read_at: string | null; first_name?: string; last_name?: string };
export type SupplierContact  = { supplier_id: number; name: string; user_id: number | null; first_name: string | null; last_name: string | null; logo_url?: string | null };
export type VolunteerContact = { volunteer_id: number; first_name: string; last_name: string; phone_primary: string | null; user_id: number | null };

export type CrmInteraction = {
  id: number;
  targetType: 'volunteer' | 'supplier';
  targetId: number;
  targetName: string;
  channel: 'call' | 'text' | 'whatsapp' | 'email' | 'in_person' | 'voicemail' | 'other';
  direction: 'inbound' | 'outbound';
  occurredAt: string;
  summary: string | null;
  status: 'new_lead' | 'interested' | 'needs_followup' | 'ready_to_onboard' | 'active' | 'on_hold' | 'not_interested';
  nextFollowupAt: string | null;
  recordedById: number | null;
  recordedByName: string | null;
  spokeWithUserId: number | null;
  spokeWithLabel:  string | null;
  spokeWithName:   string | null;
  createdAt?: string;
};
export type FollowupDay = {
  day: string;
  count: number;
  items: Array<{
    id: number; targetType: 'volunteer' | 'supplier'; targetId: number;
    targetName: string; status: string; channel: string; time: string;
  }>;
};

export const crm = {
  interactions: (params: { targetType?: string; targetId?: number; status?: string; from?: string; to?: string; dueOnly?: boolean; limit?: number } = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '') q.set(k, String(v)); });
    return api<{ data: CrmInteraction[] }>(`/api/crm/interactions${q.toString() ? '?' + q : ''}`);
  },
  followups: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to)   q.set('to',   to);
    return api<{ data: FollowupDay[] }>(`/api/crm/followups${q.toString() ? '?' + q : ''}`);
  },
  create: (body: Partial<CrmInteraction> & { targetType: string; targetId: number; channel: string }) =>
    api<{ data: CrmInteraction }>('/api/crm/interactions', { method: 'POST', body: JSON.stringify(body) }),
  patch:  (id: number, body: Partial<CrmInteraction>) =>
    api<{ data: CrmInteraction }>(`/api/crm/interactions/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: number) =>
    api(`/api/crm/interactions/${id}`, { method: 'DELETE' }),
};

// Global portal search (volunteers + suppliers + neighborhoods + pickups).
export type SearchResults = {
  volunteers:    Array<{ id: number; firstName: string; lastName: string; phone: string | null; area: string | null; unitNumber: number | null }>;
  suppliers:     Array<{ id: number; name: string; type: string | null; city: string | null }>;
  steadyPickups: Array<{ id: number; name: string | null }>;
  neighborhoods: Array<{ id: number; name: string; slug: string }>;
  pickups:       Array<{ id: number; scheduledDate: string; scheduledTime: string; status: string; supplier: string | null; food: string | null; notes: string | null }>;
};
export const search = {
  all: (q: string) => api<{ data: SearchResults }>(`/api/search?q=${encodeURIComponent(q)}`),
};

// Office SMS notification routing: per-event, per-phone toggleable list.
export type OnCallWindow = { dow: number; start: string; end: string };
export type NotificationPref = {
  id: number; eventType: string; phone: string; enabled: boolean;
  label: string | null;
  onCallOnly?: boolean;
  onCallSchedule?: OnCallWindow[];
  createdAt?: string; updatedAt?: string;
};
export type NotificationEvent = { key: string; label: string };

export const notificationPrefs = {
  list:   () => api<{ data: NotificationPref[]; events: NotificationEvent[] }>('/api/notification-prefs'),
  upsert: (body: { eventType: string; phone: string; enabled?: boolean; label?: string | null; onCallOnly?: boolean; onCallSchedule?: OnCallWindow[] }) =>
    api<{ data: NotificationPref }>('/api/notification-prefs', { method: 'POST', body: JSON.stringify(body) }),
  patch:  (id: number, body: { enabled?: boolean; label?: string | null; onCallOnly?: boolean; onCallSchedule?: OnCallWindow[] }) =>
    api<{ data: NotificationPref }>(`/api/notification-prefs/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: number) => api(`/api/notification-prefs/${id}`, { method: 'DELETE' }),
};

// Fork M · client Aug 6 — Dispatcher SMS access. Thin wrapper over the
// sms_inbound event in sms_notification_prefs. Anyone in this list receives
// driver-reply notifications AND can *NN a driver to reply privately.
export type SmsDispatcher = {
  id: number;
  phone: string;
  phone_last10: string;
  label: string | null;
  enabled: boolean;
  created_at: string;
  matched_volunteer: { id: number; name: string; unit_number: number | null } | null;
};
export const smsDispatchers = {
  list:   () => api<{ data: SmsDispatcher[] }>('/api/sms-dispatchers'),
  add:    (body: { phone: string; label?: string | null }) =>
    api<{ data: SmsDispatcher }>('/api/sms-dispatchers', { method: 'POST', body: JSON.stringify(body) }),
  remove: (phone: string) => api(`/api/sms-dispatchers/${encodeURIComponent(phone)}`, { method: 'DELETE' }),
};

// Fork R · Aug 7 — Dispatcher management page: staff-role roster joined with
// phone, SMS-inbound access flag, last-seen, and recent SMS activity counts.
export type AdminDispatcher = {
  id: number; email: string | null; firstName: string; lastName: string;
  role: 'admin' | 'coordinator' | 'staff' | 'dispatcher';
  phone: string | null; phoneLast10: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  smsDispatcher: boolean;
  inLast7: number; outLast7: number;
};
export const adminDispatchers = {
  list: () => api<{ data: AdminDispatcher[] }>('/api/admin/dispatchers'),
};

// ---------------------------------------------------------------------------
// Dispatcher roster (client Aug 20 overhaul).
// Person-first model: is_dispatcher flag on zlz.volunteers, independent of
// any shift. Roster split into On Deck (no current+upcoming shift) vs
// Assigned (currentShift OR nextShift within 24h). Assignment itself is
// still created in the existing Shifts UI — nothing new here.
export type DispatcherShiftInfo = {
  id: number;
  startsAt: string;
  endsAt: string;
  notes: string | null;
  signedInAt?: string | null;
  isRecurring?: boolean;
};
export type DispatcherRosterRow = {
  id: number;
  firstName: string;
  lastName: string;
  phone: string | null;
  unitNumber: number | null;
  email: string | null;
  userId: number | null;
  /** Oct 5: their portal login (separate from a volunteer-app login). */
  portalLogin?: any | null;
  currentShift: DispatcherShiftInfo | null;
  nextShift: DispatcherShiftInfo | null;
  /** Nov 5 client: has an active dispatcher / office login (On Deck needs it). */
  canDispatch?: boolean;
};
export type DispatcherCandidate = {
  id: number;
  firstName: string;
  lastName: string;
  phone: string | null;
  unitNumber: number | null;
  email: string | null;
};
export const dispatchers = {
  list: () => api<{ data: DispatcherRosterRow[] }>('/api/dispatchers'),
  candidates: (q: string) =>
    api<{ data: DispatcherCandidate[] }>(
      `/api/dispatchers/candidates${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  add:    (volunteerId: number) =>
    api<{ data: { id: number; isDispatcher: boolean; firstName: string; lastName: string } }>(
      '/api/dispatchers', { method: 'POST', body: JSON.stringify({ volunteerId }) },
    ),
  remove: (volunteerId: number) =>
    api<{ data: { id: number; isDispatcher: boolean } }>(
      `/api/dispatchers/${volunteerId}`, { method: 'DELETE' },
    ),
};

// Staff users for the "Spoke with" dropdown in CRM Log Interaction.
export type StaffUser = { id: number; name: string; role: string; email: string | null };
export const staffUsers = {
  list: () => api<{ data: StaffUser[] }>('/api/staff-users'),
};

// Admin/staff user management
export type AdminUser = {
  id: number; email: string; phone: string | null;
  role: 'admin' | 'coordinator' | 'staff' | 'dispatcher';
  firstName: string; lastName: string;
  isActive: boolean;
  lastLoginAt: string | null; createdAt?: string;
};
export const adminUsers = {
  list:   () => api<{ data: AdminUser[] }>('/api/admin-users'),
  create: (body: { username: string; password: string; firstName?: string; lastName?: string; role?: 'admin' | 'coordinator' | 'staff' | 'dispatcher' }) =>
    api<{ data: AdminUser }>('/api/admin-users', { method: 'POST', body: JSON.stringify(body) }),
  patch:  (id: number, body: { role?: string; isActive?: boolean }) =>
    api<{ data: AdminUser }>(`/api/admin-users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: number) => api(`/api/admin-users/${id}`, { method: 'DELETE' }),
};
// Nov 22 client: which office logins get a TEXT copy of App chat messages to the office (default: none).
export const officeChatTexts = {
  get: () => api<{ data: { userIds: number[] } }>('/api/admin/office-chat-texts'),
  set: (userId: number, on: boolean) => api<{ data: { userIds: number[] } }>('/api/admin/office-chat-texts', { method: 'PUT', body: JSON.stringify({ userId, on }) }),
};

// Volunteer self-profile
// C9 Aug 14 — notifChannel + quietDays + vacation range added.
export type VolunteerSelfProfile = {
  id: number;
  firstName: string; lastName: string;
  phonePrimary: string | null; email: string | null;
  // Oct 14 client: all the driver's numbers (read) / the phone list editor (save).
  phones?: { numbers: Array<{ phone: string; label: string | null; call?: boolean; text?: boolean }>; callAt: string | null; textTo: string | null }
        | { numbers: Array<{ phone: string; label: string | null }>; callAt: string | null; textTo: string | null } | null;
  homeAddress: string | null; locationArea: string | null;
  vehicleType: string | null; vehicleCapacity: string | null;
  refrigeratedHandling: string | null;
  prefersWhatsapp: boolean; smsOptIn: boolean;
  isAvailable: boolean;
  notifChannel: 'app' | 'sms' | 'both' | 'none';
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  quietDays: number;
  vacationFrom: string | null;
  vacationUntil: string | null;
  deleteRequestedAt?: string | null; // Oct 25 client: when "Request to delete my account" was last sent
};
// Oct 14 client: driver app Settings + My application (apps/api/src/routes/me-settings.ts).
// channel = "How should we reach you about pickups?" (Text / WhatsApp / Both / App only / Nothing).
export type ReachChoice = 'text' | 'whatsapp' | 'both' | 'app' | 'none';
// Oct 28 client: 📱 App notifications / 🟢 WhatsApp / 💬 Text message ticks — any mix, or none.
export type AlertChoices = { app: boolean; whatsapp: boolean; text: boolean };
export type DriverSettings = {
  pushReminders?: boolean; // Nov 16 client: app push also for the office's reminders
  waBackupText?: boolean; // Dec 22 client: "If WhatsApp isn't working, text me instead" (ON unless turned off)
  channel: ReachChoice; notifChannel: string; contactChannel: string; smsOptIn: boolean; whatsappReady: boolean;
  alerts?: AlertChoices; // Oct 28 client (an older API leaves it out: derived from notifChannel / contactChannel)
  isAvailable: boolean; unavailableUntil: string | null; vacationFrom: string | null; vacationUntil: string | null;
  quietDays: number; quietWindows: Array<{ start: string; end: string; days?: number }>; // Oct 14 client: + days (bit 0 = Sunday)
  texting: { texting: string; quiet: string | null; days: string | null; away: string | null; check: boolean; quietMinutes: number };
  steadyReminders: boolean; hasSteady: boolean;
  steadyReminderBy?: 'text' | 'push' | 'both'; // Dec 23 client: Steady pickup reminder by Text / App notification / Both
  waConfirm?: WaConfirmInfo; // Oct 30 client: confirm WhatsApp
};
// Oct 30 client: confirm WhatsApp — confirmed = he wrote to us on WhatsApp, or our last WhatsApp went through.
export type WaConfirmInfo = { chose: boolean; confirmed: boolean; state: 'working' | 'waiting' | 'failed' | null; askedAt: string | null; asks: number; link: string };
export type DriverSettingsPatch = Partial<{
  channel: ReachChoice; alerts: AlertChoices; quietWindows: Array<{ start: string; end: string; days?: number }>; quietDays: number;
  vacationFrom: string | null; vacationUntil: string | null; steadyReminders: boolean; smsOptIn: boolean;
}>;
export type MyApplicationData = { answers: Record<string, any>; hasApplication: boolean; receivedAt: string | null; updatedAt: string | null; changed?: string[] };
export const driverSettings = {
  get:  () => api<{ data: DriverSettings }>('/api/me/settings'),
  save: (body: DriverSettingsPatch) => api<{ data: DriverSettings }>('/api/me/settings', { method: 'PUT', body: JSON.stringify(body) }),
  application:     () => api<{ data: MyApplicationData }>('/api/me/application'),
  saveApplication: (body: Record<string, unknown>) => api<{ data: MyApplicationData }>('/api/me/application', { method: 'PUT', body: JSON.stringify(body) }),
};

export const volunteerSelf = {
  get:   () => api<{ data: VolunteerSelfProfile }>('/api/me/volunteer-profile'),
  patch: (body: Partial<VolunteerSelfProfile>) =>
    api<{ data: { id: number; first_name: string } }>('/api/me/volunteer-profile', { method: 'PATCH', body: JSON.stringify(body) }),
};

// Apple 2.1 (Aug 14) — in-app "Delete my account" flow required for App Store.
// Scrubs PII from volunteer/supplier row + anonymizes users row. Not recoverable.
export const account = {
  delete: () => api<{ data: { deleted: true } }>('/api/me/account', { method: 'DELETE' }),
  // Oct 25 client: drivers only ask the office (nothing is deleted); DELETE above refuses driver logins.
  requestDelete: () => api<{ data: { requestedAt: string; already?: boolean } }>('/api/me/account/delete-request', { method: 'POST' }),
};

// Supplier self-profile
// C10 Aug 13 — DayHours + WeekHours describe the structured 7-day schedule.
// null means "closed that day"; open/close are "HH:MM".
export type DayHours = { open: string; close: string } | null;
export type WeekHours = Partial<Record<'sun'|'mon'|'tue'|'wed'|'thu'|'fri'|'sat', DayHours>>;

export type SupplierSelfProfile = {
  id: number; name: string; addressLine1: string | null; city: string | null;
  state: string | null; zip: string | null;
  contactName: string | null; contactPhone: string | null; contactEmail: string | null;
  pickupInstructions: string | null; preferredPickupWindow: string | null;
  contactHours: string | null; typicalDonation: string | null; holidaySchedule: string | null;
  kosherCertification: string | null; logoUrl: string | null;
  entrancePhotoUrl: string | null;
  neighborhoodId?: number | null;
  // C10 Aug 13 — structured store hours + notification prefs.
  storeHours?: WeekHours | null;
  contactHoursStructured?: WeekHours | null;
  notifChannel?: 'app' | 'sms' | 'both' | 'none';
  notifWindow?: 'anytime' | 'store_hours' | 'custom';
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  quietDays?: number;   // bitmask; bit 0=Sun … bit 6=Sat
  awayFrom?: string | null;
  awayUntil?: string | null;
};
export const supplierSelf = {
  get:   () => api<{ data: SupplierSelfProfile }>('/api/me/supplier-profile'),
  patch: (body: Partial<SupplierSelfProfile>) =>
    api<{ data: { id: number; name: string } }>('/api/me/supplier-profile', { method: 'PATCH', body: JSON.stringify(body) }),
};

export const auth = {
  changePassword: (currentPassword: string, newPassword: string) =>
    api<{ data: { ok: boolean } }>('/api/me/change-password',
      { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }),
};

export const dm = {
  messages: (userId: number) => api<{ data: DMRow[] }>(`/api/me/dm/${userId}`),
  send:     (userId: number, body: string) => api<{ data: DMRow }>(`/api/me/dm/${userId}`, { method: 'POST', body: JSON.stringify({ body }) }),
  suppliers:  () => api<{ data: SupplierContact[] }>('/api/me/dm/contacts?kind=supplier&logo=url'), // Oct 11 client: speed — logo links, not inline images
  volunteers: () => api<{ data: VolunteerContact[] }>('/api/me/dm/contacts?kind=volunteer'),
  office:     () => api<{ data: Array<{ user_id: number; first_name: string; last_name: string; role: string; name: string }> }>('/api/me/dm/contacts?kind=office'),
  unread:     () => api<{ data: { total: number; byPeer: Array<{ peerUserId: number; unread: number }> } }>('/api/me/dm/unread'),
  threads:    () => api<{ data: { total: number; threads: Array<{ peerUserId: number; lastBody: string; lastAt: string; lastFromMe: boolean; unread: number }> } }>('/api/me/dm/threads'),
};

export type VolunteerLocationRow = {
  id: number; first_name: string; last_name: string; phone_primary: string | null;
  location_area: string | null; lat: string; lng: string; accuracy_m: string | null; reported_at: string;
};

export const location = {
  reportMine: (body: { lat: number; lng: number; accuracy?: number }) =>
    api<{ data: { ok: boolean } }>('/api/me/location', { method: 'POST', body: JSON.stringify(body) }),
  driverLocations: () => api<{ data: VolunteerLocationRow[] }>('/api/volunteers/locations'),
};

// admin / coordinator views — list of pickup_instances by date range
export type AdminPickup = {
  id: number; scheduled_date: string; scheduled_time: string; status: string;
  suppliers: string | null; supplier_address: string | null;
  supplier_contact_name: string | null; supplier_contact_phone: string | null;
  notes: string | null; food_description: string | null; volunteers: string | null;
  slots_capacity: number;
};
// CRUD helpers for the coordinator portal — Suppliers, Volunteers, Steady
// Pickups, Sign-Ins, Options. All staff-only (the API hooks enforce that).
export const adminCRUD = {
  // Suppliers
  createSupplier: (body: any) => api<{ data: any }>('/api/suppliers', { method: 'POST', body: JSON.stringify(body) }),
  patchSupplier:  (id: number, body: any) => api<{ data: any }>(`/api/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSupplier: (id: number) => api(`/api/suppliers/${id}`, { method: 'DELETE' }),

  // Volunteers
  createVolunteer: (body: any) => api<{ data: any }>('/api/volunteers', { method: 'POST', body: JSON.stringify(body) }),
  patchVolunteer:  (id: number, body: any) => api<{ data: any }>(`/api/volunteers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteVolunteer: (id: number) => api(`/api/volunteers/${id}`, { method: 'DELETE' }),
  // §3 — application follow-up status + CSV export of full intake payloads.
  setApplicationStatus: (id: number, status: 'new' | 'contacted' | 'approved' | 'assigned') =>
    api<{ data: any }>(`/api/volunteers/${id}/application-status`,
      { method: 'PATCH', body: JSON.stringify({ status }) }),
  exportVolunteers: async (body: { ids: number[] | 'all'; applicationStatus?: string; search?: string; format?: 'txt' | 'xlsx' }) => {
    const token = getToken();
    const res = await fetch(API_BASE.replace(/\/$/, '') + '/api/volunteers/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`export failed: ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ext = body.format === 'xlsx' ? 'xlsx' : 'txt';
    a.download = `volunteers-${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  // Steady pickups
  steady:        () => api<{ data: any[] }>('/api/steady-pickups'),
  createSteady:  (body: any) => api<{ data: any }>('/api/steady-pickups', { method: 'POST', body: JSON.stringify(body) }),
  patchSteady:   (id: number, body: any) => api<{ data: any }>(`/api/steady-pickups/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSteady:  (id: number) => api(`/api/steady-pickups/${id}`, { method: 'DELETE' }),
  // Consolidated brief #2 (Aug 18): dedicated status toggle. Materializer
  // only generates instances when template_status='active'.
  setSteadyStatus: (id: number, status: 'active' | 'paused' | 'inactive') =>
    api<{ data: { id: number; template_status: string; is_active: boolean } }>(
      `/api/steady-pickups/${id}/status`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    ),
  // Consolidated brief #13 (Aug 18): weekly recruiting/coverage grid data.
  steadyWeeklyCoverage: () =>
    api<{ data: Array<{
      steady_pickup_id: number; name: string; pickup_time: string | null;
      template_status: string; day_of_week: number; suppliers: string | null;
      flat_driver_ids: number[]; today_dow_drivers: number[];
      future_count: number; ending_soon_count: number; this_week_signups: number;
      pickup_type?: string | null; driver_names?: string[] | null; // Oct 23 client: steady calendar
      candle?: import('./candle-time').CandleInfo | null; // Oct 23 client: Friday time from candle lighting
      coverage_status: 'committed'|'ending_soon'|'future_scheduled'|'temporarily_covered'|'needs_steady_driver'|'paused';
    }> }>('/api/weekly-coverage'),

  // Steady default drivers — per-day-of-week auto-assign (Fork J · Aug 4).
  // See steady-pickup-default-drivers table + steady-materializer for how
  // these get pre-inserted into pickup_instance_volunteers on materialize.
  steadyDefaultDrivers: {
    // Consolidated brief #3 (Aug 18): each per-day assignment carries an
    // optional effective_from / effective_to window; the materializer picks
    // whichever row covers the instance's scheduled_date.
    list:    (steadyId: number) =>
      api<{ data: Array<{ default_driver_id: number; day_of_week: number; volunteer_id: number; effective_from: string | null; effective_to: string | null; first_name: string; last_name: string; unit_number: number | null }> }>(`/api/steady-pickups/${steadyId}/default-drivers`),
    replace: (steadyId: number, assignments: Array<{ dayOfWeek: number; volunteerId: number; effectiveFrom?: string | null; effectiveTo?: string | null }>) =>
      api<{ data: { ok: boolean; count: number } }>(`/api/steady-pickups/${steadyId}/default-drivers`,
        { method: 'PUT', body: JSON.stringify({ assignments }) }),
  },

  // Consolidated brief #10 (Aug 18): recommended drivers are suggestions the
  // dispatcher can reach for when coverage is needed. Distinct from
  // steady_pickup_default_drivers (auto-assigned) — no materializer wiring.
  steadyRecommendedDrivers: {
    list: (steadyId: number) =>
      api<{ data: Array<{ recommendation_id: number; volunteer_id: number; note: string | null; first_name: string; last_name: string; unit_number: number | null; phone_primary: string | null }> }>(`/api/steady-pickups/${steadyId}/recommended-drivers`),
    replace: (steadyId: number, volunteerIds: number[]) =>
      api<{ data: { ok: boolean; count: number } }>(`/api/steady-pickups/${steadyId}/recommended-drivers`,
        { method: 'PUT', body: JSON.stringify({ volunteerIds }) }),
  },

  // Office sign-ins
  signins:       () => api<{ data: any[] }>('/api/office-signins'),
  createSignin:  (body: any) => api<{ data: any }>('/api/office-signins', { method: 'POST', body: JSON.stringify(body) }),

  // Kiosk activity — recent office_dropoffs (the real kiosk sign-ins), with
  // aggregated line items per row. Distinct from the /office-signins legacy
  // manual sheet. Auto-refreshed on the admin "Kiosk Activity" tab.
  kioskActivity: (days = 30, limit = 200) => api<{
    data: Array<{
      id: number; volunteer_id: number | null; volunteer_name: string; unit_number: string | null;
      started_at: string; completed_at: string | null; notes: string | null; time_issues: string | null;
      v_first: string | null; v_last: string | null; v_unit: number | null;
      line_count: number; supplier_count: number; item_qty_total: number;
      lines: Array<{
        id: number; category: string; description: string; quantity: number; unit: string;
        labels_printed_at: string | null; supplier_id: number | null; supplier_name: string | null;
        pickup_instance_id: number | null;
      }>;
    }>;
    summary: { today: number; past_7d: number; past_30d: number; total: number };
  }>(`/api/dropoff/log?days=${days}&limit=${limit}`),

  // Sep 8 client (#B3/#B4): driver activity — auto-computed status per
  // volunteer using verified events only (completed pickup or matched
  // kiosk sign-in). Accepting alone does NOT count as verified. Buckets:
  //   'active' | 'needs_followup' | 'inactive' | 'never_started'
  //   | 'accepted_not_verified' | 'data_mismatch'
  driverActivity: () => api<{
    data: Array<{
      id: number; firstName: string; lastName: string; unitNumber: number | null;
      volunteerStatus: string | null; volunteerActive: boolean;
      activityStatus: 'active' | 'needs_followup' | 'inactive' | 'never_started' | 'accepted_not_verified' | 'data_mismatch';
      smsOptIn: boolean; wantsSteady: boolean;
      acceptedCount: number; completedCount: number; assignedPendingCount: number;
      kioskCount: number; matchedKioskCount: number;
      lastAcceptedAt: string | null; lastCompletedAt: string | null;
      lastMatchedKioskAt: string | null; lastVerifiedAt: string | null;
    }>;
    summary: Record<string, number>;
    thresholds: { active: number; followup: number };
  }>('/api/reports/driver-stats'),
  activityThresholds: () => api<{ data: { active: number; followup: number } }>('/api/settings/driver-thresholds'),
  setActivityThresholds: (body: { active: number; followup: number }) =>
    api<{ data: { active: number; followup: number } }>('/api/settings/driver-thresholds', { method: 'POST', body: JSON.stringify(body) }),

  // App usage report — every volunteer's last-app-open + count + freshness bucket.
  // Server bucket values: 'today' | 'week' | 'month' | 'stale' | 'never'.
  appUsage:      () => api<{ data: AppUsageRow[];
    summary?: { drivers: number; usedThisWeek: number; oldVersion: number; neverOpened: number; notIn14Days: number };
    store?: { code: number; name: string };
    latest?: { android: { name: string; code: number | null } | null; ios: { name: string; code: number | null } | null } }>('/api/reports/app-usage'),
  // Oct 29 client: App usage -> "Remind old versions to update" (office only; never sends on dev).
  updateReminder: () => api<{ data: UpdateReminderView }>('/api/admin/update-reminder'),
  sendUpdateReminder: (title: string, body: string) => api<{ data: { sent: number; devices: number; message?: string; view: UpdateReminderView } }>(
    '/api/admin/update-reminder/send', { method: 'POST', body: JSON.stringify({ title, body }) }),   // Oct 14 client: the office filter blocks URLs with "activity" (page was empty)

  // Options (statuses, types, urgency levels)
  options:        (category?: string) => api<{ data: any[] }>(`/api/options${category ? `?category=${encodeURIComponent(category)}` : ''}`),
  createOption:   (body: any) => api<{ data: any }>('/api/options', { method: 'POST', body: JSON.stringify(body) }),
  patchOption:    (id: number, body: any) => api<{ data: any }>(`/api/options/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteOption:   (id: number) => api(`/api/options/${id}`, { method: 'DELETE' }),

  // Gifts ledger
  gifts:        (q: { recipientType?: 'volunteer' | 'supplier'; recipientId?: number } = {}) => {
    const qs = new URLSearchParams();
    if (q.recipientType) qs.set('recipientType', q.recipientType);
    if (q.recipientId)   qs.set('recipientId',   String(q.recipientId));
    return api<{ data: any[] }>(`/api/gifts${qs.toString() ? `?${qs}` : ''}`);
  },
  createGift:   (body: any) => api<{ data: any }>('/api/gifts', { method: 'POST', body: JSON.stringify(body) }),
  patchGift:    (id: number, body: any) => api<{ data: any }>(`/api/gifts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteGift:   (id: number) => api(`/api/gifts/${id}`, { method: 'DELETE' }),

  // Quick-add one-time pickup
  createPickup: (body: any) => api<{ data: any; autoBroadcast?: any }>('/api/pickup-instances', { method: 'POST', body: JSON.stringify(body) }),
  patchPickup:  (id: number, body: any) => api<{ data: any }>(`/api/pickup-instances/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deletePickup: (id: number) => api(`/api/pickup-instances/${id}`, { method: 'DELETE' }),

  // Provision / reset the volunteer or supplier portal-app login. Username can
  // be an email or a phone (the backend normalizes); password is bcrypt-hashed
  // server-side. Used by the SupplierForm / VolunteerForm "Account login"
  // section.
  setVolunteerLogin: (id: number, body: { username: string; password: string }) =>
    api<{ data: { userId: number; username: string } }>(`/api/volunteers/${id}/login`,
      { method: 'POST', body: JSON.stringify(body) }),
  setSupplierLogin:  (id: number, body: { username: string; password: string }) =>
    api<{ data: { userId: number; username: string } }>(`/api/suppliers/${id}/login`,
      { method: 'POST', body: JSON.stringify(body) }),

  // Driver assignments — add a SECOND driver (POST), remove a specific one
  // (DELETE), or replace ALL drivers via PATCH volunteerId (in admin.pickups).
  addPickupDriver:    (piId: number, volunteerId: number) =>
    api(`/api/pickup-instances/${piId}/volunteers`, { method: 'POST', body: JSON.stringify({ volunteerId }) }),
  removePickupDriver: (piId: number, volunteerId: number) =>
    api(`/api/pickup-instances/${piId}/volunteers/${volunteerId}`, { method: 'DELETE' }),

  // Neighborhoods (Wesley Hills, Pomona, Monsey Center, …) + coverage report
  neighborhoods: () => api<{ data: Neighborhood[] }>('/api/neighborhoods'),
  coverage:      () => api<CoverageResponse>('/api/neighborhoods/coverage'),
  createNeighborhood: (body: { name: string; sortOrder?: number }) =>
    api<{ data: Neighborhood }>('/api/neighborhoods', { method: 'POST', body: JSON.stringify(body) }),
  patchNeighborhood:  (id: number, body: Partial<Neighborhood>) =>
    api<{ data: Neighborhood }>(`/api/neighborhoods/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteNeighborhood: (id: number) => api(`/api/neighborhoods/${id}`, { method: 'DELETE' }),
};

// xyz122 test-mode: read the last 20 simulated (isTest=true) broadcasts.
export type TestBroadcastRow = {
  id: number; pickup_instance_id: number | null;
  body: string; would_have_gone_to: number; created_at: string;
  ref_number: string | null; donor_name: string | null; pickup_address: string | null;
};
export const testBroadcasts = {
  list: () => api<{ data: TestBroadcastRow[] }>('/api/admin/test-broadcasts'),
};

export type Neighborhood = {
  id: number; name: string; slug: string; sortOrder: number;
  status: 'active' | 'archived'; createdAt?: string;
};
// Oct 30 client (Coverage map): per area the drivers who cover it (office pick, else
// their application answers) + its stores. color: 0 drivers red, 1–2 orange, 3+ green.
export type CoverageDriver = { id: number; name: string; unit: number | null; phone: string | null; lastActive: string | null; from: 'office' | 'application' | 'none' };
export type CoverageStore = { id: number; name: string; address: string | null; lat: number | null; lng: number | null; nextPickup: string | null; usualDrivers: string[]; areaId: number | null; areaName: string | null };
export type NeighborhoodCoverage = {
  id: number; name: string; slug: string | null; sortOrder: number | null;
  supplierCount: number; volunteerCount: number;
  coverage: 'none' | 'low' | 'good'; color: 'red' | 'orange' | 'green';
  center: [number, number] | null;
  drivers: CoverageDriver[]; stores: CoverageStore[];
};
export type CoverageResponse = {
  data: NeighborhoodCoverage[];
  unmatched: Array<{ id: number; name: string; unit: number | null; answers: string[] }>;
  storesWithoutArea: CoverageStore[];
  totals: { drivers: number; driversWithAreas: number; fromApplication: number; fromOffice: number; stores: number };
};

export type NotificationType = {
  id: number; name: string; description: string | null;
  defaultTitle: string; defaultBody: string;
  audienceType: 'all_drivers' | 'all_stores' | 'all_users' | 'specific_user';
  active: boolean; createdAt: string;
};

export const broadcast = {
  listTypes: () => api<{ data: NotificationType[] }>(`/api/admin/notification-types`),
  createType: (body: Omit<NotificationType, 'id' | 'active' | 'createdAt'> & { active?: boolean }) =>
    api(`/api/admin/notification-types`, { method: 'POST', body: JSON.stringify(body) }),
  updateType: (id: number, patch: Partial<Omit<NotificationType, 'id' | 'createdAt'>>) =>
    api(`/api/admin/notification-types/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteType: (id: number) => api(`/api/admin/notification-types/${id}`, { method: 'DELETE' }),
  send: (body: {
    notificationTypeId?: number | null;
    title: string; body: string;
    audienceType: 'all_drivers' | 'all_stores' | 'all_users' | 'specific_user';
    targetUserId?: number | null;
  }) => api<{ data: { sent: number; audience: string } }>(`/api/admin/broadcast`, { method: 'POST', body: JSON.stringify(body) }),
  pickupSms: (body: { pickupIds: number[]; volunteerIds: number[]; extraNote?: string | null }) =>
    api<{ data: { sent: number; failed: number; skipped: number; attempted: number; preview: string } }>(
      `/api/sms/pickup-broadcast`, { method: 'POST', body: JSON.stringify(body) }),
  // §5 — office SMS composer. "Pickup SMS" uses pickup-broadcast (§2 codes);
  // "Other SMS" uses plain /sms/broadcast. `sendAllOpen` fires the one-shot
  // "here are today's open pickups" list (§2.5).
  // Nov 9 client: + sendHow ("How should this go out?") and the counts for the Send box.
  smsBroadcast: (body: { body: string; volunteerIds?: number[]; sendHow?: { how: 'each' | 'text' | 'whatsapp'; app: boolean }; kind?: 'pickup' | 'other' | 'store'; overrideQuiet?: boolean; includeHeld?: boolean; skipIds?: number[] }) =>
    api<{ data: { sent: number; failed: number; attempted: number } }>(
      `/api/sms/broadcast`, { method: 'POST', body: JSON.stringify(body) }),
  // Dec 21 client (#5): hand-picked drivers who normally don't get pickup texts right now (ask "include them?").
  pickCheck: (volunteerIds: number[]) =>
    api<{ data: { held: Array<{ id: number; name: string; reason: string }>; blocked: Array<{ id: number; name: string; reason: string }> } }>(
      `/api/sms/broadcast/pick-check`, { method: 'POST', body: JSON.stringify({ volunteerIds }) }),
  smsBroadcastPlan: (volunteerIds?: number[], ignoreQuiet?: boolean) =>
    api<{ data: import('./send-how').SendPlan }>(
      `/api/sms/broadcast/plan`, { method: 'POST', body: JSON.stringify({ ...(volunteerIds ? { volunteerIds } : {}), ...(ignoreQuiet ? { ignoreQuiet: true } : {}) }) }),
  sendAllOpen: (body: { volunteerIds?: number[] }) =>
    api<{ data: { sent: number; failed: number; attempted: number; openPickups: number; preview?: string; note?: string } }>(
      `/api/sms/send-all-open`, { method: 'POST', body: JSON.stringify(body) }),
  // §5.2 — templates + scheduled sends.
  listTemplates: () => api<{ data: Array<{ id: number; name: string; body: string; message_type: 'pickup' | 'other'; created_at: string }> }>('/api/sms/templates'),
  createTemplate: (body: { name: string; body: string; messageType: 'pickup' | 'other' }) =>
    api<{ data: any }>('/api/sms/templates', { method: 'POST', body: JSON.stringify(body) }),
  deleteTemplate: (id: number) => api(`/api/sms/templates/${id}`, { method: 'DELETE' }),
  listScheduled: () => api<{ data: Array<{ id: number; body: string; volunteer_ids: number[] | null; message_type: string; send_at: string; created_at: string }> }>('/api/sms/scheduled'),
  scheduleSms:  (body: { body: string; volunteerIds?: number[]; messageType: 'pickup' | 'other'; sendAt: string; sendHow?: { how: 'each' | 'text' | 'whatsapp'; app: boolean } }) =>
    api<{ data: any }>('/api/sms/scheduled', { method: 'POST', body: JSON.stringify(body) }),
  cancelScheduled: (id: number) => api(`/api/sms/scheduled/${id}`, { method: 'DELETE' }),
  storeBroadcast: (body: { body: string; supplierIds: number[] }) =>
    api<{ data: { sent: number; failed: number; attempted: number } }>(
      `/api/sms/store-broadcast`, { method: 'POST', body: JSON.stringify(body) }),
};

// -------------------------------------------------------------------------
// upsms (Aug 20) — "Upcoming SMS" coordinator controls.
// Wraps the /api/sms/upcoming-drop family + the per-pickup send-now endpoint.
// Every mutating call accepts { dryRun } → the backend returns preview text
// and never sends. Use it to preview the message body before the real send.
// -------------------------------------------------------------------------
export type UpcomingDropKind = 'scheduled' | 'off-cycle' | 'override' | 'cancelled' | 'none';
export type UpcomingDropPickup = {
  id: number;
  ref_number: string | null;
  donor_name: string | null;
  supplier_name: string | null;
  address: string | null;
  time: string | null;
  scheduled_date: string | null;
  already_broadcast: boolean;
};
export type LaterTodayGroup = {
  dropHour: number | null;
  dropLabel: string;
  scheduledFor: string | null;
  pickups: UpcomingDropPickup[];
};
export type UpcomingDropInfo = {
  scheduledFor: string | null;
  kind: UpcomingDropKind;
  reason: string;
  includedPickups: UpcomingDropPickup[];
  // abc890 (Aug 20): rest of TODAY's open pickups the sweeper will drop LATER,
  // grouped by which drop hour they'll go in. Empty groups (pre-seeded for
  // every remaining slot) render so the panel shows "0 trips" placeholders.
  laterTodayPickups: LaterTodayGroup[];
  // abc890: the currently-active drop schedule (NY-local hours), sourced from
  // portal_settings. Panel also re-fetches it separately via dropSchedule.get()
  // to render the "⚙ Drop schedule" section.
  dropHours: number[];
  overrideAt: string | null;
  cancelledUntil: string | null;
  lastScheduledDropAt: string | null;
  dryRunActive: boolean;
};
export const upcomingSms = {
  get: () => api<{ data: UpcomingDropInfo }>(`/api/sms/upcoming-drop`),
  // Oct 20 client: the light count for Send SMS → "Send all currently open pickups (N)" —
  // exactly what sendNow(false) would send right now. Gives up after 10 s.
  sendNowCount: async () => {
    const ctl = new AbortController();
    let late = false;
    const t = setTimeout(() => { late = true; ctl.abort(); }, 10_000);
    try {
      return await api<{ data: { pickups: number; recipients: number; skipped?: string; at: string } }>(
        `/api/sms/upcoming-drop/send-now/count`, { signal: ctl.signal });
    } catch (e) {
      if (late) throw new Error("Couldn't check the open pickups (it took too long).");
      throw e;
    } finally { clearTimeout(t); }
  },
  sendNow: (dryRun = false) =>
    api<{ data: { pickups: number; sent: number; skipped?: string; preview?: string; recipients?: number; dryRun: boolean } }>(
      `/api/sms/upcoming-drop/send-now${dryRun ? '?dryRun=true' : ''}`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  cancelNext: () =>
    api<{ data: { cancelledUntil: string; cancelledSlot: string } }>(
      `/api/sms/upcoming-drop/cancel-next`, { method: 'POST', body: JSON.stringify({}) }),
  uncancel: () =>
    api<{ data: { uncancelled: true } }>(
      `/api/sms/upcoming-drop/uncancel`, { method: 'POST', body: JSON.stringify({}) }),
  reschedule: (newTimeISO: string) =>
    api<{ data: { overrideAt: string } }>(
      `/api/sms/upcoming-drop/reschedule`, { method: 'POST', body: JSON.stringify({ newTime: newTimeISO }) }),
  // Oct 8: needsConfirm + lastSentAt come back when the pickup was already texted;
  // re-send with confirmResend=true (see pickup-send-now.ts).
  pickupSendNow: (id: number, dryRun = false, confirmResend = false) =>
    api<{ data: { id: number; attempted?: number; sent?: number; failed?: number; skipped?: number; code?: number | null; reason?: string; dryRun?: boolean; preview?: string; wouldGoTo?: number; needsConfirm?: boolean; lastSentAt?: string; lastSentTo?: number } }>(
      `/api/sms/pickup/${id}/send-now${dryRun ? '?dryRun=true' : ''}`, { method: 'POST', body: JSON.stringify(confirmResend ? { confirmResend: true } : {}) }),
};

// abc890 (Aug 20) — coordinator-configurable drop hours (NY-local integers,
// 0-23). Backend endpoint validates 0-23, dedupes, sorts asc.
export const dropSchedule = {
  get: () => api<{ data: { hours: number[] } }>(`/api/sms/drop-schedule`),
  put: (hours: number[]) =>
    api<{ data: { hours: number[] } }>(`/api/sms/drop-schedule`, {
      method: 'PUT', body: JSON.stringify({ hours }),
    }),
};

// Aug 21 — Shabbos-safe daily thank-you controls. Backend computes the next
// firing time (Fri 5pm / others 10pm NY); operator can override or clear.
export const nextThankYou = {
  get: () => api<{ data: { scheduledFor: string; isOverride: boolean; override: string | null } }>(`/api/sms/next-thank-you`),
  put: (scheduledForISO: string | null) =>
    api<{ data: { scheduledFor: string; isOverride: boolean; override: string | null } }>(
      `/api/sms/next-thank-you`,
      { method: 'PUT', body: JSON.stringify({ scheduledFor: scheduledForISO }) },
    ),
};
// Shabbos indicator — for the amber "auto SMS paused" banner.
export const shabbosStatus = {
  get: () => api<{ data: { active: boolean; label: string } }>(`/api/sms/shabbos-status`),
};

export const shifts = {
  list: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return api<{ data: any[] }>(`/api/shifts${qs.toString() ? `?${qs}` : ''}`);
  },
  // Two shapes accepted server-side: steady (isSteady:true + dayOfWeek+startTime+endTime)
  // and one-time (isSteady:false + startsAt+endsAt). Steady defaults per client Aug 4.
  create: (body: {
    volunteerId: number;
    notes?: string | null;
    isSteady?: boolean;
    dayOfWeek?: number;
    startTime?: string;
    endTime?: string;
    startsAt?: string;
    endsAt?: string;
  }) => api<{ data: any }>('/api/shifts', { method: 'POST', body: JSON.stringify(body) }),
  action: (id: number, action: 'sign-in' | 'sign-out') =>
    api<{ data: any }>(`/api/shifts/${id}/action`, { method: 'POST', body: JSON.stringify({ action }) }),
  cancel: (id: number) => api(`/api/shifts/${id}`, { method: 'DELETE' }),
  update: (id: number, body: { volunteerId?: number; startsAt?: string; endsAt?: string; notes?: string | null }) =>
    api<{ data: any }>(`/api/shifts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  cancelSeries: (recurringId: number) =>
    api(`/api/recurring-shifts/${recurringId}`, { method: 'DELETE' }),
  listRecurring: () => api<{ data: any[] }>('/api/recurring-shifts'),
};

// batch abc801 Aug 9 — Center Help schedule (packing, stocking, deliveries, cleaning, other).
export type CenterHelpTaskType = 'packing_orders' | 'stocking_shelves' | 'preparing_gifts' | 'sorting_food' | 'cleaning' | 'unloading_food' | 'preparing_deliveries' | 'other'; // Nov 6 Yakov
export const CENTER_HELP_TASK_LABELS: Record<CenterHelpTaskType, string> = {
  packing_orders:       'Packing orders',
  stocking_shelves:     'Scanning & restocking shelves',
  preparing_gifts:      'Preparing gifts',
  sorting_food:         'Sorting incoming food',
  cleaning:             'Cleaning & organizing',
  unloading_food:       'Unloading incoming food',
  preparing_deliveries: 'Preparing deliveries',
  other:                'Other',
};
export type CenterHelpTemplate = {
  id: number; task_type: CenterHelpTaskType; day_of_week: number;
  start_time: string; end_time: string; volunteers_needed: number;
  is_recurring: boolean; notes: string | null; created_at: string;
  volunteer_ids: number[];
};
// Oct 16 client: typed = a person on the center help list who is not a driver (id null, typed_id = their list id).
export type CenterHelpSignup = { id: number | null; first_name: string; last_name: string; unit_number: number | null; phone_primary: string | null; typed?: boolean; typed_id?: number; removed_from_list?: boolean };
export type CenterHelpInstance = {
  id: number; template_id: number | null; task_type: CenterHelpTaskType;
  starts_at: string; ends_at: string; volunteers_needed: number;
  notes: string | null; reminder_sent_at: string | null; cancelled_at: string | null;
  signup_count: number; signups: CenterHelpSignup[];
  is_me?: boolean;
};
export const centerHelp = {
  templates:      () => api<{ data: CenterHelpTemplate[] }>('/api/center-help/templates'),
  createTemplate: (body: { taskType: CenterHelpTaskType; dayOfWeek: number; startTime: string; endTime: string; volunteersNeeded: number; isRecurring: boolean; notes: string | null; volunteerIds: number[] }) =>
    api<{ data: CenterHelpTemplate }>('/api/center-help/templates', { method: 'POST', body: JSON.stringify(body) }),
  patchTemplate:  (id: number, body: Partial<{ taskType: CenterHelpTaskType; dayOfWeek: number; startTime: string; endTime: string; volunteersNeeded: number; isRecurring: boolean; notes: string | null; volunteerIds: number[] }>) =>
    api<{ data: any }>(`/api/center-help/templates/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTemplate: (id: number) => api(`/api/center-help/templates/${id}`, { method: 'DELETE' }),
  instances:      (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to)   qs.set('to',   to);
    return api<{ data: CenterHelpInstance[] }>(`/api/center-help/instances${qs.toString() ? `?${qs}` : ''}`);
  },
  patchInstance:  (id: number, body: Partial<{ volunteersNeeded: number; notes: string | null; startsAt: string; endsAt: string; cancel: boolean; taskType: CenterHelpTaskType }>) =>
    api<{ data: any }>(`/api/center-help/instances/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  assign:         (id: number, volunteerIds: number[], typedIds: number[] = []) =>
    api<{ data: { added: number } }>(`/api/center-help/instances/${id}/assign`, { method: 'POST', body: JSON.stringify({ volunteerIds, typedIds }) }),
  // Oct 16 client: Center Help calendar + Weekly template, same as the dispatcher one.
  unassign:       (id: number, who: { volunteerId: number } | { typedId: number }) =>
    api<{ data: { removed: number } }>(`/api/center-help/instances/${id}/unassign`, { method: 'POST', body: JSON.stringify(who) }),
  cancelDay:      (id: number, scope: 'one' | 'future') =>
    api<{ data: any }>(`/api/center-help/instances/${id}/cancel`, { method: 'POST', body: JSON.stringify({ scope }) }),
  createOne:      (body: { taskType: CenterHelpTaskType; date: string; startTime: string; endTime: string; needed: number; notes: string | null; volunteerIds: number[]; typedIds: number[] }) =>
    api<{ data: any }>('/api/center-help/instances', { method: 'POST', body: JSON.stringify(body) }),
  template:       () => api<{ data: CenterHelpWeekTemplate }>('/api/center-help/template'),
  applyTemplate:  (fromDate: string, rows: CenterHelpApplyRow[]) =>
    api<{ data: Record<string, number> }>('/api/center-help/template/apply', { method: 'POST', body: JSON.stringify({ fromDate, rows }) }),
  signupSelf:     (id: number) =>
    api<{ data: { ok: boolean } }>(`/api/center-help/instances/${id}/signup`, { method: 'POST' }),
  cancelSelf:     (id: number) =>
    api<{ data: { ok: boolean } }>(`/api/center-help/instances/${id}/signup`, { method: 'DELETE' }),
};

// Oct 16 client: Center Help Weekly template (GET /api/center-help/template).
export type CenterHelpTplRow = {
  id: number; taskType: CenterHelpTaskType; dow: number; startTime: string; endTime: string;
  needed: number; notes: string | null; volunteerIds: number[]; typed: Array<{ pid: number; name: string }>;
};
export type CenterHelpWeekTemplate = {
  templates: CenterHelpTplRow[]; people: CenterHelpPersonRow[];
  drivers: Array<{ id: number; name: string; unit: number | null; deleted: boolean }>;
  today: string; maxDay: string;
};
export type CenterHelpApplyRow = {
  templateId: number | null; remove: boolean; taskType: CenterHelpTaskType; dow: number;
  startTime: string; endTime: string; needed: number; notes: string | null; volunteerIds: number[]; typedIds: number[];
};

// Oct 15 client (Yakov): "People willing to help in the center" list, same idea as the
// Dispatcher roster. A driver from the directory, or a typed name (+ phone). Office only.
export type CenterHelpPersonRow = {
  id: number; volunteerId: number | null; name: string; phone: string | null;
  unitNumber: number | null; notes: string | null; addedAt: string;
  source: 'driver' | 'typed'; driverRemoved: boolean;
};
export const centerHelpPeople = {
  list: () => api<{ data: CenterHelpPersonRow[] }>('/api/center-help/people'),
  candidates: (q: string) =>
    api<{ data: DispatcherCandidate[] }>(`/api/center-help/people/candidates${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  add: (body: { volunteerId?: number; name?: string; phone?: string | null; notes?: string | null }) =>
    api<{ data: any }>('/api/center-help/people', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: number, body: { name?: string; phone?: string | null; notes?: string | null }) =>
    api<{ data: any }>(`/api/center-help/people/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: number) => api<{ data: { id: number } }>(`/api/center-help/people/${id}`, { method: 'DELETE' }),
};

export type VolunteerGroup = { id: number; name: string; is_default_broadcast: boolean; member_count: number };
export const volunteerGroups = {
  list:   () => api<{ data: VolunteerGroup[] }>('/api/volunteer-groups'),
  get:    (id: number) => api<{ data: VolunteerGroup & { members: any[] } }>(`/api/volunteer-groups/${id}`),
  create: (body: { name: string; isDefaultBroadcast?: boolean; volunteerIds?: number[] }) =>
    api<{ data: VolunteerGroup }>('/api/volunteer-groups', { method: 'POST', body: JSON.stringify(body) }),
  patch:  (id: number, body: Partial<{ name: string; isDefaultBroadcast: boolean }>) =>
    api<{ data: VolunteerGroup }>(`/api/volunteer-groups/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  addMembers:    (id: number, volunteerIds: number[], sendWelcome = false) =>
    api<{ data: { added: number; welcomed?: number | null; welcomeRequested?: boolean; welcomeSending?: boolean } }>(`/api/volunteer-groups/${id}/members`, { method: 'POST', body: JSON.stringify({ volunteerIds, sendWelcome }) }),
  removeMember:  (id: number, volunteerId: number) =>
    api<{ data: { ok: true } }>(`/api/volunteer-groups/${id}/members/${volunteerId}`, { method: 'DELETE' }),
  remove: (id: number) => api<{ data: { ok: true } }>(`/api/volunteer-groups/${id}`, { method: 'DELETE' }),
};

export const smsInbox = {
  list: () => api<{ data: Array<{ id: number; body: string; created_at: string; from_user_id: number; read_at: string | null; first_name: string; last_name: string; phone: string | null; unit_number: number | null }>; unread: number }>(
    '/api/admin/sms-inbox'),
};

// SMS Threads panel — dispatcher "chat via SMS" view (Aug 3 request).
// Backed by zlz.sms_messages; keyed by the last-10 digits of the phone.
export type SmsThreadRow = {
  phone: string; last_at: string; in_count: string | number; out_count: string | number; total: string | number;
  volunteer_id: string | null; first_name: string | null; last_name: string | null;
  unit_number: number | null; last_body: string | null;
  // Consolidated brief #1 (Aug 18): per-thread unread count for badges.
  unread_in_count?: string | number;
  // Oct 28 client: texts + WhatsApp in one list (withWa) — how the last message / his last reply came.
  last_channel?: MsgChannel; last_in_channel?: MsgChannel | null; wa_count?: string | number;
  phones?: string[];
};
export type MsgChannel = 'text' | 'whatsapp'; // Oct 28 client
export type SmsThreadMessage = {
  id: string | number; direction: 'in' | 'out'; body: string; created_at: string;
  volunteer_id: string | null; sent_by_user_id: string | null; meta: Record<string, any>;
  phone_last10?: string; // Oct 14 client: which of the driver's numbers
  // Oct 28 client (withWa): how it came / went; WhatsApp we sent has a status (queued / sent / failed).
  mkey?: string; channel?: MsgChannel; status?: string | null; error?: string | null;
};
export const smsThreads = {
  // includeAutomated=false (default) → only real conversations (threads with an
  // inbound message); the response `meta.hidden` reports how many automated,
  // outbound-only threads were filtered out.
  // Oct 28 client: withWa → WhatsApp conversations in the same list.
  list: (opts: { includeShop?: boolean; includeAutomated?: boolean; withWa?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (opts.includeShop) qs.set('includeShop', '1');
    if (opts.includeAutomated) qs.set('includeAutomated', '1');
    if (opts.withWa) qs.set('withWa', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<{ data: SmsThreadRow[]; meta?: { total?: number; hidden?: number } }>(
      `/api/sms/threads${suffix}`);
  },
  // Oct 11 client: newest messages first-loaded; `total` = all in the thread; limit for "Show all".
  // Oct 28 client: withWa → his WhatsApp messages too; replyChannel = how he last wrote; waTo = his WhatsApp number.
  get:  (phone: string, opts: { includeShop?: boolean; limit?: number; withWa?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (opts.includeShop) qs.set('includeShop', '1');
    if (opts.limit) qs.set('limit', String(opts.limit));
    if (opts.withWa) qs.set('withWa', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<{ data: { phone: string; contact: any | null; messages: SmsThreadMessage[]; total?: number; numbers?: string[]; textTo?: string;
                         replyChannel?: MsgChannel; waTo?: string } }>( // Oct 14 client: all the driver's numbers
      `/api/sms/threads/${encodeURIComponent(phone)}${suffix}`);
  },
  // Oct 23 client: confirmNight = "Send now anyway" in the late-night prompt (late-night.tsx).
  send: (phone: string, body: string, confirmNight = false) => api<{ data: { sent: number } }>(
    '/api/sms/send-one', { method: 'POST', body: JSON.stringify({ phone, body, ...(confirmNight ? { confirmNight: true } : {}) }) }),
  // Consolidated brief #1 (Aug 18): mark thread + global unread count.
  markRead: (phone: string) => api<{ data: { marked: number } }>(
    `/api/sms/threads/${encodeURIComponent(phone)}/read`, { method: 'POST' }),
  unreadCount: () => api<{ data: { total: number } }>('/api/sms/unread-count'),
};

// Oct 11 client: the old per-device kiosk switch (localStorage) is gone.
// getSecret/clear stay only for the one-time migration in App.tsx and for
// kioskMode.stop(); fetchSecret is used by Settings -> Kiosk (Open/Copy link).
const KIOSK_LS_KEY = 'zlz_kiosk_secret';
export const kioskDevice = {
  getSecret:   (): string | null => localStorage.getItem(KIOSK_LS_KEY),
  clear:       () => localStorage.removeItem(KIOSK_LS_KEY),
  fetchSecret: () => api<{ data: { secret: string | null } }>('/api/admin/kiosk-secret'),
};

// Aug 13 client redesign: admin PIN gates entry into the kiosk Admin Panel.
// Configurable from the coordinator UI so the office can rotate it.
// C12 Aug 13 — installed-app version check + Play Store URL.
export type AppVersionInfo = {
  android: {
    latestVersionCode: number | null;
    minSupportedVersionCode: number | null;
    playStoreUrl: string | null;
  };
  // Oct 14 client: both phone apps (optional; older API versions leave it out).
  // minVersionCode = portal setting app_min_version_code (below it: "must update" pop-up);
  // iosAppStoreUrl = portal setting ios_app_store_url (the pop-up's iPhone "Update now").
  app?: {
    minVersionCode: number | null;
    iosAppStoreUrl: string | null;
  };
  // Dec 2 client: the version the App Store has now (null = could not tell).
  ios?: { storeVersion: string | null };
};
// Oct 21 client: Reports -> App usage row (+ days used in 7 / 30 days, version code, old app flag).
export type AppUsageRow = {
  id: number; first_name: string; last_name: string; unit_number: number | null;
  last_app_open_at: string | null; app_open_count: number | null;
  last_app_platform: string | null; last_app_version: string | null;
  has_login?: boolean; has_device?: boolean;
  days_7?: number; days_30?: number; version_code?: number | null; is_old?: boolean;
  bucket: 'today' | 'week' | 'month' | 'stale' | 'never' | 'no_login';
};
// Oct 29 client: App usage -> "Remind old versions to update" preview.
export type UpdateReminderView = {
  latest: { android: { name: string; code: number | null } | null; ios: { name: string; code: number | null } | null };
  count: number; byPlatform: { android: number; ios: number };
  sendCount: number; sendByPlatform: { android: number; ios: number };
  recentlyReminded: number; noPush: number;
  people: Array<{ volunteerId: number; name: string; platform: 'android' | 'ios'; version: string | null;
                  lastOpenAt: string | null; canPush: boolean; remindedAt: string | null }>;
  title: string; body: string; links: { android: string; ios: string }; guardDays: number;
  last: { at: string; people: number; by: string | null } | null;
  devBox: boolean; blocked: string | null;
};
export const appVersion = {
  get: () => api<{ data: AppVersionInfo }>('/api/app/version'),
};

export const kioskSettings = {
  get:  () => api<{ data: { adminPin: string } }>('/api/admin/kiosk-settings'),
  save: (adminPin: string) => api<{ data: { adminPin: string } }>('/api/admin/kiosk-settings', {
    method: 'PATCH', body: JSON.stringify({ adminPin }),
  }),
};

export const admin = {
  pickups: (from: string, to: string) => api<{ data: AdminPickup[] }>(`/api/pickup-instances?from=${from}&to=${to}`),
  pickup:  async (id: number): Promise<AdminPickup | null> => {
    // abc859 (Aug 14): single-fetch endpoint. Previously we range-fetched and
    // filtered client-side, which failed for pickups outside the guessed window
    // ("Pickup #NNNN not found" on the C1 modal). Now backend answers by id.
    try {
      const r = await api<{ data: AdminPickup }>(`/api/pickup-instances/${id}`);
      return r.data ?? null;
    } catch (e: any) {
      if (e?.status === 404) return null;
      throw e;
    }
  },
  // C7 Aug 13: drag-drop reschedule from the Calendar. `releaseDriver=true`
  // deletes assignment rows so the pickup goes back to Needs Driver; sweeper
  // stamps (auto_broadcast_sent_at, driver_reminder_sent_at) are cleared so
  // reminders/broadcasts re-fire for the new time.
  reschedulePickup: (id: number, body: { newDate: string; newTime: string; releaseDriver: boolean }) =>
    api<{ data: { id: number; newDate: string; newTime: string; releaseDriver: boolean } }>(
      `/api/pickup-instances/${id}/reschedule`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
};

// ---------- supplier endpoints ----------

export type SupplierProfile = {
  id: number; name: string; contact_name: string | null; contact_phone: string | null;
  address_line1: string | null; city: string | null;
  pickup_instructions: string | null; typical_donation: string | null;
};
export type SupplierPickup = {
  pickup_instance_id: number; scheduled_date: string; scheduled_time: string;
  status: string; notes: string | null; volunteers: string | null;
};

export const supplier = {
  profile:  () => api<{ data: SupplierProfile }>('/api/me/supplier/profile'),
  pickups:  () => api<{ profile: any; data: SupplierPickup[] }>('/api/me/supplier-pickups'),
  notify:   (opts: { kind: 'ready' | 'left_behind' | 'additional'; time?: string; readyTill?: string; notes?: string; photoUrl?: string;
              foodDescription?: string; estimatedQuantity?: string; pickupInstructions?: string;
              // Oct 11/12 client: who the driver asks for (+ other contacts) and a one-off address.
              contactName?: string; contactPhone?: string; pickupAddress?: string;
              extraContacts?: Array<{ name: string | null; phone: string }> }) =>
    api<{ data: { id: number }; autoBroadcast?: { sent: number; reason?: string } }>('/api/me/supplier/notify', { method: 'POST', body: JSON.stringify(opts) }),
  cancel:   (id: number) => api(`/api/me/supplier-pickups/${id}/cancel`, { method: 'POST' }),
  get:      (id: number) => api<{ data: any }>(`/api/me/supplier-pickups/${id}`),
  edit:     (id: number, body: {
    donorName?: string | null; contactName?: string | null; contactPhone?: string | null;
    pickupAddress?: string | null; pickupInstructions?: string | null;
    scheduledDate?: string; scheduledTime?: string; mustPickupBy?: string | null;
    foodDescription?: string | null; estimatedQuantity?: string | null; notes?: string | null;
  }) => api<{ data: any }>(`/api/me/supplier-pickups/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
};

// Aug 29 (WA parity): WhatsApp admin status endpoint feed.
// Sep 4 — dispatcher weekly coverage template + calendar view.
export type DispShiftSlot = {
  id: number; section: 'daily' | 'friday' | 'motzei_shabbos';
  rosterDow: number; startDow: number;
  startTime: string; endTime: string;
  wrapsNextDay: boolean; sortOrder: number; isActive: boolean;
};
export type DispWeeklyRow = {
  slotId: number; section: 'daily' | 'friday' | 'motzei_shabbos';
  rosterDow: number; startDow: number; sortOrder: number; wrapsNextDay: boolean;
  startTime: string; endTime: string;
  startAt: string; endAt: string;   // ISO tstz
  shiftId: number | null;
  volunteerId: number | null; firstName: string | null; lastName: string | null; phone: string | null;
  unitNumber?: number | string | null; // Nov 17 client: flyer shows "YH #12"
  recurringShiftId?: number | null; everyWeek?: boolean; // Nov 6 Yakov: covered by a running weekly series
};
export const dispatcherShifts = {
  listSlots: () => api<{ data: DispShiftSlot[] }>('/api/dispatcher-shift-slots'),
  createSlot: (body: Omit<DispShiftSlot, 'id'>) =>
    api<{ id: number }>('/api/dispatcher-shift-slots', { method: 'POST', body: JSON.stringify(body) }),
  patchSlot: (id: number, body: Partial<Omit<DispShiftSlot, 'id'>>) =>
    api<{ ok: boolean }>(`/api/dispatcher-shift-slots/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSlot: (id: number) => api<{ ok: boolean }>(`/api/dispatcher-shift-slots/${id}`, { method: 'DELETE' }),
  weekly: (weekStart: string) =>
    api<{ data: DispWeeklyRow[]; weekStart: string; covered: number; total: number }>(
      `/api/dispatcher-shifts/weekly?week=${encodeURIComponent(weekStart)}`),
  // Nov 6 Yakov: repeat 'weekly' = every week (default in the Assign popup); 'once' = just this week
  assign: (body: { slotId: number; weekStart: string; volunteerId: number; repeat?: 'once' | 'weekly' }) =>
    api<{ shiftId: number; everyWeek?: boolean; skipped?: string[] }>('/api/dispatcher-shifts/assign', { method: 'POST', body: JSON.stringify(body) }),
  // scope 'future' = "Every week from now on" (stops the weekly series); default = just this week
  unassign: (shiftId: number, scope?: 'week' | 'future') =>
    api<{ ok: boolean }>(`/api/dispatcher-shifts/assign/${shiftId}${scope === 'future' ? '?scope=future' : ''}`, { method: 'DELETE' }),
};

// Sep 4 client feature: 90-min uncovered pickup alert group.
export type UncoveredAlertMember = {
  volunteerId: number; firstName: string; lastName: string;
  phone: string | null; unitNumber: number | null; addedAt: string;
};
export const uncoveredAlerts = {
  list:   () => api<{ data: UncoveredAlertMember[] }>('/api/uncovered-alert-members'),
  add:    (volunteerId: number) => api('/api/uncovered-alert-members', { method: 'POST', body: JSON.stringify({ volunteerId }) }),
  remove: (volunteerId: number) => api(`/api/uncovered-alert-members/${volunteerId}`, { method: 'DELETE' }),
};

export const whatsappAdmin = {
  addMember: (body: { kind: 'volunteer' | 'supplier'; id: number; both?: boolean; sendWelcome?: boolean }) =>
    api<{ data: { id: number; contact_channel: string; whatsapp_opted_in_at: string | null }; welcome_sent?: boolean }>(
      '/api/whatsapp/admin/add-member',
      { method: 'POST', body: JSON.stringify(body) }),
  removeMember: (body: { kind: 'volunteer' | 'supplier'; id: number }) =>
    api<{ data: { id: number; contact_channel: string; whatsapp_opted_in_at: string | null } }>(
      '/api/whatsapp/admin/remove-member',
      { method: 'POST', body: JSON.stringify(body) }),
  resetPending: (body: { kind: 'volunteer' | 'supplier'; id: number }) =>
    api<{ data: { id: number; contact_channel: string; whatsapp_opted_in_at: string | null } }>(
      '/api/whatsapp/admin/reset-pending',
      { method: 'POST', body: JSON.stringify(body) }),
  status: () => api<{ data: {
    env: { waba_id: string | null; phone_number_id: string | null; reengagement_template: string; enabled: boolean };
    templates: any;
    phone: any;
    volunteers: Array<{ id: number; first_name: string; last_name: string; phone_primary: string | null;
                        contact_channel: string; whatsapp_opted_in_at: string | null;
                        whatsapp_last_inbound_at: string | null; window_open: boolean }>;
    suppliers: Array<{ id: number; name: string; contact_name: string | null; contact_phone: string | null;
                       contact_channel: string; whatsapp_opted_in_at: string | null;
                       whatsapp_last_inbound_at: string | null; window_open: boolean }>;
    pending_queue: { pending_count: number };
  } }>('/api/whatsapp/admin/status'),
};

// Sep 13 2026: wa-bridge (Android WhatsApp bridge, not Meta Cloud API).
// Used for direct test-sends from the admin UI. The bridge polls
// /api/wa/outbound every 5s and hands messages to the tablet's WhatsApp
// Business via a deep link + auto-tap.
export const waBridge = {
  send: (body: { phone?: string; conversationKey?: string; text: string; confirmNight?: boolean; mediaUrl?: string; mediaType?: string; mediaName?: string }) => // Oct 23 client: late-night prompt; Oct 27 client: + test picture
    api<{ ok: boolean; id: number | null }>('/api/wa/bridge/send', {
      method: 'POST', body: JSON.stringify(body),
    }),
  status: () => api<{ data: {
    inbound_total: number; last_inbound_at: string | null;
    queued: number; claimed: number; sent: number; failed: number;
    last_sent_at: string | null; known_contacts: number;
    wa_bridge_number: string | null;
  }; tokenConfigured: boolean }>('/api/wa/bridge/status'),
};

// Sep 15 client #3b — Hebcal-driven Jewish calendar view.
export type HebcalBlock = {
  kind: 'shabbos' | 'yom_tov';
  name: string;
  startISO: string; endISO: string;
  startNyLocal: string; endNyLocal: string;
};
export const jewishCalendar = {
  list: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to)   qs.set('to', to);
    return api<{ data: { blocks: HebcalBlock[]; source: string; location: string } }>(
      `/api/jewish-calendar${qs.toString() ? `?${qs}` : ''}`);
  },
};

// Sep 15 client #2 — WhatsApp Threads (mirror of SMS Threads). Reads from
// wa_bridge_inbound + wa_bridge_outbound.
export type WaThreadRow = {
  phone: string; last_at: string;
  in_count: number; out_count: number; failed_count: number; total: number;
  last_body: string | null; last_direction: 'in' | 'out'; last_status: string | null;
  volunteer_id: number | null;
  first_name: string | null; last_name: string | null; unit_number: number | null;
};
export type WaThreadMessage = {
  id: number; created_at: string; body: string;
  direction: 'in' | 'out'; status: string | null;
  error: string | null; media_url: string | null;
  conversation_key: string | null;
};
export const waThreads = {
  list: () => api<{ data: WaThreadRow[]; meta: { total: number } }>('/api/wa/threads'),
  get: (phone: string) => api<{ data: {
    phone: string;
    volunteer: { id: number; first_name: string; last_name: string; unit_number: number | null } | null;
    messages: WaThreadMessage[];
  } }>(`/api/wa/threads/${encodeURIComponent(phone)}`),
};

// Sep 15 client #2 — master emergency toggle to pause every AUTOMATIC SMS.
// Manual "Send Now" from the office still goes out. Pause state is stored
// server-side (portal_settings.sms_all_paused_at) and cached in the API
// process so every sweeper sees it without a DB round-trip.
export const adminSmsPause = {
  status: () => api<{ paused: boolean; pausedAt: string | null; pausedBy?: string | null; resumeAt?: string | null }>('/api/admin/sms-pause'),
  set:    (paused: boolean, resumeAt?: string | null) => api<{ paused: boolean; pausedAt: string | null }>('/api/admin/sms-pause', {
    method: 'POST', body: JSON.stringify({ paused, resumeAt: resumeAt ?? null }),
  }),
  mode:   () => api<{ data: { providerConfigured: boolean; sandbox: boolean; scheduledDryRun: boolean; paused: boolean; yomTov: string | null; shabbosQuiet: boolean } }>('/api/sms/sending-mode'),
};
// Oct 5 (review item 12): an admin can allow their OWN sends for 10 minutes
// while everything is paused. Sent as a header; the server verifies + logs it.
export function setSmsOverrideFor(minutes: number) {
  try { sessionStorage.setItem('zlz_sms_override_until', String(Date.now() + minutes * 60_000)); } catch { /* */ }
}
export function smsOverrideUntil(): number {
  try { return Number(sessionStorage.getItem('zlz_sms_override_until') ?? 0) || 0; } catch { return 0; }
}

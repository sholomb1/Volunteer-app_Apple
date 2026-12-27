/**
 * Dec 23 client (owner approved, kiosk #12): the kiosk side menu ("mode rail") and its screens.
 *   Driver (opens first) · Help in the Center · Pickups needed · New Volunteer · New Store · Feedback · Admin
 * Driver / Help in the Center / Feedback are the screens that were already in quick-kiosk.tsx; this file has the rail,
 * the New Volunteer + New Store forms (Dec 26 owner: the website's full sign-up forms) and Admin (kiosk Admin PIN → Pantry Stock, kiosk mode on / off).
 * Drawn on the quick kiosk's fixed design stage (800×1280 portrait, 1280×800 landscape) — same colours, fonts, buttons.
 * Dec 24 client: "Help & Center" → "Help in the Center"; the menu moved to the right side; Pantry Stock moved
 * behind a new Admin button (one PIN, then a small admin screen), which also took over the small ⚙ / 🔒 kiosk-mode
 * button that sat in the bottom-left corner (same Admin PIN).
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'; // Dec 26 owner: lazy = the sign-up forms
import { kiosk, pinErrorText, type KioskPantry, type KioskOpenPickup, type QuickLookupData, type KioskOnTheWay } from './kiosk-api';
import { TapButton, KeyButton } from './tap-button'; // Dec 24 client: keypad keys = KeyButton (one tap, one digit)

export type KioskMode = 'driver' | 'center' | 'pickups' | 'volunteer' | 'store' | 'feedback' | 'admin';

export const MODES: { mode: KioskMode; icon: string; label: string }[] = [
  { mode: 'driver', icon: '🚗', label: 'Driver' },
  { mode: 'center', icon: '📦', label: 'Help in the Center' },
  { mode: 'pickups', icon: '🚚', label: 'Pickups needed' }, // Dec 24 client
  { mode: 'volunteer', icon: '🙋', label: 'New Volunteer' },
  { mode: 'store', icon: '🏪', label: 'New Store' },
  { mode: 'feedback', icon: '💬', label: 'Feedback' },
  { mode: 'admin', icon: '🔐', label: 'Admin' },
];

/** Rail width on the stage (portrait / landscape). */
export const railWidth = (P: boolean) => (P ? 170 : 190);

// Same classes as quick-kiosk.tsx.
const BTN_PRIMARY = 'rounded-[22px] bg-forest text-paper font-extrabold inline-flex items-center justify-center gap-3 shadow-[0_6px_0_#1E3F29] disabled:opacity-35 disabled:shadow-none active:translate-y-[2px]';
const H1 = 'font-extrabold text-forest leading-[1.08] tracking-[-.01em]';
const TEXT_SELECT = { userSelect: 'text', WebkitUserSelect: 'text' } as React.CSSProperties;

function ErrBox({ err, cls = '' }: { err: string | null; cls?: string }) {
  if (!err) return null;
  return <div className={`text-clay text-[22px] font-bold text-center bg-clay/10 rounded-[16px] py-3 px-5 ${cls}`}>{err}</div>;
}

// ---------------- the rail ----------------
export function ModeRail({ mode, P, onPick }: { mode: KioskMode; P: boolean; onPick: (m: KioskMode) => void }) {
  return (
    // Dec 24 client: on the RIGHT side. pt leaves room for the round "?" help button in the top-right corner
    // (KioskApp); same total padding as before, so the buttons keep their size.
    <nav aria-label="Kiosk menu" style={{ width: railWidth(P) }}
         className={`flex-none h-full flex flex-col bg-paper border-l-[3px] border-line ${P ? 'gap-[14px] px-[14px] pt-[96px] pb-[14px]' : 'gap-[10px] px-[14px] pt-[84px] pb-[16px]'}`}>
      {MODES.map((m) => {
        const on = m.mode === mode;
        return (
          <TapButton key={m.mode} onTap={() => onPick(m.mode)} ariaLabel={m.label}
                     className={`flex-1 min-h-0 ${P ? 'max-h-[176px]' : ''} w-full rounded-[22px] flex flex-col items-center justify-center gap-1 px-2 text-center transition-transform ${
                       on ? 'bg-forest text-paper shadow-[0_5px_0_#1E3F29]' : 'bg-cream text-ink border-[3px] border-line shadow-[0_4px_0_#E0D8C6]'}`}
                     downClass="scale-[.97]">
            {m.mode === 'center' /* Dec 24 Yakov: a volunteer carrying a box of food instead of the broom */
              ? <img src={`${(import.meta as any).env?.BASE_URL ?? '/'}kiosk-volunteer-box.png`} alt="" aria-hidden className={P ? 'h-[52px] w-[52px] rounded-full' : 'h-[40px] w-[40px] rounded-full'} />
              : <span className={P ? 'text-[44px] leading-none' : 'text-[34px] leading-none'} aria-hidden>{m.icon}</span>}
            <span className={`font-extrabold leading-[1.1] ${P ? 'text-[22px]' : 'text-[20px]'}`}>{m.label}</span>
          </TapButton>
        );
      })}
    </nav>
  );
}

type Done = (title: string, sub: string) => void;
type Typed = (typed: boolean) => void;

// ---------------- New Volunteer / New Store ----------------
// Dec 26 owner ("kiosk vol signup shjould be full reg and store"): both are the website's full sign-up forms
// (VolunteerApplicationForm / SupplierRegistrationForm: same questions, same checks, same body), sent through the
// kiosk's own route, which passes them to /api/public/vol-registration and /api/public/sup-registration — the same
// "new" sign-up / "waiting for approval" store the office already handles, marked as from the kiosk.
// Loaded only when opened (keeps the kiosk start fast). The form is drawn bigger (zoom) for the tablet.
const VolunteerForm = lazy(() => import('../screens/VolunteerRegistration').then((m) => ({ default: m.VolunteerApplicationForm })));
const StoreForm = lazy(() => import('../screens/SupplierRegistration').then((m) => ({ default: m.SupplierRegistrationForm })));
const FORM_ZOOM = 1.45;

function KioskFormFrame({ P, topbar, title, lede, onTyped, children }: {
  P: boolean; topbar: React.ReactNode; title: string; lede: string; onTyped: Typed; children: React.ReactNode;
}) {
  // Dec 26 owner: anything typed or picked → the idle timer waits longer (a long form).
  const touched = (e: React.SyntheticEvent) => { if ((e.target as HTMLElement)?.closest?.('input,textarea,select,button,label')) onTyped(true); };
  return (
    <>
      {topbar}
      <div data-kiosk-form-scroll className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${P ? 'px-8 pt-4 pb-20' : 'px-[48px] pt-2 pb-20'}`}
           style={TEXT_SELECT} onInputCapture={touched} onChangeCapture={touched} onClickCapture={touched}>
        <div className={P ? '' : 'w-[820px] mx-auto'}>
          <div className={`${H1} text-[48px]`}>{title}</div>
          <div className="text-[24px] text-muted mt-[10px]">{lede}</div>
          <div data-kiosk-form style={{ zoom: FORM_ZOOM } as React.CSSProperties}>
            <Suspense fallback={<div className="text-[18px] text-muted font-bold py-10 text-center">Loading…</div>}>{children}</Suspense>
          </div>
        </div>
      </div>
    </>
  );
}

/** Dec 26 owner: double-tap guard — a second Send while the first is still going waits for the first (sent once). */
function useOnce() {
  const inflight = useRef<Promise<void> | null>(null);
  return (run: () => Promise<void>) => {
    if (inflight.current) return inflight.current;
    const p = run().finally(() => { inflight.current = null; });
    inflight.current = p;
    return p;
  };
}

export function NewVolunteerScreen({ secret, P, topbar, onDone, onTyped }: { secret: string; P: boolean; topbar: React.ReactNode; onDone: Done; onTyped: Typed }) {
  const once = useOnce();
  return (
    <KioskFormFrame P={P} topbar={topbar} onTyped={onTyped} title="New volunteer"
                    lede="Want to help? Please fill this out. The office will check it and be in touch.">
      <VolunteerForm submitLabel="Send sign-up"
        onSubmit={(body) => once(async () => {
          await kiosk.newVolunteerFull(secret, body);
          onDone('Thank you!', 'The office will be in touch with you.');
        })} />
    </KioskFormFrame>
  );
}

export function NewStoreScreen({ secret, P, topbar, onDone, onTyped }: { secret: string; P: boolean; topbar: React.ReactNode; onDone: Done; onTyped: Typed }) {
  const once = useOnce();
  return (
    <KioskFormFrame P={P} topbar={topbar} onTyped={onTyped} title="New store"
                    lede="A store that wants to give food? Tell us about it. The office will check it.">
      <StoreForm submitLabel="Send"
        onSubmit={(body) => once(async () => {
          await kiosk.newStoreFull(secret, body);
          onDone('Thank you!', 'The office will check the store before it is used.');
        })} />
    </KioskFormFrame>
  );
}

// ---------------- Pickups needed ----------------
/** "needs N more": drivers still missing (driversNeeded = how many the pickup needs in all). */
export const moreNeeded = (it: KioskOpenPickup) => Math.max(1, (Number(it.driversNeeded) || 1) - (Number(it.driversOn) || 0));
const ACCEPT_DONE_SECONDS = 10;

/**
 * Dec 24 client: "Pickups needed". Anyone can open it (no sign-in): today's pickups that still need a driver.
 * Tap one → Accept → the driver's 4-digit code or name-tag scan, then "Hi …, that's me" — the same way the
 * Driver sign-in works — → the server's answer ("You're on it!" / "Someone just took it"), 10 s, back to the start.
 * Dec 24 client (owner): a pickup not open to drivers yet can be tapped too; after sign-in the kiosk asks "This
 * pickup is for today, 6:00 PM. Are you sure you want to accept it?" (like the texts) — Yes takes it, No doesn't.
 */
export function PickupsNeededScreen({ secret, P, topbar, onFinish, onScanTag, initialPickupId }: {
  secret: string; P: boolean; topbar: React.ReactNode; onFinish: () => void;
  /** Dec 24 client (mockup C): tapped on the idle Driver screen → the list opens with this one selected. */
  initialPickupId?: number | null;
  /** Opens the name-tag camera; the scanned token comes back to the handler. */
  onScanTag?: (handler: (token: string) => void) => void;
}) {
  type View =
    | { kind: 'list' }
    | { kind: 'code' }
    | { kind: 'names'; code: string; candidates: { volunteerId: number; name: string }[] }
    | { kind: 'confirm'; who: QuickLookupData; code?: string; qrToken?: string }
    | { kind: 'early'; who: QuickLookupData; code?: string; qrToken?: string; message: string }
    | { kind: 'done'; ok: boolean; message: string };
  const [items, setItems] = useState<KioskOpenPickup[] | null>(null);
  const [sel, setSel] = useState<KioskOpenPickup | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  const [left, setLeft] = useState(ACCEPT_DONE_SECONDS);
  // Dec 24 QA: in portrait the code pad's "0" sits where "Accept" was; the click that follows the Accept tap landed
  // on it and typed a 0 ("2748" became "0274"). Digits are ignored for a moment after the pad opens.
  const codeAt = useRef(0);
  const noAt = useRef(0); // Dec 24: "No" → the answer screen at once; its Done button ignores that same finger's click

  useEffect(() => {
    let off = false;
    kiosk.openPickups(secret)
      .then((list) => {
        if (off) return;
        setItems(list);
        const f = initialPickupId != null ? list.find((x) => x.pickupInstanceId === initialPickupId) : null; // Dec 24: not-open ones too
        if (f) setSel(f);
      })
      .catch((e: any) => { if (!off) { setItems([]); setErr(e?.message || "Couldn't load the pickups. Please try again."); } });
    return () => { off = true; };
  }, [secret]); // eslint-disable-line react-hooks/exhaustive-deps

  // The answer stays 10 seconds, then back to the start.
  useEffect(() => {
    if (view.kind !== 'done') return;
    setLeft(ACCEPT_DONE_SECONDS);
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [view.kind]);
  useEffect(() => { if (view.kind === 'done' && left <= 0) onFinish(); }, [left, view.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  async function lookup(c: string, resolveVolunteerId?: number) {
    if (sending.current) return;
    sending.current = true; setBusy(true); setErr(null);
    try {
      const r = await kiosk.quickLookup(secret, { code: c, resolveVolunteerId });
      if (r.data.needsPick) setView({ kind: 'names', code: c, candidates: r.data.candidates ?? [] });
      else setView({ kind: 'confirm', who: r.data, code: c });
    } catch (e: any) {
      setErr(e?.status === 404 ? "We don't know that code. Try again." : (e?.message || 'Something went wrong. Please try again.'));
      setCode('');
    } finally { setBusy(false); sending.current = false; }
  }
  async function lookupTag(token: string) {
    if (sending.current) return;
    sending.current = true; setBusy(true); setErr(null);
    try { const r = await kiosk.quickLookupQr(secret, token); setView({ kind: 'confirm', who: r.data, qrToken: token }); }
    catch (e: any) { setErr(e?.message || "This name tag wasn't recognized. Please type your 4-digit code."); }
    finally { setBusy(false); sending.current = false; }
  }
  async function accept(v: Extract<View, { kind: 'confirm' | 'early' }>, confirmEarly = false) {
    if (!sel || sending.current) return;
    sending.current = true; setBusy(true); setErr(null);
    try {
      const early = confirmEarly ? { confirmEarly: true } : {};
      const r = await kiosk.acceptPickup(secret, v.qrToken
        ? { pickupInstanceId: sel.pickupInstanceId, qrToken: v.qrToken, ...early }
        : { pickupInstanceId: sel.pickupInstanceId, code: v.code, resolveVolunteerId: v.who.volunteerId, ...early });
      if (r.needsPick) { setView({ kind: 'names', code: v.code ?? '', candidates: r.candidates }); return; } // two drivers on one code
      // Dec 24 client: not open to drivers yet → "This pickup is for … Are you sure?" (Yes sends confirmEarly).
      if (r.needsConfirm && !confirmEarly) { setView({ kind: 'early', who: v.who, code: v.code, qrToken: v.qrToken, message: r.message || 'This pickup is for later today. Are you sure you want to accept it?' }); return; }
      setView({ kind: 'done', ok: r.ok, message: r.message || (r.ok ? "You're on it!" : "Couldn't accept it. Please ask the office.") });
    } catch (e: any) {
      setView({ kind: 'done', ok: false, message: e?.body?.message || e?.body?.data?.message || e?.message || "Couldn't accept it. Please ask the office." });
    } finally { setBusy(false); sending.current = false; }
  }
  function addDigit(d: string) {
    if (busy || view.kind !== 'code') return;
    if (Date.now() - codeAt.current < 450) return; // the Accept tap's own click
    setErr(null);
    setCode((prev) => {
      const next = (prev + d).slice(0, 4);
      if (next.length === 4 && prev.length < 4) setTimeout(() => void lookup(next), 80);
      return next;
    });
  }
  // A Bluetooth keyboard works on the code pad too (like the Driver sign-in).
  useEffect(() => {
    if (view.kind !== 'code') return;
    function onKey(e: KeyboardEvent) {
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); addDigit(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); setErr(null); setCode((p) => p.slice(0, -1)); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const placeLine = (it: KioskOpenPickup) => [it.town, it.timeText].filter(Boolean).join(' · ');
  const needsText = (it: KioskOpenPickup) => `needs ${moreNeeded(it)} more`;
  const SelCard = ({ it }: { it: KioskOpenPickup }) => (
    <div className="w-full flex items-center gap-5 bg-sage border-[3px] border-forest rounded-[24px] px-6 py-4 text-left">
      <span className="text-[40px] flex-none" aria-hidden>🚚</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[30px] font-extrabold text-ink truncate">{it.placeName}</span>
        <span className="block text-[21px] font-bold text-forest truncate">{placeLine(it)}</span>
        <span className="block text-[19px] font-extrabold text-[#7A5713]">{needsText(it)}</span>
      </span>
    </div>
  );

  if (view.kind === 'done') {
    return (
      <>
        {topbar}
        <div data-kiosk-accept-done className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center ${P ? 'px-10 pb-20' : 'px-16 pb-10'}`}>
          <div className={`w-[132px] h-[132px] rounded-full grid place-items-center text-[78px] font-black ${view.ok ? 'bg-forest text-paper shadow-[0_0_0_16px_#E5EEE2]' : 'bg-paper border-[3px] border-line-2 text-muted shadow-[0_0_0_16px_#EFE9DC]'}`}>{view.ok ? '✓' : 'i'}</div>
          <div className={`${view.ok ? H1 : 'font-extrabold text-ink leading-[1.12]'} ${view.message.length > 60 ? 'text-[38px]' : 'text-[50px]'} mt-[40px] break-words max-w-full line-clamp-5`}>{view.message}</div>
          {sel && <div className="text-[26px] font-bold text-ink mt-4 break-words max-w-full line-clamp-2">{sel.placeName}{placeLine(sel) ? ` · ${placeLine(sel)}` : ''}</div>}
          <TapButton onTap={() => { if (Date.now() - noAt.current > 700) onFinish(); }} className={`${BTN_PRIMARY} ${P ? 'w-full' : 'w-[520px]'} h-[96px] text-[28px] mt-[44px] px-4`} downClass="scale-[.99]">
            Done ({Math.max(0, left)})
          </TapButton>
        </div>
      </>
    );
  }

  if (view.kind === 'early') {
    // Dec 24 client (owner): "It says it's for this and this time, are you sure you would like to accept it."
    const ev = view;
    return (
      <>
        {topbar}
        <div data-kiosk-accept-early className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center ${P ? 'px-10 pb-16' : 'px-16 pb-8'}`}>
          {sel && <SelCard it={sel} />}
          <div className="text-[26px] font-bold text-muted mt-8 break-words max-w-full line-clamp-2">Hi {ev.who.name}{ev.who.unitNumber != null ? ` #${ev.who.unitNumber}` : ''}</div>
          <div className={`${H1} ${ev.message.length > 80 ? 'text-[38px]' : 'text-[44px]'} mt-3 break-words max-w-full line-clamp-4`}>{ev.message}</div>
          <div className={`flex gap-5 mt-10 ${P ? 'w-full' : 'w-[760px] max-w-full'}`}>
            <TapButton onTap={() => void accept(ev, true)} disabled={busy} ariaLabel="Yes, accept it"
                       className={`${BTN_PRIMARY} flex-1 h-[110px] text-[34px] px-3`} downClass="scale-[.98]">
              {busy ? 'One moment…' : 'Yes, accept it'}
            </TapButton>
            <TapButton onTap={() => { noAt.current = Date.now(); setView({ kind: 'done', ok: false, message: "OK, we didn't take it. Thank you!" }); }} disabled={busy} ariaLabel="No"
                       className="flex-1 rounded-[20px] bg-paper text-ink border-[3px] border-line-2 font-extrabold inline-flex items-center justify-center h-[110px] text-[34px] px-3" downClass="!bg-sage">
              No
            </TapButton>
          </div>
        </div>
      </>
    );
  }

  if (view.kind === 'names') {
    return (
      <>
        {topbar}
        <div className={`flex-1 min-h-0 overflow-y-auto ${P ? 'px-10 pt-6' : 'px-[60px] pt-2'}`}>
          <div className={`${H1} text-[48px]`}>Tap your name</div>
          <div className="text-[24px] text-muted mt-[10px]">Two drivers have this code.</div>
          {view.candidates.map((c) => (
            <TapButton key={c.volunteerId} onTap={() => void lookup(view.code, c.volunteerId)} disabled={busy}
                       className="w-full mt-5 flex items-center gap-[26px] bg-paper border-[3px] border-line rounded-[26px] px-8 py-[26px] text-left shadow-[0_4px_0_#E0D8C6] text-[34px] font-extrabold text-ink">
              {c.name}<span className="ml-auto text-[46px] text-forest">›</span>
            </TapButton>
          ))}
          <ErrBox err={err} cls="mt-5" />
        </div>
      </>
    );
  }

  if (view.kind === 'code' || view.kind === 'confirm') {
    const confirm = view.kind === 'confirm' ? view : null;
    const keyCls = `rounded-[24px] bg-paper border-[3px] border-line shadow-[0_4px_0_#E0D8C6] font-extrabold text-ink transition-transform ${P ? 'h-[112px] text-[54px]' : 'h-[104px] text-[46px]'}`;
    const wordCls = `${keyCls} !text-muted ${P ? '!text-[26px]' : '!text-[24px]'}`;
    const keypad = (
      <div className={`grid grid-cols-3 ${P ? 'gap-4' : 'gap-[14px]'} ${confirm ? 'opacity-35 pointer-events-none' : ''}`}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <KeyButton key={n} onKey={() => addDigit(String(n))} disabled={!!confirm} className={keyCls}>{n}</KeyButton>)}
        <KeyButton onKey={() => { setErr(null); setCode((p) => p.slice(0, -1)); }} disabled={!!confirm} className={wordCls}>Delete</KeyButton>
        <KeyButton onKey={() => addDigit('0')} disabled={!!confirm} className={keyCls}>0</KeyButton>
        <KeyButton onKey={() => { setErr(null); setCode(''); }} disabled={!!confirm} className={wordCls}>Clear</KeyButton>
      </div>
    );
    const head = (
      <div className={`min-w-0 ${P ? 'flex flex-col items-center text-center' : ''}`}>
        {sel && <SelCard it={sel} />}
        <div className={`${H1} text-[40px] mt-6`}>Accept this pickup</div>
        <div className="text-[24px] text-muted mt-[8px]">Type the last 4 digits of your phone</div>
        <div className={`flex gap-4 ${P ? 'mt-5' : 'mt-6'}`}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`grid place-items-center rounded-[18px] border-[3px] font-extrabold text-forest ${P ? 'w-[100px] h-[110px] text-[56px]' : 'w-[88px] h-[100px] text-[52px]'} ${code[i] ? 'border-forest bg-sage' : 'border-line-2 bg-paper'}`}>
              {code[i] ?? ''}
            </div>
          ))}
        </div>
        {confirm ? (
          <div className="w-full bg-paper border-[3px] border-forest rounded-[26px] px-[26px] py-[22px] shadow-[0_10px_30px_rgba(28,42,33,.08)] text-left mt-6">
            <div className="flex items-center gap-4 text-[32px] leading-[1.12] font-extrabold text-ink min-w-0">
              <span className="w-[52px] h-[52px] rounded-full bg-forest text-paper grid place-items-center text-[30px] font-black flex-none">✓</span>
              <span className="min-w-0 line-clamp-2 break-words">Hi {confirm.who.name}{confirm.who.unitNumber != null ? ` #${confirm.who.unitNumber}` : ''}</span>
            </div>
            <div className="flex gap-4 mt-5">
              <TapButton onTap={() => void accept(confirm)} disabled={busy} className={`${BTN_PRIMARY} flex-1 h-[92px] text-[28px] px-3`} downClass="scale-[.98]">
                {busy ? 'One moment…' : "Yes, that's me"}
              </TapButton>
              <TapButton onTap={() => { setCode(''); setErr(null); setView({ kind: 'code' }); }}
                         className="rounded-[16px] bg-paper text-muted border-2 border-line-2 font-extrabold inline-flex items-center justify-center px-[22px] h-[92px] text-[22px]" downClass="!bg-sage">Not me</TapButton>
            </div>
          </div>
        ) : (
          <div className={`flex flex-col ${P ? 'items-center' : 'items-start'} gap-3 mt-5`}>
            {err ? <ErrBox err={err} /> : busy ? <div className="text-[22px] text-muted font-bold py-3">Checking…</div> : null}
            {onScanTag && (
              <TapButton onTap={() => { setErr(null); onScanTag((t) => void lookupTag(t)); }} disabled={busy} ariaLabel="Scan my name tag"
                         className="h-[72px] w-[400px] max-w-full rounded-[20px] border-[3px] border-forest bg-sage text-forest text-[24px] font-extrabold transition-transform">
                📷 Scan my name tag
              </TapButton>
            )}
            <button type="button" onClick={() => { setErr(null); setCode(''); setView({ kind: 'list' }); }}
                    className="text-[22px] font-extrabold text-forest underline underline-offset-4 py-[8px]">‹ Back to the list</button>
          </div>
        )}
      </div>
    );
    return (
      <>
        {topbar}
        <div data-kiosk-accept-code className={P ? 'flex-1 min-h-0 flex flex-col justify-between gap-6 px-10 pt-2 pb-[40px]' : 'flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)_440px] gap-8 px-[36px] pt-[4px] pb-8 items-center'}>
          {head}{keypad}
        </div>
      </>
    );
  }

  // the list
  return (
    <>
      {topbar}
      <div data-kiosk-pickups className={`flex-1 min-h-0 flex flex-col ${P ? 'px-10 pt-2 pb-8' : 'px-[36px] pt-0 pb-6'}`}>
        <div className={`${H1} ${P ? 'text-[48px]' : 'text-[46px]'}`}>Pickups needed</div>
        <div className="text-[24px] text-muted mt-[8px]">Today's pickups that still need a driver.</div>
        {items === null ? (
          <div className="flex-1 grid place-items-center text-[26px] text-muted font-bold">Loading…</div>
        ) : items.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-5">
            {err ? <ErrBox err={err} /> : (
              <>
                <div className="w-[132px] h-[132px] rounded-full bg-forest text-paper grid place-items-center text-[78px] font-black shadow-[0_0_0_16px_#E5EEE2]">✓</div>
                <div className={`${H1} text-[44px] mt-6`}>No pickups needed right now. Thank you!</div>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-[14px] mt-5 px-[2px] pb-2">
              {items.map((it) => {
                const on = sel?.pickupInstanceId === it.pickupInstanceId;
                if (it.openNow === false) {
                  // Not open to drivers yet: dashed, "Opens at …". Dec 24 client: tappable; after sign-in "Are you sure?".
                  return (
                    <TapButton key={it.pickupInstanceId} onTap={() => { setErr(null); setSel(on ? null : it); }} ariaLabel={it.placeName}
                               className={`w-full flex-none flex items-center gap-5 rounded-[24px] border-[3px] px-6 ${P ? 'py-5' : 'py-4'} text-left ${on ? 'bg-sage border-forest shadow-[0_4px_0_#CFE0CC]' : 'border-dashed border-line-2 bg-cream'}`}
                               downClass="!bg-sage">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[30px] font-extrabold text-ink truncate">{it.placeName}</span>
                        <span className="block text-[22px] font-bold text-muted truncate mt-1">{[it.town, it.timeText].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="flex-none rounded-full bg-paper text-muted border-2 border-line-2 px-4 py-2 text-[20px] font-extrabold whitespace-nowrap">
                        {it.opensAtText ? `Opens at ${it.opensAtText}` : 'Not open yet'}
                      </span>
                    </TapButton>
                  );
                }
                return (
                  <TapButton key={it.pickupInstanceId} onTap={() => { setErr(null); setSel(on ? null : it); }} ariaLabel={it.placeName}
                             className={`w-full flex-none flex items-center gap-5 rounded-[24px] border-[3px] px-6 ${P ? 'py-5' : 'py-4'} text-left ${on ? 'bg-sage border-forest shadow-[0_4px_0_#CFE0CC]' : 'bg-paper border-line shadow-[0_4px_0_#E0D8C6]'}`}
                             downClass="!bg-sage">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[30px] font-extrabold text-ink truncate">{it.placeName}</span>
                      <span className="block text-[22px] font-bold text-muted truncate mt-1">{placeLine(it)}</span>
                    </span>
                    <span className="flex-none rounded-full bg-[#FBEBC8] text-[#7A5713] border-2 border-[#F0D79C] px-4 py-2 text-[20px] font-extrabold whitespace-nowrap">{needsText(it)}</span>
                  </TapButton>
                );
              })}
            </div>
            <div className="flex-none mt-4">
              {sel ? (
                <TapButton onTap={() => { setErr(null); setCode(''); codeAt.current = Date.now(); setView({ kind: 'code' }); }}
                           className={`${BTN_PRIMARY} w-full h-[100px] text-[30px] px-4`} downClass="scale-[.99]">
                  <span className="truncate">Accept · {sel.placeName}</span>
                </TapButton>
              ) : (
                <div className="h-[100px] grid place-items-center text-[24px] text-muted font-bold text-center">Tap a pickup to take it.</div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

// ---------------- Admin → Food on the way ----------------
/**
 * Dec 24 client (owner): "food that's on the way, meaning accepted pickups which was not yet signed in, and an
 * option to click there that it was dropped off". Each pickup: place, time, status; each driver (full name) has
 * Dropped off → "Mark {name}'s {place} as dropped off?" Yes / Go back → the server's message, list refreshed.
 */
function OnTheWayScreen({ secret, pin, P, topbar, onBack, onPinBad }: {
  secret: string; pin: string; P: boolean; topbar: React.ReactNode; onBack: () => void; onPinBad: (msg: string) => void;
}) {
  const [list, setList] = useState<KioskOnTheWay[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<{ p: KioskOnTheWay; d: KioskOnTheWay['drivers'][number] } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function load() {
    setErr(null);
    try { setList(await kiosk.onTheWay(secret, pin)); }
    catch (e: any) {
      if (e?.status === 403) { onPinBad(pinErrorText(e, 403, 'Wrong PIN.')); return; }
      setList((l) => l ?? []); setErr(e?.body?.message || e?.message || "Couldn't load the list. Please try again.");
    }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function mark() {
    if (!ask || sending.current) return;
    sending.current = true; setBusy(true);
    try {
      const r = await kiosk.markDroppedOff(secret, pin, ask.p.pickupInstanceId, ask.d.volunteerId);
      setMsg({ ok: r.ok, text: r.message || (r.ok ? 'Marked as dropped off.' : "Couldn't mark it.") });
    } catch (e: any) {
      if (e?.status === 403) { onPinBad(pinErrorText(e, 403, 'Wrong PIN.')); return; }
      setMsg({ ok: false, text: e?.body?.message || e?.message || "Couldn't mark it. Please try again." });
    } finally { setBusy(false); sending.current = false; setAsk(null); }
    void load();
  }
  return (
    <>
      {topbar}
      <div data-kiosk-otw className={`relative flex-1 min-h-0 flex flex-col ${P ? 'px-10 pt-2 pb-6' : 'px-[36px] pt-0 pb-5'}`}>
        <div className="flex items-center gap-4">
          <div className={`${H1} ${P ? 'text-[44px]' : 'text-[42px]'}`}>Food on the way</div>
          <button type="button" onClick={onBack} className="ml-auto text-[22px] font-extrabold text-forest underline underline-offset-4 py-2">‹ Admin</button>
        </div>
        <div className="text-[22px] text-muted mt-1">Taken, not signed in at the kiosk yet.</div>
        {msg && <div className={`mt-3 rounded-[16px] px-5 py-3 text-[22px] font-extrabold ${msg.ok ? 'bg-sage text-forest' : 'bg-clay/10 text-clay'}`}>{msg.text}</div>}
        {err && <ErrBox err={err} cls="mt-3" />}
        {list === null ? (
          <div className="flex-1 grid place-items-center text-[26px] text-muted font-bold">Loading…</div>
        ) : list.length === 0 ? (
          <div className="flex-1 grid place-items-center text-center"><div className={`${H1} text-[40px]`}>Nothing on the way right now.</div></div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-4 mt-4 px-[2px] pb-2">
            {list.map((p) => (
              <div key={p.pickupInstanceId} className="flex-none rounded-[24px] border-[3px] border-line bg-paper px-6 py-4 shadow-[0_4px_0_#E0D8C6]">
                <div className="text-[28px] font-extrabold text-ink truncate">{p.placeName}</div>
                <div className="text-[20px] font-bold text-muted truncate">{[p.timeText, p.statusText].filter(Boolean).join(' · ')}</div>
                {p.drivers.map((d) => (
                  <div key={d.volunteerId} className="flex items-center gap-4 mt-3 pt-3 border-t-2 border-line/70">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[24px] font-extrabold text-ink truncate">{d.fullName}</span>
                      <span className="block text-[18px] text-muted font-bold">{d.statusText}</span>
                    </span>
                    <TapButton onTap={() => { setMsg(null); setAsk({ p, d }); }} ariaLabel={`Dropped off: ${d.fullName}`}
                               className={`${BTN_PRIMARY} flex-none h-[64px] px-6 text-[22px]`} downClass="scale-[.98]">Dropped off</TapButton>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        {ask && (
          <div data-kiosk-otw-ask className="absolute inset-0 z-10 bg-ink/50 flex items-center justify-center px-8">
            <div className="bg-paper border-[3px] border-forest rounded-[28px] shadow-[0_10px_30px_rgba(28,42,33,.18)] text-center w-full max-w-[720px] px-8 py-9">
              <div className={`${H1} text-[38px] break-words line-clamp-4`}>Mark {ask.d.fullName}'s {ask.p.placeName} as dropped off?</div>
              <div className={`flex gap-4 mt-8 ${P ? 'flex-col' : ''}`}>
                <TapButton onTap={() => void mark()} disabled={busy} className={`${BTN_PRIMARY} ${P ? 'w-full' : 'flex-1'} h-[96px] text-[30px]`} downClass="scale-[.99]">{busy ? 'One moment…' : 'Yes'}</TapButton>
                <TapButton onTap={() => setAsk(null)} disabled={busy} className={`rounded-[22px] bg-paper text-forest border-[3px] border-forest font-extrabold inline-flex items-center justify-center ${P ? 'w-full' : 'flex-1'} h-[96px] text-[28px]`} downClass="!bg-sage">Go back</TapButton>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------- Admin (Admin PIN first) → Pantry Stock / kiosk mode ----------------
const nyWhen = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Dec 24 client: the Admin button. Same PIN pad, server check (kiosk Admin PIN, 5 wrong → 5-minute wait) and
 * messages as Pantry Stock had; then a small admin screen: Pantry Stock (the screen as before) and kiosk mode
 * on / off (was the small ⚙ / 🔒 button in the bottom-left corner, same PIN).
 * Dec 24 client (owner): + Food on the way, and the tablet buttons that were in the "?" help (Start over,
 * Refresh app, Exit kiosk): one Admin. The PIN lives in this screen's memory only; leaving Admin or going back
 * to the start unmounts it, so it is gone.
 */
export function AdminScreen({ secret, P, topbar, onDone, onTyped, kioskModeOn, onKioskMode, onStartOver, onRefresh, onExitKiosk }: {
  secret: string; P: boolean; topbar: React.ReactNode; onDone: Done; onTyped: Typed;
  kioskModeOn?: boolean; onKioskMode?: (on: boolean) => void;
  onStartOver?: () => void; onRefresh?: () => void; onExitKiosk?: () => void;
}) {
  const [pin, setPin] = useState('');
  const [okPin, setOkPin] = useState<string | null>(null); // the PIN that opened it (sent again with Pantry Open / Save; never stored)
  const [otw, setOtw] = useState(false); // Food on the way
  const [data, setData] = useState<KioskPantry | null>(null);
  const [items, setItems] = useState<KioskPantry['items']>([]);
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // Dec 24 bug: a fast double tap on Send sent it twice
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { onTyped(dirty || pin.length > 0); }, [dirty, pin]); // eslint-disable-line react-hooks/exhaustive-deps

  async function open() {
    const p = pin.trim();
    if (busy || sending.current || p.length < 4) return;
    sending.current = true; setBusy(true); setErr(null);
    try {
      await kiosk.verifyAdminPin(secret, p);
      setOkPin(p);
    } catch (e: any) {
      setErr(pinErrorText(e, 401, 'Something went wrong. Try again.')); // the server's message (wrong PIN / 5-minute lockout)
    } finally { setBusy(false); sending.current = false; setPin(''); }
  }
  async function openPantry() {
    if (busy || sending.current || !okPin) return;
    sending.current = true; setBusy(true); setErr(null);
    try {
      const r = await kiosk.pantryOpen(secret, okPin);
      setData(r.data); setItems(r.data.items ?? []); setNote(r.data.note ?? ''); setDirty(false);
    } catch (e: any) {
      setErr(pinErrorText(e, 403, 'Something went wrong. Try again.'));
      if (e?.status === 403) setOkPin(null); // PIN changed meanwhile → type it again
    } finally { setBusy(false); sending.current = false; }
  }
  async function save() {
    if (busy || sending.current || !okPin) return;
    sending.current = true; setBusy(true); setErr(null);
    try {
      await kiosk.pantrySave(secret, { pin: okPin, items, note });
      onDone('Saved.', 'The office can see it now.');
    } catch (e: any) { setErr(pinErrorText(e, 403, "Couldn't save. Try again.")); }
    finally { setBusy(false); sending.current = false; }
  }

  if (okPin && otw) {
    return <OnTheWayScreen secret={secret} pin={okPin} P={P} topbar={topbar} onBack={() => setOtw(false)}
                           onPinBad={(m) => { setOtw(false); setOkPin(null); setErr(m); }} />;
  }

  if (okPin && !data) {
    const tile = `w-full flex items-center gap-[24px] bg-paper border-[3px] border-line rounded-[26px] ${P ? 'px-7 py-6' : 'px-7 py-5'} text-left shadow-[0_4px_0_#E0D8C6]`;
    const small = 'flex items-center justify-center gap-3 rounded-[20px] border-[3px] border-line bg-cream h-[84px] px-3 text-[22px] font-extrabold text-ink shadow-[0_3px_0_#E0D8C6] text-center leading-tight';
    return (
      <>
        {topbar}
        <div data-kiosk-admin-menu className={`flex-1 min-h-0 overflow-y-auto ${P ? 'px-10 pt-4 pb-6' : 'px-[48px] pt-0 pb-4'}`}>
          <div className={P ? '' : 'w-[760px] mx-auto'}>
            <div className={`${H1} text-[46px]`}>Admin</div>
            <div className={P ? 'flex flex-col gap-4 mt-5' : 'grid grid-cols-2 gap-4 mt-4'}>
              <TapButton onTap={() => void openPantry()} disabled={busy} ariaLabel="Pantry Stock" className={tile} downClass="!bg-sage !border-forest">
                <span className="w-[72px] h-[72px] rounded-[20px] bg-sage grid place-items-center flex-none text-[40px]" aria-hidden>🥤</span>
                <span className="min-w-0">
                  <span className="block font-extrabold text-ink text-[32px] leading-tight">Pantry Stock</span>
                  <span className="block text-[20px] text-muted font-bold mt-1">What the center needs</span>
                </span>
              </TapButton>
              {/* Dec 24 client (owner): taken pickups not signed in yet; mark one as dropped off. */}
              <TapButton onTap={() => { setErr(null); setOtw(true); }} disabled={busy} ariaLabel="Food on the way" className={tile} downClass="!bg-sage !border-forest">
                <span className="w-[72px] h-[72px] rounded-[20px] bg-sage grid place-items-center flex-none text-[40px]" aria-hidden>🚚</span>
                <span className="min-w-0">
                  <span className="block font-extrabold text-ink text-[32px] leading-tight">Food on the way</span>
                  <span className="block text-[20px] text-muted font-bold mt-1">Taken, not signed in yet</span>
                </span>
              </TapButton>
            </div>
            {/* Dec 24 client: the tablet buttons that were in the "?" help (Start over, Refresh, Exit kiosk) and the corner kiosk-mode button. */}
            <div className={`text-[20px] font-extrabold text-muted uppercase tracking-[.08em] ${P ? 'mt-8' : 'mt-6'}`}>This tablet</div>
            <div className={`grid ${P ? 'grid-cols-2' : 'grid-cols-4'} gap-3 mt-3`}>
              {onKioskMode && (
                <TapButton onTap={() => onKioskMode(!kioskModeOn)} disabled={busy} ariaLabel={kioskModeOn ? 'Exit kiosk mode' : 'Start kiosk mode'} className={small} downClass="!bg-sage !border-forest">
                  <span aria-hidden>{kioskModeOn ? '🔓' : '🔒'}</span>{kioskModeOn ? 'Exit kiosk mode' : 'Start kiosk mode'}
                </TapButton>
              )}
              {onStartOver && <TapButton onTap={onStartOver} disabled={busy} ariaLabel="Start over" className={small} downClass="!bg-sage !border-forest"><span aria-hidden>⌂</span>Start over</TapButton>}
              {onRefresh && <TapButton onTap={onRefresh} disabled={busy} ariaLabel="Refresh app" className={small} downClass="!bg-sage !border-forest"><span aria-hidden>↻</span>Refresh app</TapButton>}
              {onExitKiosk && <TapButton onTap={onExitKiosk} disabled={busy} ariaLabel="Exit kiosk" className={small} downClass="!bg-sage !border-forest"><span aria-hidden>⎋</span>Exit kiosk</TapButton>}
            </div>
            {kioskModeOn != null && onKioskMode && <div className="text-[19px] text-muted mt-3">{kioskModeOn ? 'Kiosk mode is ON (the tablet stays on the kiosk).' : 'Kiosk mode is off.'}</div>}
            <div className="mt-4 min-h-[56px]">{busy ? <div className="text-[22px] text-muted font-bold py-3 text-center">One moment…</div> : <ErrBox err={err} />}</div>
          </div>
        </div>
      </>
    );
  }

  if (!okPin || !data) {
    const keyCls = `rounded-[24px] bg-paper border-[3px] border-line shadow-[0_4px_0_#E0D8C6] font-extrabold text-ink transition-transform ${P ? 'h-[128px] text-[54px]' : 'h-[112px] text-[48px]'}`;
    const wordCls = `${keyCls} !text-muted ${P ? '!text-[28px]' : '!text-[26px]'}`;
    const add = (d: string) => { if (!busy) { setErr(null); setPin((x) => (x + d).slice(0, 12)); } };
    return (
      <>
        {topbar}
        <div className={P ? 'flex-1 min-h-0 flex flex-col px-10 pt-5 pb-[84px]' : 'flex-1 min-h-0 grid grid-cols-[1fr_480px] gap-8 px-[36px] pt-[10px] pb-10 items-center'}>
          <div className={P ? 'text-center flex flex-col items-center' : ''}>
            <div className={`${H1} ${P ? 'text-[50px]' : 'text-[52px]'}`}>Admin</div>
            <div className="text-[24px] text-muted mt-[10px]">Type the admin PIN</div>
            <div className={`mt-7 h-[116px] ${P ? 'w-[420px]' : 'w-[400px]'} rounded-[20px] border-[3px] grid place-items-center font-extrabold text-forest text-[52px] tracking-[.3em] ${pin ? 'border-forest bg-sage' : 'border-line-2 bg-paper'}`}>
              {'•'.repeat(pin.length)}
            </div>
            <div className="mt-5 min-h-[64px]">
              {busy ? <div className="text-[22px] text-muted font-bold py-3">Checking…</div> : <ErrBox err={err} />}
            </div>
          </div>
          <div className={`grid grid-cols-3 ${P ? 'gap-[18px] mt-auto' : 'gap-4'}`}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <KeyButton key={n} onKey={() => add(String(n))} className={keyCls}>{n}</KeyButton>)}
            <KeyButton onKey={() => { setErr(null); setPin((x) => x.slice(0, -1)); }} className={wordCls}>Delete</KeyButton>
            <KeyButton onKey={() => add('0')} className={keyCls}>0</KeyButton>
            <TapButton onTap={() => void open()} disabled={busy || pin.length < 4}
                       className={`${BTN_PRIMARY} ${P ? 'h-[128px]' : 'h-[112px]'} text-[30px]`} downClass="scale-[.97]">Open</TapButton>
          </div>
        </div>
      </>
    );
  }

  const labelOf = (key: string) => data.labels.find((l) => l.key === key)?.label ?? key;
  const setItem = (key: string, patch: Partial<KioskPantry['items'][number]>) => {
    setDirty(true); setErr(null);
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };
  const rows = (
    <div className={`flex flex-col ${P ? 'gap-3' : 'gap-[10px]'}`}>
      {items.map((it) => (
        <div key={it.key} className={`flex items-center gap-4 rounded-[20px] border-[3px] px-4 ${P ? 'h-[84px]' : 'h-[72px]'} ${it.needed ? 'border-forest bg-sage' : 'border-line bg-paper'}`}>
          <TapButton onTap={() => setItem(it.key, { needed: !it.needed })} ariaLabel={`${labelOf(it.key)}: ${it.needed ? 'needed' : 'not needed'}`}
                     className="flex-1 min-w-0 h-full flex items-center gap-4 text-left" downClass="opacity-70">
            <span className={`w-[52px] h-[52px] rounded-[14px] border-[3px] grid place-items-center flex-none text-[32px] font-black ${it.needed ? 'bg-forest border-forest text-paper' : 'bg-paper border-line-2 text-transparent'}`}>✓</span>
            <span className={`font-extrabold text-ink truncate ${P ? 'text-[28px]' : 'text-[26px]'}`}>{labelOf(it.key)}</span>
          </TapButton>
          <input value={it.qty} onChange={(e) => setItem(it.key, { qty: e.target.value })} placeholder="How many?" maxLength={40} disabled={!it.needed}
                 style={TEXT_SELECT} autoComplete="off"
                 className={`flex-none rounded-[14px] border-[3px] border-line-2 bg-paper px-4 text-[24px] text-ink outline-none focus:border-forest disabled:opacity-40 ${P ? 'w-[200px] h-[62px]' : 'w-[190px] h-[56px]'}`} />
        </div>
      ))}
    </div>
  );
  const side = (
    <div className="flex flex-col min-h-0">
      <div className="text-[22px] font-extrabold text-ink mb-2">Note</div>
      <textarea value={note} onChange={(e) => { setDirty(true); setErr(null); setNote(e.target.value.slice(0, 2000)); }} placeholder="Anything else the office should know"
                style={TEXT_SELECT}
                className={`w-full rounded-[20px] border-[3px] border-line-2 bg-paper px-5 py-4 text-[24px] text-ink resize-none outline-none focus:border-forest ${P ? 'h-[130px]' : 'h-[250px]'}`} />
      <ErrBox err={err} cls="mt-3" />
      <TapButton onTap={() => void save()} disabled={busy || !dirty} className={`${BTN_PRIMARY} w-full h-[96px] text-[30px] mt-4`} downClass="scale-[.99]">
        {busy ? 'Saving…' : dirty ? 'Save' : 'Saved'}
      </TapButton>
      {data.updatedAt && <div className="text-[19px] text-muted text-center mt-3">Last updated {nyWhen(data.updatedAt)}{data.updatedBy ? ` by ${data.updatedBy}` : ''}</div>}
    </div>
  );
  return (
    <>
      {topbar}
      <div className={`flex-1 min-h-0 overflow-y-auto ${P ? 'px-10 pt-2 pb-6' : 'px-[36px] pt-0 pb-5'}`}>
        <div className={`${H1} ${P ? 'text-[46px]' : 'text-[42px]'}`}>Pantry Stock</div>
        <div className={`text-[22px] text-muted ${P ? 'mt-2 mb-5' : 'mt-1 mb-4'}`}>Tap what the center needs, and about how many.</div>
        {P ? <>{rows}<div className="mt-5">{side}</div></> : <div className="grid grid-cols-[560px_1fr] gap-8">{rows}{side}</div>}
      </div>
    </>
  );
}

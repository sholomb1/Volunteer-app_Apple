/**
 * Oct 30 client (owner approved the new kiosk design — mockup /root/qa-shots/kiosk-proposal):
 * the quick drop-off kiosk, the default at the kiosk URL (the old detailed flow stays at ?classic=1).
 *
 *   code pad → "Hi Moshe K. #20" [Yes, that's me] [Not me]   (two drivers on one code: "Tap your name")
 *   → Where is this food from? (today's pickups first, + a different store, + store not on the list)
 *   → What did you bring? Trays · Boxes · Bags · Cases · Containers: each tap adds a line
 *     "Trays [−] 3 [+]" + Fleishig · Milchig · Pareve · Produce · Mixed · Not sure (no kind = Not sure)
 *   → Labels: N will print (round preview) [Print N labels] [Don't need labels]
 *   → Printing labels… (2 of 6; "Don't need labels" stops the rest — the drop-off is already saved)
 *   → Thank you! Any feedback? [Yes, tell us] [No thanks], 8-second countdown back to the start
 *   → Tell us … [Send] → the office (text + bell + problem reports).
 * 60 s with no touch on any screen → back to the start (not while printing; typing feedback waits longer).
 *
 * Laid out on a fixed design stage — 800×1280 when the tablet stands upright (portrait, the normal
 * way) and 1280×800 in landscape — scaled to fit the real screen, like the mockup, so a 1200×1920
 * tablet gets the same layout, just bigger.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE } from '../api'; // Nov 8 client: fresh start after each use
import { kiosk, type KioskLabel, type QuickLookupData, type CenterCard } from './kiosk-api';
import { CenterChoice, CenterHelpScreen, CenterNoShiftAsk, type CenterDone } from './center-help-card'; // Nov 4 Yakov: center help punch in / out
import { printLabelsStepwise, buildLabelTspl, kioskLabelFace } from './label-print'; // Oct 31 client: + print log
import { NameTagScanner } from './name-tag-scan';
import { TapButton, KeyButton, lastTap } from './tap-button';
import { useOutbox, queueJob, isOfflineError, noteOffline } from './offline-outbox'; // Dec 24 client: keeps working when Wi-Fi drops
import { LabelPage, LabelPreview } from './label-face';
import { IdleBoard, useIdleBoard } from './idle-board'; // Dec 24 client (mockup C): Pickups needed today + On the way, under the keypad
import { ModeRail, NewVolunteerScreen, NewStoreScreen, AdminScreen, PickupsNeededScreen, type KioskMode } from './kiosk-modes'; // Dec 23 client (#12): side menu; Dec 24: Pantry Stock behind Admin, + Pickups needed

// ---------------- design stage ----------------
type StageInfo = { portrait: boolean; W: number; H: number; k: number; x: number; y: number };
function measure(): StageInfo {
  const w = window.innerWidth || 800, h = window.innerHeight || 1280;
  const portrait = h >= w;
  const W = portrait ? 800 : 1280, H = portrait ? 1280 : 800;
  const k = Math.min(w / W, h / H);
  return { portrait, W, H, k, x: (w - W * k) / 2, y: (h - H * k) / 2 };
}
function useStage(): StageInfo {
  const [s, setS] = useState<StageInfo>(measure);
  useEffect(() => {
    const on = () => setS(measure());
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => { window.removeEventListener('resize', on); window.removeEventListener('orientationchange', on); };
  }, []);
  return s;
}

// ---------------- food ----------------
export type Container = 'tray' | 'box' | 'bag' | 'case' | 'container';
export type Kind = 'fleishig' | 'milchig' | 'pareve' | 'produce' | 'mixed' | 'notsure'; // Dec 24 client: + Produce
const CONTAINERS: Container[] = ['tray', 'box', 'bag', 'case', 'container'];
const CNAME: Record<Container, [string, string, string]> = {
  tray: ['Trays', 'tray', 'trays'], box: ['Boxes', 'box', 'boxes'], bag: ['Bags', 'bag', 'bags'],
  case: ['Cases', 'case', 'cases'], container: ['Containers', 'container', 'containers'],
};
const KINDS: Kind[] = ['fleishig', 'milchig', 'pareve', 'produce', 'mixed', 'notsure'];
const KNAME: Record<Kind, string> = { fleishig: 'Fleishig', milchig: 'Milchig', pareve: 'Pareve', produce: 'Produce', mixed: 'Mixed', notsure: 'Not sure' };
// Chip colours from the mockup (clay / sky / sage / amber / plain); Dec 24 client: + Produce (leaf green).
const KSTYLE: Record<Kind, { bg: string; fg: string; bd: string }> = {
  fleishig: { bg: '#F7E4D6', fg: '#8A4523', bd: '#EBC7AE' },
  milchig:  { bg: '#DCE9F0', fg: '#2B5470', bd: '#BCD3E1' },
  pareve:   { bg: '#E5EEE2', fg: '#2C5A3B', bd: '#CFE0CC' },
  produce:  { bg: '#EAF2D3', fg: '#4F6B12', bd: '#D3E3A6' },
  mixed:    { bg: '#FBEBC8', fg: '#7A5713', bd: '#F0D79C' },
  notsure:  { bg: '#FFFFFF', fg: '#6E7C70', bd: '#E0D8C6' },
};
const EMPTY_CARD: CenterCard = { onList: false, open: null, shifts: [], recent: [] }; // Dec 24: an older API sent no card back
const NOT_SURE_NOTE = "That's fine, our team will look into it.";

type Line = { id: number; place: string; container: Container; count: number; kind: Kind | null; open: boolean; note?: string; noteOpen?: boolean }; // Nov 8 client: + note
type Place = { key: string; pickupId: number | null; supplierId: number | null; otherName: string | null; label: string; sub: string; time: string; caterer?: string | null }; // Nov 6 client: + caterer
type Who = { volunteerId: number | null; name: string; firstName: string; unitNumber: number | null; guestPhone?: string };
type VendorOption = { supplierId: number; supplierName: string; city: string; steadyNames?: string[] }; // Dec 23 client: + its steadies' names
type NameCandidate = { volunteerId: number; name: string };

const plural = (c: Container, n: number) => (n === 1 ? CNAME[c][1] : CNAME[c][2]);
const orList = (a: string[]) => (a.length <= 1 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`);
const lineText = (l: Line) => `${l.count} ${plural(l.container, l.count)}${l.kind ? ` ${KNAME[l.kind].toLowerCase()}` : ''}`;
const shortName = (name: string) => {
  const p = name.trim().split(/\s+/).filter(Boolean);
  return p.join(' '); // Dec 10 client (review #10): full last names everywhere — never "Yermia H.".
};
const whoText = (w: Who | null) => (w ? `${w.volunteerId ? shortName(w.name) : w.name}${w.unitNumber != null ? ` #${w.unitNumber}` : ''}` : '');

function quickTime(time: string | null): string {
  if (!time) return '';
  const [h, m] = time.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function quickDay(date: string): string {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return date === today ? 'Today' : 'Yesterday';
}
/** Same date text the server prints on the label ("Fri, Oct 30"). */
const labelDate = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });

const QUICK_IDLE_MS = 60 * 1000;
const FEEDBACK_IDLE_MS = 3 * 60 * 1000; // typing feedback: wait longer, but never stay stuck forever
const THANKS_SECONDS = 8;

type Step =
  | { kind: 'code' }
  | { kind: 'confirm'; data: QuickLookupData }
  | { kind: 'names'; code: string; candidates: NameCandidate[] }
  | { kind: 'guest' }
  | { kind: 'pick' }
  | { kind: 'choose' } // Nov 4 Yakov: "I'm dropping off food" / "I'm here to help in the center"
  | { kind: 'center' } // Nov 4 Yakov: center help punch in / out
  | { kind: 'noShift' } // Dec 24 client: Help in the Center, no center help shift today → "Would you like to sign in?"
  | { kind: 'food' }
  | { kind: 'labels' }
  | { kind: 'printing' }
  | { kind: 'thanks' }
  | { kind: 'feedback' }
  | { kind: 'sent' };

// ---------------- icons (from the mockup) ----------------
const S = '#2C5A3B', F = '#E5EEE2';
function CIcon({ c, size }: { c: Container; size: number }) {
  const p = { width: size, height: size, viewBox: '0 0 96 96', fill: 'none', stroke: S, strokeWidth: 4, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (c === 'tray') return <svg {...p}><path d="M10 40h76l-8 26H18z" fill={F} /><path d="M6 40h84" /><path d="M24 32c4-6 10-6 14 0M44 30c4-6 10-6 14 0M62 32c3-5 8-5 11 0" strokeLinecap="round" /></svg>;
  if (c === 'box') return <svg {...p}><path d="M14 34l34-14 34 14v38L48 86 14 72z" fill={F} /><path d="M14 34l34 14 34-14M48 48v38" /></svg>;
  if (c === 'bag') return <svg {...p}><path d="M20 34h56l-5 50H25z" fill={F} /><path d="M36 34v-6a12 12 0 0124 0v6" strokeLinecap="round" /></svg>;
  if (c === 'case') return <svg {...p}><rect x="12" y="52" width="34" height="30" fill={F} /><rect x="50" y="52" width="34" height="30" fill={F} /><rect x="31" y="20" width="34" height="30" fill={F} /><path d="M12 62h34M50 62h34M31 30h34" /></svg>;
  // container: a round deli container with its lid
  return <svg {...p}><path d="M22 42h52l-6 40H28z" fill={F} /><rect x="16" y="30" width="64" height="12" rx="4" fill="#fff" /><path d="M32 56h32" strokeLinecap="round" /></svg>;
}
function StoreIcon({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke={S} strokeWidth={3} strokeLinejoin="round" aria-hidden><path d="M6 18l4-10h28l4 10z" fill="#fff" /><path d="M8 18v22h32V18" /><path d="M20 40V28h8v12" /></svg>;
}
function PrinterIcon() {
  return <svg width={120} height={120} viewBox="0 0 120 120" fill="none" stroke={S} strokeWidth={5} strokeLinejoin="round" aria-hidden><rect x="30" y="14" width="60" height="30" fill="#fff" /><rect x="12" y="44" width="96" height="44" rx="10" fill={F} /><rect x="30" y="72" width="60" height="38" fill="#fff" /><path d="M40 84h40M40 96h28" strokeLinecap="round" /></svg>;
}
function Ring({ left, of }: { left: number; of: number }) {
  const C = 2 * Math.PI * 20, f = Math.max(0, left) / of;
  return (
    <svg width={48} height={48} viewBox="0 0 48 48" aria-hidden>
      <circle cx="24" cy="24" r="20" stroke="#EAE3D4" strokeWidth="5" fill="none" />
      <circle cx="24" cy="24" r="20" stroke={S} strokeWidth="5" fill="none" strokeDasharray={C} strokeDashoffset={C * (1 - f)} transform="rotate(-90 24 24)" strokeLinecap="round" />
      <text x="24" y="30" textAnchor="middle" fontSize="17" fontWeight="800" fill="#1C2A21">{left}</text>
    </svg>
  );
}

// ---------------- shared bits (mockup classes → Tailwind) ----------------
const BTN_PRIMARY = 'rounded-[22px] bg-forest text-paper font-extrabold inline-flex items-center justify-center gap-3 shadow-[0_6px_0_#1E3F29] disabled:opacity-35 disabled:shadow-none active:translate-y-[2px]';
const BTN_OUTLINE = 'rounded-[22px] bg-paper text-forest border-[3px] border-forest font-extrabold inline-flex items-center justify-center';
const BTN_QUIET = 'rounded-[16px] bg-paper text-muted border-2 border-line-2 font-extrabold inline-flex items-center justify-center px-[26px]';
const LINK = 'text-[19px] font-extrabold text-muted underline underline-offset-4 py-[10px] px-1';
const H1 = 'font-extrabold text-forest leading-[1.08] tracking-[-.01em]';

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-[10px] bg-paper border-2 border-line rounded-full px-4 py-[9px] text-[18px] font-extrabold text-ink whitespace-nowrap max-w-[330px] overflow-hidden">{children}</span>;
}
function WhoChip({ who }: { who: Who | null }) {
  if (!who) return null;
  return <Chip><span className="w-3 h-3 rounded-full bg-forest flex-none" />{whoText(who)}</Chip>;
}

// ======================================================================
// Dec 24 bug (drivers re-did a finished drop-off: same food saved 3 times, 9 labels): this tablet remembers the last
// drop-off it saved (survives the page reload after each use). Used for "You already dropped off at …" on the store
// screen, and to stop the same drop-off being saved again within 3 minutes by mistake.
const LAST_DROP_KEY = 'zlz-kiosk-last-dropoff';
type LastDrop = { who: string; at: number; stores: string; sig: string };
const nyClock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const nyDayOf = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
function readLastDrop(): LastDrop | null {
  try { const v = JSON.parse(localStorage.getItem(LAST_DROP_KEY) || 'null'); return v && typeof v.at === 'number' ? v as LastDrop : null; } catch { return null; }
}
function writeLastDrop(v: LastDrop) { try { localStorage.setItem(LAST_DROP_KEY, JSON.stringify(v)); } catch { /* private mode: no memory */ } }
const whoKey = (w: { volunteerId: number | null; name: string } | null) => (w ? (w.volunteerId ? `v:${w.volunteerId}` : `g:${w.name.trim().toLowerCase()}`) : '');

// Dec 24 client: kiosk mode on / off moved from the small corner button (KioskApp) into Admin.
// Dec 24 client: + the "?" help's Admin buttons (Refresh app, Exit kiosk) live in Admin now.
// Dec 24 client: signing in needs the server (a typed code alone could credit the wrong driver or close the wrong pickup).
const OFFLINE_SHEET = "No internet right now, so we can't look up your code. Please write your name on the sheet.";

export function QuickKiosk({ secret, kioskModeOn, onKioskMode, onRefresh, onExitKiosk }: {
  secret: string; kioskModeOn?: boolean; onKioskMode?: (on: boolean) => void; onRefresh?: () => void; onExitKiosk?: () => void;
}) {
  const stage = useStage();
  const P = stage.portrait;
  // Dec 24 client: "the kiosk keeps working when Wi-Fi drops" — banner, saved drop-offs / punches, "Sent ✓".
  const outbox = useOutbox(secret);
  const [queued, setQueued] = useState(false); // this drop-off was saved on the tablet (no internet)
  const [step, setStep] = useState<Step>({ kind: 'code' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [rows, setRows] = useState<Place[]>([]);            // the driver's pickups (today / yesterday)
  const [stores, setStores] = useState<VendorOption[]>([]);
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [newStore, setNewStore] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);        // stores food came from, in order
  const [cur, setCur] = useState<string | null>(null);      // the store on the food screen
  const [lines, setLines] = useState<Line[]>([]);
  const [labels, setLabels] = useState<KioskLabel[]>([]);
  const [dropoffId, setDropoffId] = useState<number | null>(null);
  const dropoffRef = useRef<number | null>(null); // Oct 31 client: print log (state is one render late)
  const [printed, setPrinted] = useState(0);
  const [printState, setPrintState] = useState<'printing' | 'err' | 'browser'>('printing');
  const [left, setLeft] = useState(THANKS_SECONDS);
  // Nov 18 Yakov: guests, on the thank-you screen: "Want to join? Text me a sign-up link."
  const [join, setJoin] = useState<{ open: boolean; phone: string; busy: boolean; sent: boolean; err: string | null }>({ open: false, phone: '', busy: false, sent: false, err: null });
  const sendJoin = async (phoneRaw: string) => {
    if (!dropoffRef.current) return;
    setLeft(20);
    setJoin((j) => ({ ...j, busy: true, err: null }));
    try { await kiosk.joinLink(secret, { dropoffId: dropoffRef.current, phone: phoneRaw }); setJoin((j) => ({ ...j, busy: false, sent: true })); setLeft(6); }
    catch (e: any) { setJoin((j) => ({ ...j, busy: false, err: e?.message || "Couldn't send. Please ask the office." })); }
  };
  const [fb, setFb] = useState('');
  // Dec 26 owner ("feedback should ask nuber if no vol ask full name and num"): Feedback from the side menu (nobody
  // signed in) asks the volunteer number; "I'm not a volunteer" asks full name + phone instead. One or the other.
  // Dec 26 owner ("feedback use last 4 of phone likew all sign in"): the 4-digit code (was the volunteer number);
  // two people share it → fbPick = "Which one are you?" (short names from the server).
  const [fbCode, setFbCode] = useState('');
  const [fbPick, setFbPick] = useState<{ volunteerId: number; name: string }[] | null>(null);
  const [fbNotVol, setFbNotVol] = useState(false);
  const [fbName, setFbName] = useState('');
  const [fbPhone, setFbPhone] = useState('');
  const [scanning, setScanning] = useState(false);
  const tagHandler = useRef<((token: string) => void) | null>(null); // Dec 24 client: Pickups needed → Accept scans a name tag
  const [savedText, setSavedText] = useState('');
  const [center, setCenter] = useState<CenterCard | null>(null); // Nov 4 Yakov
  const [centerDone, setCenterDone] = useState<CenterDone | null>(null); // Dec 24: signed in from "no shift today"
  // Dec 23 client (#12): side menu. Driver opens first; every return to the start goes back to Driver.
  const [mode, setMode] = useState<KioskMode>('driver');
  const [modeTyped, setModeTyped] = useState(false); // something typed on a side-menu form → idle waits longer (like feedback)
  const [sentMsg, setSentMsg] = useState<{ title: string; sub: string } | null>(null);
  const [pickupsFocus, setPickupsFocus] = useState<number | null>(null); // Dec 24 (mockup C): tapped on the idle screen
  const [modeKey, setModeKey] = useState(0); // Dec 24 bug: a tap on the choice you're on starts it fresh (Admin asks for the PIN again)

  // Dec 24 bug (a driver finished only one of his two pickups; the other store stayed open 5 days): saving with one of
  // his pickups left out asks first. Go back → the store list (the one left is on top); Save anyway → saves.
  const [skipAsk, setSkipAsk] = useState<{ print: boolean; names: string[] } | null>(null);
  // Dec 24: the server's last drop-off for this driver (any tablet). undefined = the server didn't say → this tablet's memory.
  const [serverLast, setServerLast] = useState<{ at: string; stores: string[] } | null | undefined>(undefined);
  const requestId = useRef<string | null>(null); // Oct 9 client: one id per drop-off → saved once
  const saving = useRef(false);
  const fbSending = useRef(false); // Dec 24 bug: a fast double tap sent feedback twice
  const repeatOk = useRef<string | null>(null); // Dec 24: the repeat they confirmed by tapping again
  const stopPrint = useRef(false);
  const lineSeq = useRef(1);
  const linesBox = useRef<HTMLDivElement>(null);

  // Nov 8 client: "maybe it should totally refresh after each time" — after someone used the kiosk, going back
  // to the start reloads the whole page (fresh screen + newest version, no tablet restart needed). Only when our
  // server answers within 3 s; otherwise (internet down) it just clears the screen, so it never lands on an error page.
  const usedSinceLoad = useRef(false);
  useEffect(() => { if (step.kind !== 'code' || mode !== 'driver') usedSinceLoad.current = true; }, [step.kind, mode]);
  async function freshStart() {
    if (!usedSinceLoad.current) return resetAll();
    resetAll();
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3000);
      const r = await fetch(`${API_BASE.replace(/\/$/, '')}/api/health`, { cache: 'no-store', signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) window.location.reload();
    } catch { /* offline / slow: stay on the cleared screen */ }
  }
  function resetAll() {
    requestId.current = null; saving.current = false; stopPrint.current = true; repeatOk.current = null;
    setStep({ kind: 'code' }); setCode(''); setBusy(false); setErr(null); setWho(null);
    setRows([]); setStores([]); setSearch(''); setShowAll(false); setNewStore(null);
    setGuestName(''); setGuestPhone(''); setPlaces([]); setCur(null); setLines([]);
    setLabels([]); setDropoffId(null); dropoffRef.current = null; setPrinted(0); setPrintState('printing'); setFb(''); setSavedText('');
    setFbCode(''); setFbPick(null); setFbNotVol(false); setFbName(''); setFbPhone(''); // Dec 26 owner
    setScanning(false); setCenter(null); setCenterDone(null); tagHandler.current = null; setQueued(false);
    setMode('driver'); setModeTyped(false); setSentMsg(null); setSkipAsk(null); setServerLast(undefined); setPickupsFocus(null);
  }
  // Dec 23 client (#12): a tap on the side menu — a clean screen for that choice.
  function pickMode(m: KioskMode) {
    if (busy) return;
    resetAll();
    setMode(m);
    setModeKey((k) => k + 1);
    if (m === 'feedback') setStep({ kind: 'feedback' });
  }
  // Dec 24 client (mockup C): the idle Driver screen's bottom lists (polled only on that screen, never offline).
  const board = useIdleBoard(secret, mode === 'driver' && step.kind === 'code', outbox.offline);
  function openPickupsFrom(id: number | null) { if (busy) return; pickMode('pickups'); setPickupsFocus(id); }
  const modeDone = (title: string, sub: string) => { setSentMsg({ title, sub }); setModeTyped(false); setStep({ kind: 'sent' }); };

  // 60 s with no touch → back to the start. Not while printing (the thank-you follows by itself);
  // typing feedback waits 3 minutes. Thank-you / sent have their own short timers.
  useEffect(() => {
    if (step.kind === 'code' && !code && !err && mode === 'driver') return;
    if (step.kind === 'printing' || step.kind === 'thanks' || step.kind === 'sent') return;
    const fbTyped = !!(fb.trim() || fbCode || fbName.trim() || fbPhone); // Dec 27: the 4 digits or name/phone count as typing too
    const ms = (step.kind === 'feedback' && fbTyped) || (modeTyped && step.kind === 'code') ? FEEDBACK_IDLE_MS : QUICK_IDLE_MS;
    let t: ReturnType<typeof setTimeout> | null = null;
    const reset = () => { if (t) clearTimeout(t); t = setTimeout(() => void freshStart(), ms); };
    reset();
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'input'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => { if (t) clearTimeout(t); events.forEach((e) => window.removeEventListener(e, reset)); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, code, err, step.kind === 'feedback' && !!(fb.trim() || fbCode || fbName.trim() || fbPhone), mode, modeTyped]);

  // Thank-you: visible 8-second countdown back to the start.
  useEffect(() => {
    if (step.kind !== 'thanks') return;
    setLeft(THANKS_SECONDS);
    const t = setInterval(() => setLeft((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, [step.kind]);
  useEffect(() => { if (step.kind === 'thanks' && left <= 0) void freshStart(); }, [left, step.kind]);
  // "Thanks, we got it." → start after 3 seconds.
  useEffect(() => {
    if (step.kind !== 'sent') return;
    const t = setTimeout(() => void freshStart(), 3000);
    return () => clearTimeout(t);
  }, [step.kind]);

  // ---------- sign in ----------
  function loadPicks(d: QuickLookupData) {
    // Nov 8 client: a new sign-in always starts empty — nothing from the person before (store, food lines, note).
    setPlaces([]); setCur(null); setLines([]); setLabels([]); setDropoffId(null); dropoffRef.current = null; requestId.current = null;
    // Hide pickups more than 2 hours away; newest first.
    const nowNY = new Date().toLocaleString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 16).replace(' ', 'T');
    const soon = new Date(Date.parse(nowNY + ':00Z') + 2 * 3600e3).toISOString().slice(0, 16);
    const ps = (d.pickups ?? [])
      .map((p) => ({ ...p, at: `${p.date}T${p.time ?? '00:00'}` }))
      .filter((p) => p.at <= soon)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    setRows(ps.map((p) => ({
      key: p.pickupId != null ? `p:${p.pickupId}` : `s:${p.supplierId}`, pickupId: p.pickupId ?? null, supplierId: p.supplierId, otherName: null, label: p.label, // Dec 23: a drop-off store has no pickup
      sub: [quickDay(p.date), quickTime(p.time)].filter(Boolean).join(' '), time: quickTime(p.time),
      caterer: p.caterer ?? null,
    })));
    setStores(d.allSuppliers ?? []);
    setServerLast(d.lastDropoff); setSkipAsk(null);
    setShowAll(false); setSearch(''); setNewStore(null);
    setWho({ volunteerId: d.volunteerId, name: d.name, firstName: d.firstName || d.name.split(' ')[0], unitNumber: d.unitNumber ?? null });
    // Nov 4 Yakov: a center helper gets the punch in / out card; with pickups today, first the choice.
    setCenter(d.center ?? null);
    // Nov 8 client: always the store screen first; Center help is on it (big with a shift today / punched in, else small).
    pickOpenedAt.current = Date.now(); // set now, not after the screen draws (a leftover tap arrives in between)
    setStep({ kind: 'pick' });
  }

  // Dec 23 client (#12): signed in from "Help in the Center" → straight to the punch in / out card.
  // Dec 24 client (owner): never "not on the center help schedule". This mode signs in with forCenter, so the
  // server sends the card for anyone; with a shift today (or punched in now) → the card, else
  // "You don't have a shift today. Would you like to sign in?".
  function signedIn(d: QuickLookupData) {
    loadPicks(d);
    if (mode !== 'center') return;
    const c = d.center ?? null;
    setCenterDone(null);
    if (c && (c.open || c.shiftToday || c.shifts.some((s) => s.today))) setStep({ kind: 'center' });
    else setStep({ kind: 'noShift' });
  }

  async function lookup(c: string, resolveVolunteerId?: number) {
    setBusy(true); setErr(null);
    try {
      const r = await kiosk.quickLookup(secret, { code: c, resolveVolunteerId, ...(mode === 'center' ? { forCenter: true } : {}) });
      if (r.data.needsPick) { setStep({ kind: 'names', code: c, candidates: r.data.candidates ?? [] }); return; }
      // Two drivers on one code: tapping the name is the confirmation.
      if (resolveVolunteerId) signedIn(r.data);
      else setStep({ kind: 'confirm', data: r.data });
    } catch (e: any) {
      setErr(isOfflineError(e) ? (noteOffline(), OFFLINE_SHEET) : e?.status === 404 ? "We don't know that code. Try again." : (e?.message || 'Something went wrong. Please try again.'));
      setCode('');
    } finally { setBusy(false); }
  }
  // Oct 30 client: a scanned name tag = the same as typing the 4 digits (the tag already says who).
  async function lookupTag(token: string) {
    setScanning(false); setBusy(true); setErr(null);
    try { signedIn((await kiosk.quickLookupQr(secret, token, mode === 'center')).data); }
    catch (e: any) { setErr(isOfflineError(e) ? (noteOffline(), OFFLINE_SHEET) : e?.message || "This name tag wasn't recognized. Please type your 4-digit code."); }
    finally { setBusy(false); }
  }
  function addDigit(d: string) {
    if (busy || step.kind !== 'code') return;
    setErr(null);
    setCode((prev) => {
      const next = (prev + d).slice(0, 4);
      if (next.length === 4 && prev.length < 4) setTimeout(() => lookup(next), 80);
      return next;
    });
  }
  function backspace() { if (step.kind !== 'code') return; setErr(null); setCode((p) => p.slice(0, -1)); }
  function clearCode() { setErr(null); setCode(''); setStep({ kind: 'code' }); }

  useEffect(() => {
    if (step.kind !== 'code' && step.kind !== 'confirm') return;
    if (mode !== 'driver' && mode !== 'center') return; // Dec 23 client (#12): not on the side-menu forms
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); addDigit(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); backspace(); }
      else if (e.key === 'Escape') { e.preventDefault(); clearCode(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, busy, mode]);

  async function startGuest() {
    if (!guestName.trim()) { setErr('Please enter your name.'); return; }
    setBusy(true); setErr(null);
    try {
      const r = await kiosk.quickStores(secret);
      setWho({ volunteerId: null, name: guestName.trim(), firstName: guestName.trim().split(/\s+/)[0], unitNumber: null, guestPhone: guestPhone.trim() });
      setRows([]); setStores(r.data); setShowAll(true); setSearch(''); setNewStore(null);
      setStep({ kind: 'pick' });
    } catch (e: any) { setErr(isOfflineError(e) ? (noteOffline(), OFFLINE_SHEET) : e?.message || 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  }

  // ---------- stores + food ----------
  const usedPlaces = useMemo(() => new Set(lines.map((l) => l.place)), [lines]);
  // Nov 8 client: "why is it choosing the store before I choose?" — the tap on the screen before
  // ("Yes, that's me") also landed on the store list that opened under the finger (381 Viola, 13 times
  // in one day). Taps in the first 0.8 s after the store screen opens are ignored.
  const pickOpenedAt = useRef(0);
  useEffect(() => { if (step.kind === 'pick' || step.kind === 'choose') pickOpenedAt.current = Date.now(); }, [step.kind]);
  // Nov 8 client: tap the store chip on the food screen → the store list; the food already counted moves to the new store.
  const changing = useRef<string | null>(null);
  function changeStore() { if (!cur) return; changing.current = cur; setSearch(''); setShowAll(true); setNewStore(null); setErr(null); setStep({ kind: 'pick' }); }
  function choose(p: Place) {
    if (Date.now() - pickOpenedAt.current < 800 || Date.now() - lastTap.at < 900) return; // Nov 8 client: counted from the tap itself too
    const from = changing.current; changing.current = null;
    if (from && from !== p.key) {
      setLines((ls) => ls.map((l) => (l.place === from ? { ...l, place: p.key } : l)));
      setPlaces((ps) => { const rest = ps.filter((x) => x.key !== from && x.key !== p.key); const i = ps.findIndex((x) => x.key === from); rest.splice(Math.max(0, Math.min(i, rest.length)), 0, p); return rest; });
      setCur(p.key); setSearch(''); setShowAll(false); setNewStore(null); setErr(null);
      setStep({ kind: 'food' });
      return;
    }
    setPlaces((ps) => (ps.some((x) => x.key === p.key) ? ps : [...ps, p]));
    setCur(p.key);
    setSearch(''); setShowAll(false); setNewStore(null); setErr(null);
    setStep({ kind: 'food' });
  }
  function leaveFood() {
    // A store with no food lines is dropped again.
    setPlaces((ps) => ps.filter((p) => p.key !== cur || usedPlaces.has(p.key)));
    setShowAll(false); setErr(null);
    setStep({ kind: 'pick' });
  }
  function addLine(c: Container) {
    if (!cur) return;
    const id = lineSeq.current++;
    setLines((ls) => [...ls.map((l) => (l.kind ? { ...l, open: false } : l)), { id, place: cur, container: c, count: 1, kind: null, open: true }]);
    setTimeout(() => { const b = linesBox.current; if (b) b.scrollTop = b.scrollHeight; }, 0);
  }
  function bump(id: number, d: number) {
    setLines((ls) => ls.flatMap((l) => (l.id !== id ? [l] : l.count + d <= 0 ? [] : [{ ...l, count: Math.min(300, l.count + d) }])));
  }
  function setKind(id: number, k: Kind) { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, kind: k, open: false } : l))); }
  // Nov 8 client: "Add note" on a line — printed on that line's labels.
  function setNote(id: number, note: string) { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, note: note.slice(0, 48) } : l))); }
  function noteOpen(id: number, v: boolean) { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, noteOpen: v, note: v ? l.note : (l.note ?? '').trim() } : l))); }
  function reopen(id: number) { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, open: true } : { ...l, open: l.kind ? false : l.open }))); }

  const live = lines.filter((l) => l.count > 0);
  const total = live.reduce((n, l) => n + l.count, 0);
  const curPlace = places.find((p) => p.key === cur) ?? null;
  const placeOrder = (k: string) => places.findIndex((p) => p.key === k);
  const ordered = [...live].sort((a, b) => placeOrder(a.place) - placeOrder(b.place) || a.id - b.id);
  const summaryOf = (ls: Line[]) => {
    const multi = new Set(ls.map((l) => l.place)).size > 1;
    const out: string[] = [];
    let last = '';
    for (const l of ls) {
      if (multi && l.place !== last) { out.push(places.find((p) => p.key === l.place)?.label ?? ''); last = l.place; }
      out.push(lineText(l));
    }
    return out.filter(Boolean).join(' · ');
  };

  // ---------- save + print ----------
  async function finish(print: boolean, sure = false) {
    if (!who || ordered.length === 0 || saving.current) return;
    // Dec 24 bug: 2+ of his pickups on the screen, food from some of them, one left out → ask first.
    const minePickups = rows.filter((r) => r.pickupId != null);
    const leftOut = minePickups.filter((r) => !usedPlaces.has(r.key));
    if (!sure && !requestId.current && minePickups.length >= 2 && leftOut.length > 0 && leftOut.length < minePickups.length) {
      setSkipAsk({ print, names: [...new Set(leftOut.map((r) => r.label))] });
      return;
    }
    // Dec 24 bug: the same drop-off (same person, same stores + food) saved again within 3 minutes = a mistake;
    // say so first. A second tap saves it anyway (really more of the same food).
    const sig = ordered.map((l) => `${places.find((x) => x.key === l.place)?.label ?? ''}|${l.container}|${l.count}|${l.kind ?? ''}`).sort().join(';');
    const prev = readLastDrop();
    if (!requestId.current && prev && prev.who === whoKey(who) && prev.sig === sig && Date.now() - prev.at < 3 * 60_000 && repeatOk.current !== sig) {
      repeatOk.current = sig;
      setErr(`This drop-off was already saved at ${nyClock(prev.at)}. Nothing more to do. If this is more food, tap again.`);
      return;
    }
    saving.current = true;
    if (!requestId.current) requestId.current = (globalThis.crypto as any)?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setBusy(true); setErr(null);
    const body = {
      volunteerId: who.volunteerId, guestName: who.volunteerId ? undefined : who.name, guestPhone: who.guestPhone || undefined,
      items: ordered.map((l) => {
        const p = places.find((x) => x.key === l.place)!;
        return { pickupId: p.pickupId, supplierId: p.supplierId, otherName: p.otherName, count: l.count,
                 container: l.container, kind: l.kind ? KNAME[l.kind].toLowerCase() : null, note: l.note?.trim() || null };
      }),
    };
    const tappedAt = Date.now();
    const storesText = [...new Set(ordered.map((l) => places.find((x) => x.key === l.place)?.label ?? ''))].filter(Boolean).join(', ');
    try {
      const r = await kiosk.quickFinish(secret, { ...body, clientRequestId: requestId.current ?? undefined, printLabels: print });
      setDropoffId(r.data.dropoffId); dropoffRef.current = r.data.dropoffId;
      writeLastDrop({ who: whoKey(who), at: Date.now(), sig, stores: storesText });
      setSavedText(summaryOf(ordered.map((l) => ({ ...l, kind: l.kind ?? 'notsure' }))));
      if (print && r.data.labels.length) {
        setLabels(r.data.labels);
        void runPrint(r.data.labels, 0);
      } else {
        setStep({ kind: 'thanks' });
      }
    } catch (e: any) {
      // Dec 24 client: no internet → the drop-off is saved on this tablet and sent (once, same clientRequestId) when
      // it's back, dated when they tapped. No labels: the printer needs the network too.
      if (isOfflineError(e) && requestId.current) {
        queueJob('finish', requestId.current, body, tappedAt);
        writeLastDrop({ who: whoKey(who), at: tappedAt, sig, stores: storesText });
        setSavedText(summaryOf(ordered.map((l) => ({ ...l, kind: l.kind ?? 'notsure' }))));
        setQueued(true); setLabels([]);
        setStep({ kind: 'thanks' });
        return;
      }
      setErr(e?.message || 'Something went wrong. Please try again.');
    } finally { setBusy(false); saving.current = false; }
  }
  async function runPrint(all: KioskLabel[], from: number) {
    stopPrint.current = false;
    setPrinted(from); setPrintState('printing'); setStep({ kind: 'printing' });
    const res = await printLabelsStepwise(all.slice(from), {
      kioskSecret: secret,
      onProgress: (n) => { if (!stopPrint.current) setPrinted(from + n); },
      stopped: () => stopPrint.current,
    });
    logPrint(all.slice(from), res); // Oct 31 client: print log (never blocks the kiosk)
    if (stopPrint.current) return; // "Don't need labels" / start over already moved on
    if (!res.ok) { console.warn('[kiosk] label print failed:', res.error ?? 'unknown'); setPrinted(from + res.printed); setPrintState('err'); return; }
    if (res.transport === 'browser') { setPrintState('browser'); return; }
    setStep({ kind: 'thanks' });
  }
  /** Oct 31 client: tell the office what was sent to the printer and what happened (Kiosk Activity → Printed labels). */
  function logPrint(sent: KioskLabel[], res: { transport: 'relay' | 'tcp' | 'browser'; ok: boolean; printed: number; stopped?: boolean; error?: string }) {
    try {
      const faces = sent.slice(0, 60).map((lb) => {
        const f = kioskLabelFace(lb);
        return { store: f.store, date: f.date, kind: f.kind, container: f.container, count: f.count, ...(f.note.length ? { note: f.note.join(' ') } : {}),
                 ...(f.caterer ? { caterer: true, sub: f.sub } : {}) }; // Nov 6 client: the log shows it was a caterer label
      });
      const commands = sent[0] ? new TextDecoder().decode(buildLabelTspl(sent[0])).slice(0, 4000) : null;
      void kiosk.printLog(secret, {
        dropoffId: dropoffRef.current, transport: res.transport, ok: res.ok, printed: res.printed, total: sent.length,
        stopped: !!res.stopped || stopPrint.current, error: res.error ?? null,
        layout: sent[0] && kioskLabelFace(sent[0]).isKind ? 'round' : 'classic', faces, commands,
      }).catch(() => undefined);
    } catch { /* logging must never stop a drop-off */ }
  }
  function skipLabels() { stopPrint.current = true; setStep({ kind: 'thanks' }); }

  async function sendFeedback(pickVolunteerId?: number) {
    const text = fb.trim();
    if (!text || busy || fbSending.current) return;
    // Dec 26 owner: nobody signed in → the last 4 digits of the phone (like the sign-in), or full name + phone.
    let from: { code?: string; pickVolunteerId?: number; reporterName?: string; reporterPhone?: string } = {};
    if (!who) {
      if (fbNotVol) {
        const nm = fbName.trim().replace(/\s+/g, ' ');
        const d = fbPhone.replace(/\D/g, '');
        if (nm.split(' ').length < 2) { setErr('Please type your full name (first and last).'); return; }
        if (!(d.length === 10 || (d.length === 11 && d.startsWith('1')))) { setErr('Please type your 10-digit phone number.'); return; }
        from = { reporterName: nm, reporterPhone: fbPhone.trim() };
      } else {
        if (fbCode.length !== 4) { setErr("Please type the last 4 digits of your phone, or tap \"I'm not a volunteer\"."); return; }
        from = { code: fbCode, ...(pickVolunteerId ? { pickVolunteerId } : {}) };
      }
    }
    fbSending.current = true; setBusy(true); setErr(null);
    try {
      await kiosk.feedback(secret, { dropoffId, volunteerId: who?.volunteerId ?? null, name: who?.name ?? null, text, ...from });
      setStep({ kind: 'sent' });
    } catch (e: any) {
      // Dec 26 owner: two people have this code → "Which one are you?" (tap a name = send again with that person).
      if (e?.status === 409 && e?.body?.error === 'needs_pick' && Array.isArray(e.body.candidates) && e.body.candidates.length) {
        setFbPick(e.body.candidates.map((c: any) => ({ volunteerId: Number(c.volunteerId), name: String(c.name ?? '') })));
      } else setErr(e?.message || 'Could not send. Please try again.');
    }
    finally { setBusy(false); fbSending.current = false; }
  }

  // ======================================================================
  // Screens
  const topbar = (leftEl: React.ReactNode, right: React.ReactNode) => (
    <div className={`flex-none flex items-center justify-between ${P ? 'h-[88px] pl-[28px]' : 'h-[84px] pl-[36px]'} pr-[76px]`}>
      <div className="flex-none">{leftEl ?? <span className="text-[22px] font-extrabold text-forest tracking-[.01em]">{showRail ? "Zeh L'Zeh" : "Zeh L'Zeh drop-off"}</span>}</div>
      {/* Dec 24 client: offline banner / "Sent ✓" (in the top bar, so it never covers a button) */}
      {outbox.offline ? (
        <div data-kiosk-offline role="status" className="flex-1 min-w-0 mx-4 flex items-center gap-3 rounded-[16px] bg-[#FFF1D6] border-[3px] border-[#F0C987] px-4 py-[6px] text-[#7A4B12]">
          <span className="text-[24px] leading-none flex-none" aria-hidden>📶</span>
          <span className="min-w-0 text-[17px] font-extrabold leading-[1.2]">
            No internet. We'll save your drop-off and send it when it's back{outbox.waiting ? ` · ${outbox.waiting} waiting` : ''}
          </span>
        </div>
      ) : outbox.sent ? (
        <div data-kiosk-sent role="status" className="mx-4 rounded-[16px] bg-sage border-[3px] border-sage-line px-5 py-[6px] text-[20px] font-extrabold text-forest">Sent ✓</div>
      ) : outbox.waiting ? (
        <div className="mx-4 text-[17px] font-bold text-muted">Sending saved drop-off…</div>
      ) : null}
      <div className="flex-none flex items-center gap-[14px]">{right}</div>
    </div>
  );
  const startOver = <button type="button" onClick={() => void freshStart()} className={LINK}>Start over</button>;
  // Dec 23 client (#12): the side menu shows on the start screens (Driver / Help in the Center code pad, the side-menu forms,
  // Feedback); once someone goes on (stores, food, labels, center card…) the screen is full width as before.
  const showRail = step.kind === 'code' || step.kind === 'confirm' || (mode === 'feedback' && step.kind === 'feedback');
  const R = showRail;
  const errBox = (cls = '') => err && <div className={`text-clay text-[22px] font-bold text-center bg-clay/10 rounded-[16px] py-3 px-5 ${cls}`}>{err}</div>;

  let body: React.ReactNode;

  if (step.kind === 'code' && mode === 'volunteer') {
    body = <NewVolunteerScreen key={modeKey} secret={secret} P={P} topbar={topbar(null, null)} onDone={modeDone} onTyped={setModeTyped} />;
  } else if (step.kind === 'code' && mode === 'store') {
    body = <NewStoreScreen key={modeKey} secret={secret} P={P} topbar={topbar(null, null)} onDone={modeDone} onTyped={setModeTyped} />;
  } else if (step.kind === 'code' && mode === 'pickups') {
    body = <PickupsNeededScreen key={modeKey} secret={secret} P={P} topbar={topbar(null, null)} onFinish={() => void freshStart()} initialPickupId={pickupsFocus}
                                onScanTag={(h) => { tagHandler.current = h; setScanning(true); }} />;
  } else if (step.kind === 'code' && mode === 'admin') {
    body = <AdminScreen key={modeKey} secret={secret} P={P} topbar={topbar(null, null)} onDone={modeDone} onTyped={setModeTyped}
                        kioskModeOn={kioskModeOn} onKioskMode={onKioskMode && ((on) => { resetAll(); onKioskMode(on); })}
                        onStartOver={() => void freshStart()} onRefresh={onRefresh} onExitKiosk={onExitKiosk} />;
  } else if (step.kind === 'code' || step.kind === 'confirm') {
    const confirm = step.kind === 'confirm' ? step.data : null;
    const isCenter = mode === 'center';
    // Dec 24 client (mockup C): the bottom section shows on the Driver start screen when either list has something.
    // While it shows the keys are smaller (owner OK: about 100 px portrait / 84 px landscape at least) and the
    // portrait gap under "I'm new / I have no code" is closed; both lists empty → the normal sizes below.
    const B = !confirm && mode === 'driver' && board.has;
    const keyCls = `rounded-[24px] bg-paper border-[3px] border-line shadow-[0_4px_0_#E0D8C6] font-extrabold text-ink transition-transform ${P ? (confirm ? 'h-[112px] text-[58px]' : B ? 'h-[108px] text-[54px]' : 'h-[142px] text-[58px]') : B ? 'h-[96px] text-[46px]' : R ? 'h-[120px] text-[48px]' : 'h-[128px] text-[50px]'}`;
    const wordCls = `${keyCls} !text-muted ${P ? '!text-[28px]' : '!text-[26px]'}`;
    const keypad = (
      <div className={`grid grid-cols-3 ${P ? (B ? 'gap-[18px] flex-none mt-[22px]' : 'gap-[18px] self-end') : 'gap-4'} ${confirm ? 'opacity-35 pointer-events-none' : ''}`}>
        {/* Dec 24 client: keys count on touch (KeyButton) — fast typing lost a digit with TapButton (counts on lift). */}
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <KeyButton key={n} onKey={() => addDigit(String(n))} disabled={!!confirm} className={keyCls}>{n}</KeyButton>)}
        <KeyButton onKey={backspace} disabled={!!confirm} className={wordCls}>Delete</KeyButton>
        <KeyButton onKey={() => addDigit('0')} disabled={!!confirm} className={keyCls}>0</KeyButton>
        <KeyButton onKey={() => { setCode(''); setErr(null); }} disabled={!!confirm} className={wordCls}>Clear</KeyButton>
      </div>
    );
    const head = (
      <div className={P ? 'relative text-center flex flex-col items-center' : ''}>
        {/* Dec 24: portrait has no room for a message under the code boxes (the keypad went off the bottom); it covers the title instead */}
        {P && (err || busy) && !confirm && (
          <div data-kiosk-code-msg className="absolute inset-x-0 top-0 h-[99px] z-[1] bg-cream flex items-center justify-center">
            {err ? errBox('w-full !py-2 leading-[1.3]') : <div className="text-[24px] text-muted font-bold">Checking…</div>}
          </div>
        )}
        <div className={`${H1} ${P ? 'text-[50px]' : B ? 'text-[46px]' : 'text-[52px]'}`}>{isCenter ? 'Help in the Center' : 'Drop off food'}</div>
        <div className="text-[24px] text-muted mt-[10px]">Type the last 4 digits of your phone</div>
        <div className={`flex ${P ? (B ? 'gap-5 mt-5' : 'gap-5 mt-7') : B ? 'gap-[18px] mt-[18px]' : 'gap-[18px] mt-[34px]'}`}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`grid place-items-center rounded-[20px] border-[3px] font-extrabold text-forest ${P ? (B ? 'w-[120px] h-[116px] text-[64px]' : 'w-[120px] h-[132px] text-[64px]') : B ? 'w-[96px] h-[100px] text-[56px]' : 'w-[96px] h-[116px] text-[58px]'} ${code[i] ? 'border-forest bg-sage' : 'border-line-2 bg-paper'}`}>
              {code[i] ?? ''}
            </div>
          ))}
        </div>
        {confirm ? (
          <div className={`bg-paper border-[3px] border-forest rounded-[26px] px-[30px] py-[26px] shadow-[0_10px_30px_rgba(28,42,33,.08)] text-left ${P ? 'w-full mt-7' : R ? 'w-full mt-[34px]' : 'w-[560px] mt-[34px]'}`}>
            <div className="flex items-center gap-[18px] text-[36px] leading-[1.12] font-extrabold text-ink min-w-0">
              <span className="w-[58px] h-[58px] rounded-full bg-forest text-paper grid place-items-center text-[34px] font-black flex-none">✓</span>
              <span className="min-w-0 line-clamp-2 break-words">Hi {shortName(confirm.name)}{confirm.unitNumber != null ? ` #${confirm.unitNumber}` : ''}</span>
            </div>
            <div className="flex gap-4 mt-[22px]">
              <TapButton onTap={() => signedIn(confirm)} className={`${BTN_PRIMARY} flex-1 h-[96px] text-[30px]`} downClass="scale-[.98]">Yes, that's me</TapButton>
              <TapButton onTap={clearCode} className={`${BTN_QUIET} h-[96px] text-[22px]`} downClass="!bg-sage">Not me</TapButton>
            </div>
          </div>
        ) : (
          <div className={`flex flex-col ${P ? (B ? 'items-center mt-5' : 'items-center mt-7') : B ? 'items-start mt-4' : 'items-start mt-[30px]'} gap-3`}>
            {P ? null : err ? errBox(R ? 'max-w-full' : 'max-w-[620px]') : busy ? <div className="text-[22px] text-muted font-bold py-3">Checking…</div> : null}
            {/* Oct 30 client: sign in with the QR code on the driver's name tag */}
            <TapButton onTap={() => { setErr(null); setScanning(true); }} disabled={busy} ariaLabel="Scan my name tag"
                       className={`h-[72px] ${P ? 'w-[420px]' : 'w-[440px]'} rounded-[20px] border-[3px] border-forest bg-sage text-forest text-[24px] font-extrabold transition-transform`}>
              📷 Scan my name tag
            </TapButton>
            {!isCenter && (
              <button type="button" onClick={() => { setErr(null); setStep({ kind: 'guest' }); }}
                      className="text-[22px] font-extrabold text-forest underline underline-offset-4 py-[10px]">
                I'm new / I have no code
              </button>
            )}
          </div>
        )}
      </div>
    );
    body = (
      <>
        {topbar(null, null)}
        {P && B ? (
          <div data-kiosk-with-board className="flex-1 flex flex-col px-10 pt-2 pb-[10px] min-h-0">
            {head}{keypad}
            <div className="flex-1 min-h-[8px]" />
            <IdleBoard P={P} data={board} onTake={(id) => openPickupsFrom(id)} onMore={() => openPickupsFrom(null)} />
          </div>
        ) : B ? (
          <div data-kiosk-with-board className="flex-1 flex flex-col min-h-0 px-[36px] pb-[10px]">
            <div className="flex-1 grid grid-cols-[minmax(0,1fr)_480px] gap-8 pt-[4px] pb-[10px] items-center min-h-0">{head}{keypad}</div>
            <IdleBoard P={P} data={board} onTake={(id) => openPickupsFrom(id)} onMore={() => openPickupsFrom(null)} />
          </div>
        ) : P ? (
          <div className="flex-1 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-[30px] px-10 pt-5 pb-[84px] min-h-0">{head}{keypad}</div>
        ) : (
          <div className={`flex-1 grid ${R ? 'grid-cols-[minmax(0,1fr)_480px] gap-8 px-[36px]' : 'grid-cols-[minmax(0,1fr)_520px] gap-10 px-[60px]'} pt-[10px] pb-10 items-center min-h-0`}>{head}{keypad}</div>
        )}
      </>
    );
  } else if (step.kind === 'names') {
    body = (
      <>
        {topbar(startOver, null)}
        <div className={`flex-1 min-h-0 overflow-y-auto ${P ? 'px-10 pt-6' : 'w-[940px] mx-auto pt-2'}`}>
          <div className={`${H1} text-[48px]`}>Tap your name</div>
          <div className="text-[24px] text-muted mt-[10px]">Two drivers have this code.</div>
          {step.candidates.map((c) => (
            <TapButton key={c.volunteerId} onTap={() => lookup(step.code, c.volunteerId)} disabled={busy}
                       className="w-full mt-5 flex items-center gap-[26px] bg-paper border-[3px] border-line rounded-[26px] px-8 py-[26px] text-left shadow-[0_4px_0_#E0D8C6] text-[36px] font-extrabold text-ink">
              {c.name}<span className="ml-auto text-[46px] text-forest">›</span>
            </TapButton>
          ))}
          {errBox('mt-5')}
        </div>
      </>
    );
  } else if (step.kind === 'guest') {
    const inp = 'w-full rounded-[20px] border-[3px] border-line-2 bg-paper px-6 py-5 text-[28px] outline-none focus:border-forest';
    body = (
      <>
        {topbar(startOver, null)}
        <div className={`flex-1 min-h-0 overflow-y-auto ${P ? 'px-10 pt-6' : 'w-[760px] mx-auto pt-2'}`}>
          <div className={`${H1} text-[48px]`}>What's your name?</div>
          <div className="text-[24px] text-muted mt-[10px]">So the office knows who brought the food.</div>
          <div className="mt-7 space-y-4">
            <input className={inp} placeholder="Full name" value={guestName} onChange={(e) => setGuestName(e.target.value)} autoFocus />
            <input className={inp} placeholder="Phone (optional)" inputMode="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} />
            {errBox()}
            <button type="button" onClick={startGuest} disabled={busy || !guestName.trim()} className={`${BTN_PRIMARY} w-full h-[96px] text-[30px]`}>
              {busy ? 'One moment…' : 'Next'}
            </button>
          </div>
        </div>
      </>
    );
  } else if (step.kind === 'noShift' && who?.volunteerId) {
    body = (
      <CenterNoShiftAsk secret={secret} volunteerId={who.volunteerId} P={P} topbar={topbar(startOver, <WhoChip who={who} />)}
                        onBack={() => void freshStart()}
                        onSignedIn={(done, card) => { if (card) setCenter(card); setCenterDone(done); setStep({ kind: 'center' }); }} />
    );
  } else if (step.kind === 'choose' && center) {
    body = (
      <>
        {topbar(startOver, <WhoChip who={who} />)}
        <CenterChoice name={whoText(who)} card={center} P={P} onFood={() => setStep({ kind: 'pick' })} onCenter={() => setStep({ kind: 'center' })} />
      </>
    );
  } else if (step.kind === 'center' && (center || centerDone) && who?.volunteerId) {
    body = (
      <CenterHelpScreen secret={secret} volunteerId={who.volunteerId} firstName={who.firstName} card={center ?? EMPTY_CARD} P={P} initialDone={centerDone}
                        onCard={setCenter} onFood={() => setStep({ kind: 'pick' })} onFinish={() => void freshStart()} onFeedback={() => { setErr(null); setStep({ kind: 'feedback' }); }}
                        topbar={topbar(startOver, <WhoChip who={who} />)} />
    );
  } else if (step.kind === 'pick' || step.kind === 'choose' || step.kind === 'center') {
    const q = search.trim().toLowerCase();
    // Nov 8 client: the complete list stays (owner) — only the stray-tap guard in choose().
    // Dec 23 client: also its steady's name ("Viznitz" finds the store saved as "Visznitz 15 Elion Rd"); the store shows once.
    const matches = stores.filter((s) => !q || s.supplierName.toLowerCase().includes(q) || s.city.toLowerCase().includes(q)
      || (s.steadyNames ?? []).some((n) => n.toLowerCase().includes(q))).slice(0, q ? 40 : 1000);
    const mine = rows.filter((r) => !usedPlaces.has(r.key));
    const listOpen = showAll || mine.length === 0;
    const hasFood = live.length > 0;
    const centerBig = !!center && !!who?.volunteerId && (!!center.open || center.shifts.some((x) => x.today));
    body = (
      <>
        {topbar(hasFood
          ? <button type="button" onClick={() => { changing.current = null; setStep({ kind: 'food' }); setCur(cur && places.some((p) => p.key === cur) ? cur : places[places.length - 1]?.key ?? null); }} className={LINK}>‹ Back</button>
          : startOver, <WhoChip who={who} />)}
        <div className={`flex-1 min-h-0 overflow-y-auto pb-8 ${P ? 'px-10 pt-6' : 'w-[940px] mx-auto pt-1'}`}>
          <div className={`${H1} text-[48px]`}>{hasFood ? 'Which other store?' : 'Where is this food from?'}</div>
          <div className="text-[24px] text-muted mt-[10px]">{mine.length ? 'Your pickups for today are first. Tap one.' : 'Find the store.'}</div>
          {/* Dec 24 bug: an empty list with no words made drivers re-do a finished drop-off. Say why it's empty. */}
          {!mine.length && !hasFood && who?.volunteerId != null && (() => {
            const ld = readLastDrop();
            const today = nyDayOf(Date.now());
            // Dec 24: the server's answer (any tablet) when it gives one; otherwise this tablet's memory.
            const sAt = serverLast ? Date.parse(serverLast.at) : NaN;
            const done = serverLast !== undefined
              ? (serverLast && Number.isFinite(sAt) && nyDayOf(sAt) === today
                ? { at: sAt, stores: (Array.isArray(serverLast.stores) ? serverLast.stores : []).filter(Boolean).join(', ') } : null)
              : (ld && ld.who === whoKey(who) && nyDayOf(ld.at) === today ? ld : null);
            return (
              <div data-kiosk-empty-note className="mt-4 rounded-[18px] bg-sage/60 border-[3px] border-sage-line px-5 py-4 text-[24px] font-bold text-ink leading-[1.3]">
                {done ? `You already dropped off${done.stores ? ` at ${done.stores}` : ''} at ${nyClock(done.at)} (New York time). Bringing more? Search for the store below.`
                      : 'No pickups waiting for you right now. Search for the store below.'}
              </div>
            );
          })()}
          {centerBig && !hasFood && (
            <TapButton onTap={() => setStep({ kind: 'center' })} ariaLabel="Center help"
                       className={`w-full flex items-center gap-[26px] bg-sage border-[3px] border-forest rounded-[26px] ${P ? 'px-7 py-7 mt-5' : 'px-8 py-[26px] mt-[18px]'} text-left shadow-[0_4px_0_#CFE0CC]`}
                       downClass="scale-[.99]">
              <span className="w-[78px] h-[78px] rounded-[20px] bg-paper grid place-items-center flex-none text-[44px] overflow-hidden"><img src={`${(import.meta as any).env?.BASE_URL ?? '/'}kiosk-volunteer-box.png`} alt="" aria-hidden className="h-[70px] w-[70px] rounded-[16px] object-cover" />{/* Dec 24 Yakov: volunteer with a box, not a broom */}</span>
              <span className="min-w-0">
                <span className={`block font-extrabold text-ink ${P ? 'text-[36px]' : 'text-[38px]'}`}>Center help</span>
                <span className="block text-[21px] text-forest font-bold mt-1">{center?.open ? 'You are punched in · tap to punch out' : 'You have a shift today · tap to punch in'}</span>
              </span>
              <span className="ml-auto text-[46px] font-extrabold text-forest">›</span>
            </TapButton>
          )}
          {mine.map((r) => (
            <button type="button" key={r.key} onClick={() => choose(r)}
                    className={`w-full flex items-center gap-[26px] bg-paper border-[3px] border-sage-line rounded-[26px] ${P ? 'px-7 py-7 mt-5' : 'px-8 py-[26px] mt-[18px]'} text-left shadow-[0_4px_0_#E0D8C6] active:bg-sage`}>
              <span className="w-[78px] h-[78px] rounded-[20px] bg-sage grid place-items-center flex-none"><StoreIcon size={44} /></span>
              <span className="min-w-0">
                <span className={`block font-extrabold text-ink truncate ${P ? 'text-[36px]' : 'text-[38px]'}`}>{r.label}</span>
                <span className="block text-[21px] text-muted mt-1"><b className="text-forest">Your pickup</b>{r.sub ? ` · ${r.sub}` : ''}</span>
                {r.caterer && <span className="block text-[21px] text-ink font-bold mt-0.5 truncate">🍽 Caterer: {r.caterer}</span>/* Nov 6 client */}
              </span>
              <span className="ml-auto text-[46px] font-extrabold text-forest">›</span>
            </button>
          ))}
          {!listOpen && (
            <button type="button" onClick={() => setShowAll(true)}
                    className={`w-full mt-5 rounded-[26px] border-[3px] border-dashed border-line-2 ${P ? 'py-[26px]' : 'py-5'} text-[26px] font-extrabold text-forest text-center`}>
              + A different store
            </button>
          )}
          {listOpen && newStore === null && (
            <div className="mt-5 rounded-[26px] border-[3px] border-line bg-paper p-4">
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type the store name" autoFocus={mine.length > 0}
                     className="w-full rounded-[16px] border-[3px] border-line-2 bg-paper px-5 py-4 text-[26px] outline-none focus:border-forest" />
              <div className={`mt-2 overflow-y-auto ${P ? 'max-h-[560px]' : 'max-h-[300px]'}`}>
                {matches.map((s) => (
                  <button type="button" key={s.supplierId}
                          onClick={() => choose({ key: `s:${s.supplierId}`, pickupId: null, supplierId: s.supplierId, otherName: null, label: s.supplierName, sub: s.city, time: '' })}
                          className="w-full text-left px-4 py-4 rounded-[12px] text-[24px] font-bold text-ink active:bg-sage">
                    {s.supplierName}{s.city && <span className="text-muted font-normal text-[19px]"> · {s.city}</span>}
                  </button>
                ))}
                {q && matches.length === 0 && <div className="px-4 py-3 text-[21px] text-muted">No store by that name.</div>}
              </div>
            </div>
          )}
          {listOpen && newStore === null && (
            <button type="button" onClick={() => setNewStore(search.trim())}
                    className="w-full mt-4 rounded-[26px] border-[3px] border-dashed border-forest py-5 text-[24px] font-extrabold text-forest">
              + Store not on the list
            </button>
          )}
          {newStore !== null && (
            <div className="mt-5 rounded-[26px] border-[3px] border-forest bg-paper p-6 space-y-4">
              <div className="text-[26px] font-extrabold text-ink">Store name</div>
              <input value={newStore} onChange={(e) => setNewStore(e.target.value)} autoFocus placeholder="e.g. Corner Bakery"
                     className="w-full rounded-[16px] border-[3px] border-line-2 bg-paper px-5 py-4 text-[26px] outline-none focus:border-forest" />
              <button type="button" disabled={!newStore.trim()} className={`${BTN_PRIMARY} w-full h-[88px] text-[28px]`}
                      onClick={() => choose({ key: `o:${newStore.trim().toLowerCase()}`, pickupId: null, supplierId: null, otherName: newStore.trim(), label: newStore.trim(), sub: '', time: '' })}>
                Next
              </button>
              <button type="button" onClick={() => setNewStore(null)} className={`${LINK} w-full`}>Cancel</button>
            </div>
          )}
          {errBox('mt-5')}
          {center && !centerBig && !hasFood && who?.volunteerId && (
            <button type="button" onClick={() => setStep({ kind: 'center' })} className="w-full mt-10 text-center text-[19px] text-muted underline underline-offset-4">Signing in for center help? Tap here</button>
          )}
        </div>
      </>
    );
  } else if (step.kind === 'food') {
    const here = lines.filter((l) => l.place === cur);
    const others = ordered.filter((l) => l.place !== cur);
    const otherPlaces = places.filter((p) => p.key !== cur && others.some((l) => l.place === p.key));
    const tiles = (
      <div className={P ? 'grid grid-cols-6 gap-4' : 'grid grid-cols-2 gap-4'}>
        {CONTAINERS.map((c, i) => {
          const span = P ? (i < 3 ? 'col-span-2' : 'col-span-3') : (i === 4 ? 'col-span-2' : '');
          const rowLayout = P || i === 4;
          return (
            <TapButton key={c} onTap={() => addLine(c)} ariaLabel={CNAME[c][0]}
                       className={`${span} bg-paper border-[3px] border-line rounded-[24px] shadow-[0_5px_0_#E0D8C6] flex items-center justify-center transition-transform ${rowLayout ? `flex-row gap-[14px] ${P ? 'h-[128px]' : 'h-[118px]'}` : 'flex-col gap-2 h-[200px]'}`}
                       downClass="!bg-sage !border-forest scale-[.97]">
              <CIcon c={c} size={rowLayout ? 64 : 76} />
              <span className={`font-extrabold text-ink ${P ? (i < 3 ? 'text-[32px]' : 'text-[34px]') : 'text-[32px]'}`}>{CNAME[c][0]}</span>
            </TapButton>
          );
        })}
      </div>
    );
    const lineCards = (
      <div ref={linesBox} className={`flex-1 min-h-0 overflow-y-auto flex flex-col gap-[14px] px-[2px] pt-1 pb-[6px] ${P ? 'mt-[22px]' : ''}`}>
        {otherPlaces.map((p) => (
          <button type="button" key={p.key} onClick={() => setCur(p.key)}
                  className="w-full text-left rounded-[18px] border-2 border-line bg-cream px-4 py-3 text-[20px] text-muted">
            <b className="text-ink">{p.label}:</b> {others.filter((l) => l.place === p.key).map(lineText).join(' · ')} <span className="underline underline-offset-2 font-bold text-forest">Change</span>
          </button>
        ))}
        {here.length === 0 && <div className="text-[24px] text-muted text-center my-auto">Tap what you brought.</div>}
        {here.map((l) => {
          const open = !l.kind || l.open;
          const ks = l.kind ? KSTYLE[l.kind] : null;
          return (
            <div key={l.id} className={`bg-paper border-[3px] rounded-[22px] px-4 py-3 ${open ? 'border-forest shadow-[0_4px_0_#CFE0CC]' : 'border-sage-line'}`}>
              <div className="flex items-center gap-[14px] min-h-[64px]">
                <CIcon c={l.container} size={48} />
                <span className="text-[30px] font-extrabold text-ink">{CNAME[l.container][0]}</span>
                {!open && l.kind && ks && (
                  <button type="button" onClick={() => reopen(l.id)} aria-label={`Kind: ${KNAME[l.kind]} (tap to change)`}
                          className="h-[52px] px-5 rounded-full border-2 text-[22px] font-extrabold whitespace-nowrap"
                          style={{ background: ks.bg, color: ks.fg, borderColor: ks.bd }}>
                    {KNAME[l.kind]}
                  </button>
                )}
                <div className="ml-auto flex items-center gap-[10px]">
                  <button type="button" onClick={() => bump(l.id, -1)} aria-label="Less"
                          className="w-[64px] h-[62px] rounded-[18px] border-[3px] border-line-2 bg-paper text-[42px] font-extrabold text-forest shadow-[0_3px_0_#E0D8C6] leading-none">−</button>
                  <span className="text-[44px] font-extrabold min-w-[56px] text-center text-ink">{l.count}</span>
                  <button type="button" onClick={() => bump(l.id, 1)} aria-label="More"
                          className="w-[64px] h-[62px] rounded-[18px] border-[3px] border-forest bg-forest text-[42px] font-extrabold text-paper shadow-[0_3px_0_#1E3F29] leading-none">+</button>
                </div>
              </div>
              {open && (
                <div className="grid grid-cols-6 gap-2 mt-3">
                  {KINDS.map((k) => {
                    const st = KSTYLE[k];
                    const sel = l.kind === k;
                    return (
                      <button type="button" key={k} onClick={() => setKind(l.id, k)}
                              className="h-[62px] rounded-[16px] border-2 font-extrabold whitespace-nowrap px-1 leading-tight flex flex-col items-center justify-center"
                              style={{ background: sel ? st.bg : '#fff', color: k === 'notsure' ? '#6E7C70' : st.fg, borderColor: k === 'notsure' ? '#6E7C70' : st.fg }}>
                        <span className="text-[20px]">{KNAME[k]}</span>
                        {k === 'mixed' && <span className="text-[13px] font-bold opacity-80">some of each</span>}
                      </button>
                    );
                  })}
                </div>
              )}
              {!open && l.kind === 'notsure' && <div className="text-[19px] text-muted mt-[6px] mb-[2px] ml-[62px]">{NOT_SURE_NOTE}</div>}
              {/* Nov 8 client: Add note → printed on this line's labels */}
              {l.noteOpen ? (
                <div className="flex items-center gap-2 mt-3">
                  <input value={l.note ?? ''} onChange={(e) => setNote(l.id, e.target.value)} autoFocus maxLength={48} placeholder="e.g. Keep refrigerated, or Use by Friday"
                         className="flex-1 min-w-0 rounded-[14px] border-[3px] border-line-2 bg-paper px-4 h-[60px] text-[24px] outline-none focus:border-forest" />
                  <button type="button" onClick={() => noteOpen(l.id, false)} className="h-[60px] px-6 rounded-[14px] bg-forest text-paper text-[22px] font-extrabold">Done</button>
                </div>
              ) : l.note?.trim() ? (
                <button type="button" onClick={() => noteOpen(l.id, true)} className="mt-2 ml-[62px] text-left text-[20px] text-ink">
                  📝 <b>{l.note.trim()}</b> <span className="underline underline-offset-2 font-bold text-forest">Change</span>
                </button>
              ) : (
                <button type="button" onClick={() => noteOpen(l.id, true)} className="mt-2 ml-[62px] text-[20px] font-bold text-forest underline underline-offset-2">📝 Add note</button>
              )}
            </div>
          );
        })}
      </div>
    );
    const foot = (
      <div className="flex flex-col gap-3 mt-[14px] flex-none">
        {total > 0 && <div className="text-[22px] font-extrabold text-forest text-center leading-[1.3]">{summaryOf(ordered)}</div>}
        {errBox()}
        <TapButton onTap={() => { setErr(null); setStep({ kind: 'labels' }); }} disabled={total === 0}
                   className={`${BTN_PRIMARY} w-full h-[100px] text-[30px] whitespace-nowrap px-4`} downClass="scale-[.99]">
          ✓ Done — print {total ? `${total} ` : ''}label{total === 1 ? '' : 's'}
        </TapButton>
        <div className="text-center">
          <button type="button" onClick={() => { setShowAll(false); leaveFood(); }} className={`${LINK} !text-[20px]`}>+ Food from another store</button>
        </div>
      </div>
    );
    body = (
      <>
        {topbar(<button type="button" onClick={leaveFood} className={LINK}>‹ Back</button>,
          <>
            {curPlace && <button type="button" onClick={changeStore} aria-label="Change the store"><Chip><StoreIcon size={26} /><span className="truncate">{curPlace.caterer ? `🍽 ${curPlace.caterer} · ` : ''}{curPlace.label}{curPlace.time ? ` · ${curPlace.time}` : ''}</span><span className="text-forest underline underline-offset-2 flex-none">Change</span></Chip></button>/* Nov 8 client */}
            <WhoChip who={who} />
          </>)}
        {P ? (
          <div className="flex-1 min-h-0 flex flex-col px-8 pb-[22px]">
            <div className="text-[38px] font-extrabold text-ink mt-1 mb-[18px]">What did you bring?</div>
            {tiles}
            <div className="flex-1 min-h-0 flex flex-col">{lineCards}{foot}</div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-[500px_1fr] gap-x-8 px-9 pb-[22px]">
            <div className="flex flex-col min-h-0">
              <div className="text-[34px] font-extrabold text-ink mb-4">What did you bring?</div>
              {tiles}
            </div>
            <div className="flex flex-col min-h-0">{lineCards}{foot}</div>
          </div>
        )}
      </>
    );
  } else if (step.kind === 'labels') {
    const first = ordered[0];
    const fp = first ? places.find((p) => p.key === first.place) : null;
    body = (
      <>
        {topbar(<button type="button" onClick={() => { setErr(null); setStep({ kind: 'food' }); }} className={LINK} disabled={busy}>‹ Back</button>, <WhoChip who={who} />)}
        <div className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center ${P ? 'px-10 pb-20' : 'px-20 pb-[30px]'}`}>
          <div className={`${H1} ${P ? 'text-[54px]' : 'text-[52px]'}`}>Labels: {total} will print</div>
          <div className="mt-[18px] text-[17px] uppercase tracking-[.14em] font-extrabold text-muted">One label</div>
          <div className={P ? 'mt-4' : 'mt-3'}>
            {first && fp && (
              <LabelPreview size={P ? 470 : 330} label={{ supplierName: fp.label, caterer: fp.caterer ?? null, date: labelDate(), category: KNAME[first.kind ?? 'notsure'], unit: first.container, index: 1, total, note: first.note?.trim() || null /* Nov 8 client */, description: who?.name ?? null, dropTime: new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }), code: 'ZLZ-S0-L0-1' /* sample: the real code comes when it is saved */ }} />
            )}
          </div>
          {errBox(P ? 'mt-6' : 'mt-4')}
          <TapButton onTap={() => void finish(true)} disabled={busy}
                     className={`${BTN_PRIMARY} w-full max-w-[560px] h-[96px] text-[30px] ${P ? 'mt-10' : 'mt-[26px]'}`} downClass="scale-[.99]">
            {busy ? 'Saving…' : `Print ${total} label${total === 1 ? '' : 's'}`}
          </TapButton>
          <div className="mt-[22px]">
            <button type="button" onClick={() => void finish(false)} disabled={busy} className={`${BTN_QUIET} h-[60px] text-[20px]`}>Don't need labels</button>
          </div>
        </div>
      </>
    );
  } else if (step.kind === 'printing') {
    const used = CONTAINERS.filter((c) => ordered.some((l) => l.container === c)).map((c) => CNAME[c][1]);
    const each = used.length <= 1 ? (used[0] ?? 'item') : `${used.slice(0, -1).join(', ')} or ${used[used.length - 1]}`;
    const n = labels.length;
    body = (
      <>
        {topbar(null, <WhoChip who={who} />)}
        <div className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center ${P ? 'px-10 pb-20' : 'px-20 pb-10'}`}>
          <PrinterIcon />
          {printState === 'err' ? (
            <>
              <div className={`${H1} text-[46px] mt-[18px]`}>Labels didn't print</div>
              <div className="text-[24px] text-muted mt-[10px]">Your drop-off is already saved. Try again, or write the store name on the box.</div>
              <div className="flex gap-4 mt-10">
                <button type="button" onClick={() => void runPrint(labels, printed)} className={`${BTN_OUTLINE} h-[84px] px-8 text-[26px]`}>Try again</button>
                <button type="button" onClick={skipLabels} className={`${BTN_PRIMARY} h-[84px] px-10 text-[26px]`}>Done</button>
              </div>
            </>
          ) : printState === 'browser' ? (
            <>
              <div className={`${H1} text-[46px] mt-[18px]`}>Print the labels, then tap Done</div>
              <div className="text-[22px] text-muted mt-3">Your drop-off is already saved.</div>
              <button type="button" onClick={skipLabels} className={`${BTN_PRIMARY} h-[96px] px-12 text-[30px] mt-10`}>Done</button>
            </>
          ) : (
            <>
              <div className={`${H1} ${P ? 'text-[50px]' : 'text-[52px]'} mt-[18px]`}>Printing labels…</div>
              <div className="text-[24px] text-muted mt-[10px]">{Math.min(n, printed + 1)} of {n} · one label for each {each}</div>
              <div className={`h-[22px] rounded-full bg-paper border-2 border-line mt-7 overflow-hidden ${P ? 'w-full max-w-[620px]' : 'w-[560px]'}`}>
                <div className="h-full bg-forest rounded-full transition-[width] duration-300" style={{ width: `${n ? Math.max(4, Math.round((printed / n) * 100)) : 0}%` }} />
              </div>
              <div className="text-[22px] text-muted mt-3">Your drop-off is already saved.</div>
              <div className="mt-[46px]"><button type="button" onClick={skipLabels} className={`${BTN_QUIET} h-[60px] text-[20px]`}>Don't need labels</button></div>
              <div className="text-[16px] text-muted mt-2">For big drops (like 100 cases): stops the printing. Nothing is lost.</div>
            </>
          )}
        </div>
      </>
    );
  } else if (step.kind === 'thanks') {
    body = (
      <>
        {topbar(null, null)}
        <div className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center ${P ? 'px-10 pb-20' : 'px-20 pb-10'}`}>
          <div className="w-[132px] h-[132px] rounded-full bg-forest text-paper grid place-items-center text-[78px] font-black shadow-[0_0_0_16px_#E5EEE2]">✓</div>
          <div className={`${H1} ${P ? 'text-[50px]' : 'text-[52px]'} mt-[34px]`}>Thank you, {who?.firstName ?? ''}!</div>
          {savedText && <div className="text-[24px] text-ink mt-3">Saved: {places.length === 1 ? `${places[0].label} · ` : ''}{savedText}</div>}
          {queued ? (
            // Dec 24 client: saved on this tablet with no internet (feedback needs the internet, so not asked now)
            <div data-kiosk-queued className={`mt-9 bg-[#FFF1D6] border-[3px] border-[#F0C987] rounded-[28px] text-[#7A4B12] ${P ? 'w-full px-[30px] py-8' : 'w-[980px] px-10 py-7'}`}>
              <div className="text-[32px] font-extrabold leading-[1.2]">No internet right now. Your drop-off is saved on this tablet.</div>
              <div className="text-[24px] font-bold mt-3 leading-[1.3]">We'll send it to the office as soon as the internet is back. No labels without internet: please write your name on the food.</div>
              <TapButton onTap={() => void freshStart()} className={`${BTN_PRIMARY} ${P ? 'w-full h-[104px]' : 'w-[330px] h-[96px]'} text-[30px] mt-6`} downClass="scale-[.99]">Done</TapButton>
            </div>
          ) : (
          <div className={`mt-9 bg-paper border-[3px] border-line rounded-[28px] ${P ? 'w-full px-[30px] py-8' : 'w-[980px] px-10 py-7'}`}>
            <div className="text-[32px] font-extrabold text-ink">Any feedback, or any problem we should know about?</div>
            <div className={`flex gap-[18px] justify-center mt-[22px] ${P ? 'flex-col items-stretch' : ''}`}>
              <TapButton onTap={() => { setErr(null); setStep({ kind: 'feedback' }); }} className={`${BTN_PRIMARY} ${P ? 'h-[104px]' : 'w-[330px] h-[96px]'} text-[30px]`} downClass="scale-[.99]">Yes, tell us</TapButton>
              <TapButton onTap={() => void freshStart()} className={`${BTN_OUTLINE} ${P ? 'h-[104px]' : 'w-[240px] h-[96px]'} text-[26px]`} downClass="!bg-sage">No thanks</TapButton>
            </div>
          </div>
          )}
          {!who?.volunteerId && dropoffId != null && (
            <div data-kiosk-join className={`mt-6 bg-sage/60 border-[3px] border-sage-line rounded-[28px] ${P ? 'w-full px-[30px] py-6' : 'w-[980px] px-10 py-6'}`}>
              {join.sent ? (
                <div className="text-[30px] font-extrabold text-forest">✅ Sent! Check your phone for the sign-up link.</div>
              ) : (
                <>
                  <div className="text-[32px] font-extrabold text-ink">Want to join us as a volunteer?</div>
                  {join.open || !(who?.guestPhone && who.guestPhone.replace(/\D/g, '').length >= 10) ? (
                    <div className={`flex gap-[14px] justify-center mt-[18px] ${P ? 'flex-col items-stretch' : ''}`}>
                      <input value={join.phone} onChange={(e) => { setJoin((j) => ({ ...j, phone: e.target.value, err: null })); setLeft(30); }} onFocus={() => setLeft(30)}
                             placeholder="Your cell phone" inputMode="tel"
                             className={`rounded-[18px] border-[3px] border-forest bg-paper px-5 text-[28px] text-ink outline-none ${P ? 'h-[96px]' : 'w-[420px] h-[96px]'}`} />
                      <TapButton onTap={() => void sendJoin(join.phone)} className={`${BTN_PRIMARY} ${P ? 'h-[104px]' : 'w-[400px] h-[96px]'} text-[28px]`} downClass="scale-[.99]">
                        {join.busy ? 'Sending…' : '📲 Text me the sign-up link'}
                      </TapButton>
                    </div>
                  ) : (
                    <div className="flex justify-center mt-[18px]">
                      <TapButton onTap={() => void sendJoin(who!.guestPhone!)} className={`${BTN_PRIMARY} ${P ? 'h-[104px] w-full' : 'w-[560px] h-[96px]'} text-[28px]`} downClass="scale-[.99]">
                        {join.busy ? 'Sending…' : `📲 Text me a sign-up link`}
                      </TapButton>
                    </div>
                  )}
                  {join.err && <div className="mt-3 text-[24px] font-bold text-clay">{join.err}</div>}
                </>
              )}
            </div>
          )}
        </div>
        <div className={`absolute flex items-center gap-3 text-[18px] text-muted font-bold ${P ? 'left-0 right-0 justify-center bottom-[34px] text-[20px]' : 'bottom-[26px] right-[36px]'}`}>
          Back to start in {Math.max(0, left)}s <Ring left={Math.max(0, left)} of={THANKS_SECONDS} />
        </div>
      </>
    );
  } else if (step.kind === 'feedback') {
    body = (
      <>
        {topbar(null, <WhoChip who={who} />)}
        <div className={`flex-1 min-h-0 flex flex-col items-center text-center pt-[10px] ${P ? 'px-10' : 'px-20'}`}>
          <div className={`${H1} text-[46px]`}>Tell us</div>
          <div className="text-[24px] text-muted mt-[10px]">Anything at all. It goes straight to the office.</div>
          {/* Dec 26 owner: nobody signed in → who is it from (last 4 of the phone like the sign-in, or full name + phone). */}
          {!who && (
            <div data-kiosk-fb-who={fbNotVol ? 'not-volunteer' : fbPick ? 'pick' : 'code'} className={`text-left ${P ? 'w-full mt-[22px]' : 'w-[860px] mt-[16px]'}`}>
              {!fbNotVol && fbPick ? (
                <>
                  <div className="text-[24px] font-extrabold text-ink">Which one are you?</div>
                  <div className={`mt-2 ${P ? 'space-y-3' : 'grid grid-cols-2 gap-4'}`}>
                    {fbPick.map((c) => (
                      <TapButton key={c.volunteerId} onTap={() => void sendFeedback(c.volunteerId)} disabled={busy || !fb.trim()}
                                 className={`w-full flex items-center gap-4 bg-paper border-[3px] border-line rounded-[22px] px-7 ${P ? 'h-[84px]' : 'h-[76px]'} text-left shadow-[0_4px_0_#E0D8C6] text-[30px] font-extrabold text-ink`}>
                        {c.name}<span className="ml-auto text-[40px] text-forest">›</span>
                      </TapButton>
                    ))}
                  </div>
                  <button type="button" onClick={() => { setErr(null); setFbPick(null); }} className={`${LINK} mt-1`}>Not me: change the 4 digits</button>
                </>
              ) : !fbNotVol ? (
                <>
                  <label htmlFor="kiosk-fb-code" className="block text-[24px] font-extrabold text-ink">Last 4 digits of your phone</label>
                  <div className="mt-2 flex items-stretch gap-4">
                    <input id="kiosk-fb-code" value={fbCode} inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="off" autoFocus placeholder="4 digits"
                           onChange={(e) => { setErr(null); setFbPick(null); setFbCode(e.target.value.replace(/\D/g, '').slice(0, 4)); }}
                           className={`min-w-0 flex-1 rounded-[20px] border-[3px] border-line-2 bg-paper px-6 ${P ? 'h-[84px]' : 'h-[76px]'} text-[30px] font-bold tracking-[.3em] text-ink outline-none focus:border-forest`}
                           style={{ userSelect: 'text', WebkitUserSelect: 'text' } as React.CSSProperties} />
                    <TapButton onTap={() => { setErr(null); setFbNotVol(true); }} className={`${BTN_OUTLINE} flex-none px-6 text-[24px]`} downClass="!bg-sage">
                      I'm not a volunteer
                    </TapButton>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[24px] font-extrabold text-ink">Not a volunteer? Your full name and phone</div>
                  <div className={`mt-2 ${P ? 'space-y-3' : 'grid grid-cols-2 gap-4'}`}>
                    <input value={fbName} autoComplete="off" autoFocus placeholder="Full name" maxLength={120} aria-label="Full name"
                           onChange={(e) => { setErr(null); setFbName(e.target.value); }}
                           className={`w-full rounded-[20px] border-[3px] border-line-2 bg-paper px-6 ${P ? 'h-[84px]' : 'h-[76px]'} text-[28px] text-ink outline-none focus:border-forest`}
                           style={{ userSelect: 'text', WebkitUserSelect: 'text' } as React.CSSProperties} />
                    <input value={fbPhone} autoComplete="off" inputMode="tel" placeholder="Phone (10 digits)" maxLength={20} aria-label="Phone"
                           onChange={(e) => { setErr(null); setFbPhone(e.target.value); }}
                           className={`w-full rounded-[20px] border-[3px] border-line-2 bg-paper px-6 ${P ? 'h-[84px]' : 'h-[76px]'} text-[28px] text-ink outline-none focus:border-forest`}
                           style={{ userSelect: 'text', WebkitUserSelect: 'text' } as React.CSSProperties} />
                  </div>
                  <button type="button" onClick={() => { setErr(null); setFbNotVol(false); }} className={`${LINK} mt-1`}>I'm a volunteer: use my 4 digits</button>
                </>
              )}
            </div>
          )}
          <textarea value={fb} onChange={(e) => setFb(e.target.value.slice(0, 1000))} placeholder="Type here…" autoFocus={!!who}
                    className={`${who ? 'mt-[22px]' : 'mt-[16px]'} rounded-[22px] border-[3px] border-forest bg-paper px-6 py-5 text-[28px] text-ink resize-none outline-none text-left ${P ? `w-full ${who ? 'h-[300px]' : 'h-[240px]'}` : `w-[860px] ${who ? 'h-[190px]' : 'h-[170px]'}`}`}
                    style={{ userSelect: 'text', WebkitUserSelect: 'text', outline: 'none', boxShadow: 'none' } as React.CSSProperties} />
          {errBox('mt-4')}
          <div className="flex gap-[18px] mt-[22px]">
            <button type="button" onClick={() => void sendFeedback()} disabled={busy || !fb.trim()} className={`${BTN_PRIMARY} w-[420px] h-[96px] text-[30px]`}>
              {busy ? 'Sending…' : 'Send'}
            </button>
            <button type="button" onClick={() => void freshStart()} className={`${BTN_QUIET} h-[96px] text-[20px]`}>Cancel</button>
          </div>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {topbar(null, null)}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-10 pb-20">
          <div className="w-[132px] h-[132px] rounded-full bg-forest text-paper grid place-items-center text-[78px] font-black shadow-[0_0_0_16px_#E5EEE2]">✓</div>
          <div className={`${H1} text-[50px] mt-[34px]`}>{sentMsg?.title ?? 'Thanks, we got it.'}</div>
          <div className="text-[24px] text-muted mt-[10px]">{sentMsg?.sub ?? 'The office will see it right away.'}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="no-print absolute left-0 top-0 overflow-hidden flex flex-col bg-cream text-ink font-sans select-none"
           data-kiosk-step={step.kind} data-kiosk-orientation={P ? 'portrait' : 'landscape'}
           style={{ width: stage.W, height: stage.H, transformOrigin: '0 0', transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.k})` }}>
        {showRail ? (
          <div className="flex-1 min-h-0 flex flex-row" data-kiosk-mode={mode}>
            {/* Dec 24 client: the menu is on the right side. */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">{body}</div>
            <ModeRail mode={mode} P={P} onPick={pickMode} />
          </div>
        ) : body}
        {skipAsk && (
          <div data-kiosk-skip-ask className={`absolute inset-0 z-20 bg-ink/50 flex items-center justify-center ${P ? 'px-10' : 'px-20'}`}>
            <div className={`bg-paper border-[3px] border-forest rounded-[28px] shadow-[0_10px_30px_rgba(28,42,33,.18)] text-center ${P ? 'w-full px-[34px] py-[40px]' : 'w-[860px] px-12 py-10'}`}>
              <div className={`${H1} text-[44px] break-words line-clamp-4`}>You didn't pick {orList(skipAsk.names)}.</div>
              <div className="text-[30px] font-bold text-ink mt-4 leading-[1.25]">Did you bring food from there too?</div>
              <div className={`flex gap-4 ${P ? 'flex-col mt-9' : 'mt-10'}`}>
                <TapButton onTap={() => { setSkipAsk(null); setErr(null); changing.current = null; setShowAll(false); setSearch(''); setNewStore(null); setStep({ kind: 'pick' }); }}
                           className={`${BTN_PRIMARY} ${P ? 'w-full' : 'flex-1'} h-[100px] text-[30px] px-4`} downClass="scale-[.99]">‹ Go back</TapButton>
                <TapButton onTap={() => { const pr = skipAsk.print; setSkipAsk(null); void finish(pr, true); }}
                           className={`${BTN_OUTLINE} ${P ? 'w-full' : 'flex-1'} h-[100px] text-[28px] px-4`} downClass="!bg-sage">Save anyway</TapButton>
              </div>
            </div>
          </div>
        )}
      </div>
      {/* Outside the scaled stage: a fixed overlay inside a transform would be placed wrong. */}
      {scanning && <NameTagScanner onToken={(t) => {
        // Dec 24 client: "Pickups needed" → Accept uses the same scanner; its own handler gets the token.
        const h = tagHandler.current; tagHandler.current = null;
        if (h) { setScanning(false); h(t); } else void lookupTag(t);
      }} onClose={() => { tagHandler.current = null; setScanning(false); }} />}
      {/* Browser print fallback only. */}
      {labels.length > 0 && (
        <div className="print-only">
          {labels.map((lb, i) => <LabelPage key={i} label={lb} />)}
        </div>
      )}
    </>
  );
}

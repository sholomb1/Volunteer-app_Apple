/**
 * Dec 24 client (owner, mockup C, "Yes, go"): the bottom of the idle Driver screen ("Drop off food"), under the keypad.
 *
 *   🚚 Pickups needed today          | 🚗 On the way to the center
 *   4:30 PM  Hive Market   Take it ›  | 🚗 Moshe A. #42
 *   (up to 3; "+N more" → the list)   |    Evergreen Kosher · took it 3:40 PM   (up to 3)
 *
 * Left = the "Pickups needed" list (GET quick/open-pickups); a tap opens that flow with the pickup selected
 * (accepting still needs sign-in). Right = GET quick/on-the-way-public: drivers who took a pickup in the last
 * 2 hours and haven't signed in here yet (public fields only). One half empty → a short line; both empty →
 * the section is hidden and the keypad gets its normal size back. Refreshes every 60 s while the Driver start
 * screen shows; skipped while the tablet is offline or the screen is hidden.
 */
import { useEffect, useRef, useState } from 'react';
import { kiosk, type KioskOpenPickup, type KioskOnTheWayPublic } from './kiosk-api';
import { TapButton } from './tap-button';

const POLL_MS = 60_000;
const ON_THE_WAY_MS = 2 * 60 * 60 * 1000;
const MAX_ROWS = 3;

/** The start time, always with AM/PM: "6:00 – 7:00 PM" → "6:00 PM"; "11:30 AM – 1:00 PM" → "11:30 AM"; no time → "Today". */
export function startTimeText(t?: string | null): string {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  if (!s || s === 'Today') return 'Today';
  const first = s.split(/ [–-] /)[0]!.trim();
  if (/ (AM|PM)$/i.test(first)) return first;
  const m = s.match(/ (AM|PM)$/i);
  return m ? `${first} ${m[1]!.toUpperCase()}` : first;
}

export type IdleBoardData = { need: KioskOpenPickup[]; way: KioskOnTheWayPublic[]; has: boolean };

/** Loads both lists while `active` (the Driver start screen); every 60 s; nothing while offline / hidden. */
export function useIdleBoard(secret: string, active: boolean, offline: boolean): IdleBoardData {
  const [need, setNeed] = useState<KioskOpenPickup[]>([]);
  const [way, setWay] = useState<KioskOnTheWayPublic[]>([]);
  const [, setTick] = useState(0);
  const offRef = useRef(offline);
  offRef.current = offline;
  useEffect(() => {
    if (!active) return;
    let stop = false;
    let running = false;
    const load = async () => {
      if (running || offRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      running = true;
      try {
        const [a, b] = await Promise.allSettled([kiosk.openPickups(secret), kiosk.onTheWayPublic(secret)]);
        if (stop) return;
        if (a.status === 'fulfilled') setNeed(a.value);
        if (b.status === 'fulfilled') setWay(b.value);
        setTick((n) => n + 1); // re-checks the 2-hour cut even when nothing changed
      } finally { running = false; }
    };
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, [secret, active]);
  // A row goes 2 hours after the driver took it, even between refreshes.
  const now = Date.now();
  const wayNow = way.filter((w) => !w.sortAt || now - w.sortAt < ON_THE_WAY_MS);
  return { need, way: wayNow, has: need.length > 0 || wayNow.length > 0 };
}

/** Fixed height (3 rows + the "+N more" line) so the keypad above never moves when the lists change. */
export const idleBoardHeight = (P: boolean) => (P ? 246 : 224);

export function IdleBoard({ P, data, onTake, onMore }: {
  P: boolean; data: IdleBoardData; onTake: (pickupInstanceId: number) => void; onMore: () => void;
}) {
  const fs = P ? 16 : 17, sub = P ? 14 : 15, rowH = P ? 50 : 44; // Dec 24 owner: "a little smaller" (was 18/19, 15/16)
  const need = data.need.slice(0, MAX_ROWS);
  const more = data.need.length - need.length;
  const way = data.way.slice(0, MAX_ROWS);
  const head = 'text-[19px] font-extrabold text-forest whitespace-nowrap overflow-hidden text-ellipsis leading-[26px]';
  const empty = (t: string) => (
    <div className="mt-2 rounded-[14px] border-2 border-dashed border-line-2 flex items-center px-3 font-bold text-muted"
         style={{ height: rowH, fontSize: sub + 1 }}>{t}</div>
  );
  return (
    <div data-kiosk-idle-board className="flex-none flex border-t-[3px] border-dashed border-[#CFC6B0]"
         style={{ height: idleBoardHeight(P), paddingTop: P ? 12 : 8, gap: P ? 14 : 18 }}>
      <div className="flex-1 min-w-0" data-kiosk-idle-need>
        <div className={head}>🚚 Pickups needed today</div>
        {need.length === 0 ? empty('Nothing needed right now') : need.map((it) => (
          <TapButton key={it.pickupInstanceId} onTap={() => onTake(it.pickupInstanceId)} ariaLabel={`Take it: ${it.placeName}`}
                     className="w-full mt-2 rounded-[14px] border-2 border-line bg-[#FFFDF8] flex items-center gap-[10px] px-3 text-left"
                     style={{ height: rowH }} downClass="!bg-sage">
            <span className="flex-none font-extrabold text-forest whitespace-nowrap" style={{ fontSize: sub }}>{startTimeText(it.timeText)}</span>
            <span className="flex-1 min-w-0 font-extrabold text-ink whitespace-nowrap overflow-hidden text-ellipsis" style={{ fontSize: fs }}>{it.placeName}</span>
            {it.openNow === false
              ? <span className="flex-none font-bold text-muted whitespace-nowrap" style={{ fontSize: sub - 1 }}>{it.opensAtText ? `Opens ${it.opensAtText}` : 'Not open yet'}</span>
              : <span className="flex-none font-extrabold text-forest whitespace-nowrap underline underline-offset-[3px]" style={{ fontSize: sub }}>Take it ›</span>}
          </TapButton>
        ))}
        {more > 0 && (
          <div className="flex justify-end mt-[6px]">
            <TapButton onTap={onMore} ariaLabel={`${more} more pickups needed`}
                       className="h-[22px] text-[15px] leading-[22px] font-extrabold text-forest underline underline-offset-[3px] whitespace-nowrap px-1" downClass="opacity-60">
              +{more} more ›
            </TapButton>
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0" data-kiosk-idle-way>
        <div className={head}>🚗 On the way to the center</div>
        {way.length === 0 ? empty('No one on the way right now') : way.map((w, i) => (
          <div key={`${w.sortAt}-${i}`} className="mt-2 rounded-[14px] bg-sage flex items-center gap-[10px] px-3" style={{ height: rowH }}>
            <span className="flex-none text-[18px]" aria-hidden>🚗</span>
            <span className="flex-1 min-w-0 leading-[1.15]">
              <span className="block font-extrabold text-ink whitespace-nowrap overflow-hidden text-ellipsis" style={{ fontSize: fs }}>{w.driverLabel}</span>
              {/* the place shortens first; "took it 3:40 PM" always shows whole */}
              <span className="flex min-w-0 font-bold text-muted whitespace-nowrap" style={{ fontSize: sub - 1 }}>
                <span className="min-w-0 overflow-hidden text-ellipsis">{w.placeName}</span>
                {w.acceptedAtText && <span className="flex-none">&nbsp;· took it {w.acceptedAtText}</span>}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

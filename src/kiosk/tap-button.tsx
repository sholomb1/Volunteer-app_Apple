import { useRef, useState } from 'react';

// Oct 19 client: "the buttons don't press" on the kiosk tablet. A normal click only fires when the
// finger lifts without moving; on the scrolling sign-in page a slightly moving, slow or heavy
// press turned into a scroll / long-press and was lost. TapButton reacts the moment the finger
// touches (pointerdown), ignores the follow-up click, blocks the long-press menu and double-tap
// zoom, and flashes + buzzes so people see the press landed.
// Oct 30 client: moved to its own file so the new quick kiosk (quick-kiosk.tsx) uses the same one.
// Nov 8 client: when the last big button fired — the next screen ignores taps for a moment after it,
// so the same finger can't also press something on the new screen (the kiosk "picked a store by itself").
export const lastTap = { at: 0 };
// Nov 8 client: "the buttons are a drop too fast" — firing the moment the finger touched also fired when
// someone only meant to scroll, and the lifting finger then landed on the next screen. Now: it lights up on
// touch, and fires when the finger lifts (moved less than ~40 px, any press length; the button never turns into a scroll). A scroll cancels it.
/**
 * Dec 24 client ("it often picks up only 3 of the 4 digits", Samsung SM-X230, in the app): keypad keys (code, PIN).
 * Why TapButton lost digits when typing fast: it keeps ONE press per button. A second touch on the same key
 * before the first finger lifts ("1 1", two fingers / quick thumbs) overwrote the first, so that lift no longer
 * matched and the digit was dropped. It also captures the pointer (touch ids get reused on that webview, see
 * the Dec 17 note) and allows 40 px of drift, so a slide onto the next key could still type the first one.
 * Owner (both problems seen before: too hard AND too sensitive): one tap = exactly one digit. So a key:
 *   - counts when the finger LIFTS still inside the same key, moved at most 15 px (any press length, no repeat on hold);
 *   - tracks every touch on its own (several fingers on one key = several digits, none lost);
 *   - a finger resting / sliding across keys types nothing; the touch is not captured, so a slide ends nowhere;
 *   - ignores the click that follows a touch (no ghost double); a click with no touch (Bluetooth keyboard) counts;
 *   - no debounce; shows pressed while the finger is down, then a short flash + buzz when the digit counts;
 *   - touch-action: none (no double-tap zoom, and the webview can't take a slightly moving tap for a scroll and cancel it).
 */
const KEY_SLOP = 15;
export function KeyButton({ onKey, disabled, className, children, ariaLabel, style }: {
  onKey: () => void; disabled?: boolean; className: string; children: React.ReactNode; ariaLabel?: string; style?: React.CSSProperties;
}) {
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const lastTouch = useRef(0);
  const flashT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [downN, setDownN] = useState(0);
  const [flash, setFlash] = useState(false);
  const sync = () => setDownN(touches.current.size);
  const drop = (id: number) => { if (touches.current.delete(id)) sync(); };
  const count = () => {
    if (disabled) return;
    setFlash(true);
    if (flashT.current) clearTimeout(flashT.current);
    flashT.current = setTimeout(() => setFlash(false), 160);
    try { navigator.vibrate?.(10); } catch { /* not supported */ }
    onKey();
  };
  return (
    <button type="button" disabled={disabled} aria-label={ariaLabel} data-kiosk-key
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              e.preventDefault(); // no focus jump, no text selection
              const el = e.currentTarget as HTMLElement;
              try { if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch { /* old webview */ }
              lastTouch.current = Date.now();
              touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              sync();
            }}
            onPointerMove={(e) => { const s = touches.current.get(e.pointerId); if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > KEY_SLOP) drop(e.pointerId); }}
            onPointerUp={(e) => {
              const s = touches.current.get(e.pointerId);
              if (!s) return;
              drop(e.pointerId);
              lastTouch.current = Date.now();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
              if (inside && Math.hypot(e.clientX - s.x, e.clientY - s.y) <= KEY_SLOP) count();
            }}
            onPointerLeave={(e) => drop(e.pointerId)}
            onPointerCancel={(e) => drop(e.pointerId)}
            onClick={() => { if (Date.now() - lastTouch.current > 1000) count(); }} // the click after a touch = the same tap
            onContextMenu={(e) => e.preventDefault()}
            style={{ touchAction: 'none', WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent', userSelect: 'none', WebkitUserSelect: 'none', ...style } as React.CSSProperties}
            className={`${className} select-none ${downN > 0 || flash ? '!bg-sage !border-forest' : ''}`}>{/* no shrink: the key's edge must not move under the finger */}
      {children}
    </button>
  );
}

export function TapButton({ onTap, disabled, className, children, ariaLabel, downClass, style }: {
  onTap: () => void; disabled?: boolean; className: string; children: React.ReactNode; ariaLabel?: string;
  downClass?: string; style?: React.CSSProperties;
}) {
  const last = useRef(0);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [down, setDown] = useState(false);
  const fire = () => {
    if (disabled) return;
    last.current = Date.now(); lastTap.at = last.current;
    try { navigator.vibrate?.(12); } catch { /* not supported */ }
    onTap();
  };
  const cancel = () => { start.current = null; setDown(false); };
  // Dec 17 client: a fast typist lost the 2nd digit on the kiosk. If a button keeps the pointer captured after
  // the finger lifts, the next fast tap (touch pointer ids are reused) can route to the old button, so the new
  // button never sees its own press. Always release the capture as the finger lifts / the press cancels.
  const release = (e: React.PointerEvent) => { try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* old webview */ } };
  return (
    <button type="button" disabled={disabled} aria-label={ariaLabel}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              e.preventDefault();
              start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
              try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* old webview */ }
              setDown(true);
            }}
            onPointerMove={(e) => { const s0 = start.current; if (s0 && s0.id === e.pointerId && Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > 40) cancel(); }}
            onPointerUp={(e) => { const s0 = start.current; release(e); cancel(); if (s0 && s0.id === e.pointerId) fire(); }}
            onPointerCancel={(e) => { release(e); cancel(); }}
            onClick={() => { if (Date.now() - last.current > 700) fire(); }} // keyboard Enter/Space still works
            onContextMenu={(e) => e.preventDefault()}
            style={{ touchAction: 'none', /* Nov 8 client: the browser never takes a press for a scroll (Oct 19 "buttons don't press") */ WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent', userSelect: 'none', WebkitUserSelect: 'none', ...style } as React.CSSProperties}
            className={`${className} select-none ${down ? (downClass ?? '!bg-sage !border-forest scale-95') : ''}`}>
      {children}
    </button>
  );
}

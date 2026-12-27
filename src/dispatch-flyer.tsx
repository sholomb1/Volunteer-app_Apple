/**
 * Nov 17 client: "we have a place to download all needed steady pickups. Can we make a similar idea to make a
 * dispatcher shift needed schedule? Have a picture of someone answering the phone in the center … make it fun
 * and exciting, and show the times that are covered. You could cross them out, write the initials that took
 * them, and the times that are still needed."
 * Dispatch → 📅 Schedule → "⬇ Flyer: dispatchers needed" (this week / next week): a PNG made in the browser
 * (like the steady pickups flyer in emails-panel.tsx). One column per day (Sun … Fri, Motzei Shabbos) with every
 * shift slot: taken = crossed out + the dispatcher's initials; open = orange "NEEDED". Picture: public/dispatcher-phone.png.
 * Data: GET /api/dispatcher-shifts/weekly?week=YYYY-MM-DD (the Sunday).
 */
import { useState } from 'react';
import { dispatcherShifts, type DispWeeklyRow } from './api';
import { uiNotify } from './ui-dialogs';

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Motzei Shabbos'];

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
}
const ymdOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function sundayYmd(addWeeks = 0): string {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - d.getDay() + addWeeks * 7); return ymdOf(d);
}
/** "16:00:00" → "4 PM", "15:30" → "3:30 PM", "00:00" → "12 AM" */
export function hm12(t: string): string {
  const [h0, m0] = String(t ?? '').split(':'); const h = Number(h0), m = Number(m0 ?? 0);
  if (!Number.isFinite(h)) return String(t ?? '');
  const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
}
export const initialsOf = (f: string | null, l: string | null) =>
  `${String(f ?? '').trim()[0] ?? ''}${String(l ?? '').trim().split(/\s+/).pop()?.[0] ?? ''}`.toUpperCase() || '✓';

// Rows of the grid: every day starts at the same time of day (Nov 17 client: "more organized").
const BANDS: Array<{ label: string; sub: string; from: number; to: number }> = [
  { label: 'Early morning', sub: '4 AM – 8 AM', from: 4, to: 8 },
  { label: 'Morning', sub: '8 AM – 12 PM', from: 8, to: 12 },
  { label: 'Afternoon', sub: '12 PM – 3:30 PM', from: 12, to: 15 },
  { label: 'Late afternoon', sub: '3:30 PM – 7 PM', from: 15, to: 18 },
  { label: 'Evening', sub: '7 PM – 11 PM', from: 18, to: 23 },
  { label: 'Night', sub: '11 PM – 4 AM', from: 23, to: 28 },
];
const bandOf = (t: string) => { const h = Number(String(t).split(':')[0]); const x = h < 4 ? h + 24 : h; return BANDS.findIndex((b) => x >= b.from && x < b.to); };

export async function downloadDispatcherFlyer(weekStart: string): Promise<void> {
  const res = await dispatcherShifts.weekly(weekStart);
  const bySlot = new Map<number, DispWeeklyRow>();
  for (const r of res.data ?? []) { const cur = bySlot.get(r.slotId); if (!cur || (!cur.shiftId && r.shiftId)) bySlot.set(r.slotId, r); }
  const rows = [...bySlot.values()];
  if (rows.length === 0) { uiNotify('No dispatcher shifts are set up for that week.', 'err'); return; }
  // Column = the day the shift starts (Saturday = Motzei Shabbos); row = the time of day.
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => rows.some((r) => Number(r.startDow) === d));
  const cell = (d: number, b: number) => rows.filter((r) => Number(r.startDow) === d && bandOf(r.startTime) === b)
    .sort((x, y) => String(x.startTime).localeCompare(String(y.startTime)));
  const bands = BANDS.map((_, b) => b).filter((b) => days.some((d) => cell(d, b).length));
  const open = rows.filter((r) => !r.shiftId).length;
  const base = (import.meta as any).env?.BASE_URL ?? '/';
  const [pic, logo] = await Promise.all([loadImg(`${base}dispatcher-desk.png`), loadImg(`${base}zlz-logo-wordmark.png`)]);

  const S = 2, pad = 28, labW = 150, colW = 142, gap = 8, cellH = 62;
  const per = (d: number, b: number) => Math.max(1, cell(d, b).length);
  const rowH = (b: number) => Math.max(...days.map((d) => per(d, b))) * cellH + (Math.max(...days.map((d) => per(d, b))) - 1) * 4;
  const gridW = labW + days.length * (colW + gap);
  const W = Math.max(gridW + pad * 2, 1000);
  const picH = 330, picW = pic ? (pic.width / pic.height) * picH : 0;
  const top = 22, titleY = top + picH + 30, head = titleY + 78, headH = 46;
  const H = head + headH + bands.reduce((s, b) => s + rowH(b) + gap, 0) + 74;
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const g = c.getContext('2d')!; g.scale(S, S);
  const font = (w: number, px: number) => `${w} ${px}px Arial, Helvetica, sans-serif`;
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };
  const center = (t: string, y: number, x = W / 2) => { g.textAlign = 'center'; g.fillText(t, x, y); g.textAlign = 'left'; };

  g.fillStyle = '#fbf8f2'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1f4d3a'; g.fillRect(0, 0, W, 8);
  if (pic) { g.save(); round((W - picW) / 2, top, picW, picH, 18); g.clip(); g.drawImage(pic, (W - picW) / 2, top, picW, picH); g.restore(); }
  if (logo) { const h = 62, w = (logo.width / logo.height) * h; g.drawImage(logo, pad, top + 6, w, h); }
  const wk = new Date(`${weekStart}T12:00:00`);
  const dayAt = (d: number) => { const x = new Date(wk); x.setDate(x.getDate() + d); return x; };
  const md = (x: Date) => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  g.fillStyle = '#1f4d3a'; g.font = font(900, 36); center('Dispatching Schedule', titleY);
  g.fillStyle = '#5b6459'; g.font = font(400, 17); center(`Week of ${md(dayAt(0))} – ${md(dayAt(6))} · the Zeh L'Zeh line, around the clock (4 AM to 4 AM)`, titleY + 30);
  g.fillStyle = open ? '#c2562a' : '#2f7a55'; g.font = font(800, 18);
  center(open ? `${open} shift${open === 1 ? '' : 's'} still need${open === 1 ? 's' : ''} a dispatcher` : 'Every shift is taken this week. Thank you!', titleY + 58);

  const x0 = (W - gridW) / 2;
  const colX = (i: number) => x0 + labW + i * (colW + gap);
  days.forEach((d, i) => {
    round(colX(i), head, colW, headH - 8, 12); g.fillStyle = '#1f4d3a'; g.fill();
    g.fillStyle = '#ffffff'; g.font = font(800, 13.5); center(d === 6 ? 'MOTZEI SHABBOS' : DAY[d]!.toUpperCase(), head + 17, colX(i) + colW / 2);
    g.fillStyle = '#cfe3d5'; g.font = font(400, 11.5); center(md(dayAt(d)), head + 31, colX(i) + colW / 2);
  });
  let y = head + headH;
  for (const b of bands) {
    const h = rowH(b);
    round(x0, y, labW - 8, h, 12); g.fillStyle = '#efe9dc'; g.fill();
    g.fillStyle = '#1f2a24'; g.font = font(800, 14); g.fillText(BANDS[b]!.label, x0 + 12, y + h / 2 - 2);
    g.fillStyle = '#7d877d'; g.font = font(400, 11.5); g.fillText(BANDS[b]!.sub, x0 + 12, y + h / 2 + 15);
    days.forEach((d, i) => {
      const list = cell(d, b);
      if (!list.length) { round(colX(i), y, colW, h, 12); g.fillStyle = '#f3efe6'; g.fill(); g.fillStyle = '#c4beb1'; g.font = font(400, 16); center('·', y + h / 2 + 5, colX(i) + colW / 2); return; }
      list.forEach((r, k) => {
        const cy = y + k * (cellH + 4), x = colX(i);
        const time = `${hm12(r.startTime)} – ${hm12(r.endTime)}`;
        round(x, cy, colW, cellH, 12);
        if (r.shiftId) {
          g.fillStyle = '#eef1ec'; g.fill(); g.strokeStyle = '#d5dbd2'; g.lineWidth = 1; g.stroke();
          g.fillStyle = '#9aa39a'; g.font = font(700, 13.5); g.fillText(time, x + 10, cy + 24);
          const tw = g.measureText(time).width;
          g.strokeStyle = '#7d877d'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 8, cy + 19.5); g.lineTo(x + 12 + tw, cy + 19.5); g.stroke();
          const ini = `${initialsOf(r.firstName, r.lastName)}${r.unitNumber != null && String(r.unitNumber).trim() !== '' ? ` #${String(r.unitNumber).trim()}` : ''}`; // Nov 17 client: + unit #
          g.font = font(900, 14); const iw = Math.max(34, g.measureText(ini).width + 16);
          round(x + 10, cy + 33, iw, 21, 10.5); g.fillStyle = '#2f7a55'; g.fill();
          g.fillStyle = '#ffffff'; center(ini, cy + 48, x + 10 + iw / 2);
          g.fillStyle = '#7d877d'; g.font = font(400, 11.5); g.fillText('taken', x + 18 + iw, cy + 48);
        } else {
          g.fillStyle = '#fff4e8'; g.fill(); g.strokeStyle = '#e07a3f'; g.lineWidth = 2.2; g.stroke();
          g.fillStyle = '#1f2a24'; g.font = font(800, 13.5); g.fillText(time, x + 10, cy + 24);
          round(x + 10, cy + 33, 70, 21, 10.5); g.fillStyle = '#e07a3f'; g.fill();
          g.fillStyle = '#ffffff'; g.font = font(900, 11.5); center('NEEDED', cy + 47.5, x + 45);
        }
      });
    });
    y += h + gap;
  }
  g.fillStyle = '#1f4d3a'; g.font = font(700, 16); center('Thanks for your interest! Please reach out if you would like to take a shift.', H - 44);
  g.fillStyle = '#5b6459'; g.font = font(400, 14); center('Shifts can be customized: you can take just part of the hours, too.', H - 22);
  g.fillStyle = '#9a9f96'; g.font = font(400, 11);
  g.textAlign = 'right'; g.fillText(`Updated ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`, W - pad, H - 12); g.textAlign = 'left';

  const a = document.createElement('a');
  a.download = `dispatching-schedule-${weekStart}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}
/** The two buttons (this week / next week). */
export function DispatcherFlyerButtons() {
  const [busy, setBusy] = useState<number | null>(null);
  const go = async (w: number) => {
    setBusy(w);
    try { await downloadDispatcherFlyer(sundayYmd(w)); }
    catch (e: any) { uiNotify(`Couldn't make the flyer: ${e?.message ?? 'try again'}`, 'err'); }
    finally { setBusy(null); }
  };
  const btn = 'haptic px-2.5 py-1 rounded-[8px] border border-forest text-forest text-[12px] font-bold hover:bg-sage disabled:opacity-50';
  return (
    <span className="inline-flex items-center gap-1.5 ml-auto" data-dispatch-flyer>
      <span className="text-[12px] font-bold text-muted">⬇ Dispatching schedule flyer:</span>
      <button type="button" disabled={busy !== null} onClick={() => void go(0)} className={btn}>{busy === 0 ? '…' : 'This week'}</button>
      <button type="button" disabled={busy !== null} onClick={() => void go(1)} className={btn}>{busy === 1 ? '…' : 'Next week'}</button>
    </span>
  );
}

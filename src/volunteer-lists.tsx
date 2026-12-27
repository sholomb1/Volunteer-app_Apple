/**
 * Nov 17 Yakov ("Volunteer Lists"): "Useful to be able to download 1. Mailing stickers – volunteer name and
 * full mailing address. 2. Phone number list – volunteer name and contact number. 3. Filter volunteers – by
 * active, inactive, or specific groups."
 * Both use the list on the screen (the status chips, role filter, search, archived), or the ticked drivers.
 *   - Mailing labels: a print page, Avery 5160 / 8160 (30 per sheet, 1" x 2⅝"). People with no address are
 *     left out and named on top; addresses with no town / zip are named too, so they can be fixed first.
 *   - Phone list: a CSV for Excel (name, unit #, phone, status).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { uiNotify } from './ui-dialogs';
import { api } from './api';
import { addressLines, isFullAddress } from './mailing-address';

type V = { id?: number | null; firstName?: string | null; lastName?: string | null; unitNumber?: string | number | null; phonePrimary?: string | null; homeAddress?: string | null; status?: string | null };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fullName = (v: V) => `${String(v.firstName ?? '').trim()} ${String(v.lastName ?? '').trim()}`.trim();
const byLast = (a: V, b: V) => `${a.lastName ?? ''} ${a.firstName ?? ''}`.localeCompare(`${b.lastName ?? ''} ${b.firstName ?? ''}`);

/** Nov 23 client ("It needs to do the lines correctly"): street / "Town, NY 10952", however it was typed. */
export const labelLines = (addr: string | null | undefined): string[] => addressLines(addr);
/** Same rule as "📭 Missing full address": number + street, town, state, ZIP. */
export const looksComplete = (addr: string | null | undefined): boolean => isFullAddress(addr);
export function phoneText(p: string | null | undefined): string {
  const d = String(p ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p ?? '').trim();
}

/** Dec 11 client ("There was no label for Rabbi Rokeach"): VIPs who won't get a label from this list. */
function vipWarning(list: V[], everyone: V[] | undefined): string {
  const isVip = (v: V) => String(v.status ?? '').toLowerCase() === 'vip';
  const inList = new Set(list.map((v) => v.id).filter((x) => x != null));
  const vips = (everyone ?? list).filter(isVip).sort(byLast);
  const out = vips.filter((v) => v.id != null && !inList.has(v.id));
  const none = vips.filter((v) => !out.includes(v) && labelLines(v.homeAddress).length === 0);
  const bad = vips.filter((v) => !out.includes(v) && labelLines(v.homeAddress).length > 0 && !looksComplete(v.homeAddress));
  if (!out.length && !none.length && !bad.length) return '';
  const nm = (a: V[]) => a.map((v) => esc(fullName(v))).join(', ');
  return `<div class="vip"><b>⚠ VIPs to check before mailing</b><br>
${out.length ? `Not on these labels (not in the list you printed): ${nm(out)}.<br>` : ''}
${none.length ? `No address, no label: ${nm(none)}.<br>` : ''}
${bad.length ? `Address not complete or wrong, check it: ${nm(bad)}.<br>` : ''}</div>`;
}

function openLabels(list: V[], everyone?: V[]) {
  const w = window.open('', '_blank');
  if (!w) { uiNotify('Your browser blocked the labels window. Allow pop-ups for this site and tap again.', 'err'); return; }
  const people = [...list].sort(byLast);
  const withAddr = people.filter((v) => labelLines(v.homeAddress).length > 0);
  const noAddr = people.filter((v) => labelLines(v.homeAddress).length === 0);
  const partial = withAddr.filter((v) => !looksComplete(v.homeAddress));
  const cells = withAddr.map((v) => `<div class="l"><b>${esc(fullName(v))}</b>${labelLines(v.homeAddress).map((x) => `<br>${esc(x)}`).join('')}</div>`);
  const sheets: string[] = [];
  for (let i = 0; i < cells.length; i += 30) sheets.push(`<div class="sheet">${cells.slice(i, i + 30).join('')}</div>`);
  const names = (a: V[]) => a.map((v) => esc(fullName(v))).join(', ');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Mailing labels</title><style>
@page { size: letter portrait; margin: 0; }
body { margin: 0; font-family: Arial, Helvetica, sans-serif; }
.note { padding: 14px 18px; font-size: 14px; line-height: 1.45; background: #f4f1e8; border-bottom: 1px solid #ddd; }
.vip { padding: 12px 18px; font-size: 14px; line-height: 1.45; background: #fde8e4; border-bottom: 1px solid #e3b5ab; color: #7a2716; }
@media print { .vip { display: none; } }
.note button { font-size: 15px; font-weight: bold; padding: 8px 16px; margin: 6px 8px 0 0; cursor: pointer; }
.sheet { width: 8.5in; height: 11in; padding: 0.5in 0 0 0.1875in; box-sizing: border-box; display: grid; align-content: start;
         grid-template-columns: repeat(3, 2.625in); grid-auto-rows: 1in; column-gap: 0.125in; break-after: page; overflow: hidden; }
.sheet:last-child { break-after: auto; }
.l { width: 2.625in; height: 1in; box-sizing: border-box; padding: 0.12in 0.18in; font-size: 11pt; line-height: 1.25; overflow: hidden; }
@media screen { .sheet { border-bottom: 1px dashed #bbb; } }
@media print { .note { display: none; } }
</style></head><body>
${vipWarning(list, everyone)}
<div class="note"><b>${withAddr.length} labels</b> · Avery 5160 / 8160 (30 per sheet). Print at 100% ("Actual size"), not "Fit to page".<br>
${noAddr.length ? `Not printed, no address: ${names(noAddr)}.<br>` : ''}
${partial.length ? `Address not complete (needs house number, street, town, state and ZIP), check before mailing: ${names(partial)}.<br>` : ''}
<button onclick="window.print()">🖨 Print</button></div>
${sheets.join('')}</body></html>`);
  w.document.close();
  // Dec 11 client: "was it printed" record — saved once, when this page is printed (after the write, so it stays).
  let saved = false;
  w.addEventListener('afterprint', () => {
    if (saved || withAddr.length === 0) return;
    saved = true;
    void api('/api/labels/printed', { method: 'POST', body: JSON.stringify({
      people: withAddr.map((v) => ({ id: v.id ?? null, name: fullName(v) })), skipped: noAddr.map(fullName),
    }) }).catch(() => {});
  });
}

function downloadPhones(list: V[]) {
  const cell = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const people = [...list].sort(byLast);
  const lines = people.map((v) => [fullName(v), v.unitNumber ?? '', phoneText(v.phonePrimary), String(v.status ?? '').replace(/_/g, ' ')].map(cell).join(','));
  const blob = new Blob(['﻿' + ['Name,Unit #,Phone,Status', ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `phone-list-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** The two buttons. `list` = the ticked drivers, or everyone the filters show. */
type Printed = { id: number; at: string; by: string | null; count: number; names: string[]; skipped: string[] };
const whenWords = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Dec 11 client: every printed labels page — when, who, how many, and the names (search a name). */
function PrintedLabels({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const r = useQuery({ queryKey: ['labels-printed'], queryFn: () => api<{ data: Printed[] }>('/api/labels/printed') });
  const t = q.trim().toLowerCase();
  const rows = (r.data?.data ?? []).filter((p) => !t || p.names.some((n) => n.toLowerCase().includes(t)) || p.skipped.some((n) => n.toLowerCase().includes(t)));
  return (
    <div className="fixed inset-0 z-[3000] bg-ink/40 grid place-items-center p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="Printed labels">
      <div className="w-full max-w-[520px] max-h-[85vh] overflow-y-auto rounded-[16px] bg-paper shadow-lift p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="font-extrabold text-[16px]">🕘 Printed labels</div>
          <button type="button" onClick={onClose} className="haptic text-[13px] font-bold text-muted">Close</button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a name (was it on a sheet?)"
               className="w-full rounded-[10px] border border-line px-3 py-2 text-[14px]" />
        {r.isLoading ? <div className="text-[13px] text-muted">Loading…</div>
          : rows.length === 0 ? <div className="text-[13px] text-muted">{t ? 'Not on any printed labels.' : 'No labels printed yet. A print is saved here when the labels page is printed.'}</div>
          : rows.map((p) => {
            const hit = t ? p.names.find((n) => n.toLowerCase().includes(t)) : null;
            const skip = t && !hit ? p.skipped.find((n) => n.toLowerCase().includes(t)) : null;
            return (
              <div key={p.id} className="rounded-[10px] border border-line p-3">
                <button type="button" onClick={() => setOpenId(openId === p.id ? null : p.id)} className="haptic w-full text-left">
                  <div className="text-[13.5px] font-bold">{whenWords(p.at)} · {p.count} labels</div>
                  <div className="text-[12px] text-muted">Printed by {p.by ?? 'someone'}{p.skipped.length ? ` · ${p.skipped.length} skipped (no address)` : ''}</div>
                  {hit && <div className="text-[12px] text-forest font-bold mt-0.5">✅ {hit} was on it</div>}
                  {skip && <div className="text-[12px] text-clay font-bold mt-0.5">⚠ {skip} was skipped (no address)</div>}
                </button>
                {openId === p.id && (
                  <div className="mt-2 text-[12.5px] leading-snug text-ink/85">
                    {p.names.join(', ')}
                    {p.skipped.length > 0 && <div className="mt-1 text-clay">Skipped, no address: {p.skipped.join(', ')}</div>}
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}

export function VolunteerListDownloads({ list, ticked, everyone }: { list: V[]; ticked: boolean; everyone?: V[] }) {
  const [showPrinted, setShowPrinted] = useState(false);
  const n = list.length;
  const btn = 'haptic text-[12px] font-bold border border-forest text-forest bg-paper px-3 py-1.5 rounded-[8px] hover:bg-cream disabled:opacity-50';
  const who = ticked ? `the ${n} ticked` : `the ${n} shown`;
  return (
    <>
      <button type="button" data-mailing-labels disabled={n === 0} onClick={() => openLabels(list, everyone)} className={btn}
              title={`Mailing labels for ${who}: name and address (Avery 5160)`}>🏷 Mailing labels</button>
      <button type="button" data-phone-list disabled={n === 0} onClick={() => downloadPhones(list)} className={btn}
              title={`Phone list for ${who}: name, unit # and phone (Excel)`}>📞 Phone list</button>
      <button type="button" data-printed-labels onClick={() => setShowPrinted(true)} className={btn}
              title="When labels were printed, by whom, and who was on them">🕘 Printed labels</button>
      {showPrinted && <PrintedLabels onClose={() => setShowPrinted(false)} />}
    </>
  );
}

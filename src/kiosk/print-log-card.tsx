/**
 * Oct 31 client: "Can you see how the labels actually print? Is there a way that we can log it and see it?"
 * Office → Kiosk Activity → Printed labels: every kiosk print (from the new kiosk app build on): who, which
 * store, how many printed, the path (straight to the printer / via the server / print dialog), any error,
 * and the first label as it was sent. It shows what was SENT, not the paper itself.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { whenAt } from '../display';
import { qrMatrix } from './qr-encode';

type Face = { store: string[]; date: string; kind: string; container: string; count: string; caterer?: boolean; sub?: string }; // Nov 6 client: + caterer
type Row = {
  id: number; at: string; driver: string | null; transport: 'tcp' | 'relay' | 'browser' | 'none'; ok: boolean;
  printed: number; total: number; stopped?: boolean; error?: string | null; layout?: string; faces?: Face[]; commands?: string | null;
};
const PATH: Record<Row['transport'], string> = {
  tcp: 'straight to the printer', relay: 'through the server', browser: 'print dialog', none: 'no printer found',
};

function MiniLabel({ f }: { f: Face }) {
  return (
    <div className="shrink-0 w-[132px] h-[132px] rounded-full border-2 border-ink/70 bg-white flex flex-col items-center justify-center text-center leading-tight px-3">
      {f.store.map((s, i) => <div key={i} className="text-[10px] font-bold truncate max-w-full">{s}</div>)}
      {f.sub && <div className="text-[8.5px] truncate max-w-full">{f.sub}</div>}
      <div className="text-[9px] text-muted">{f.date}</div>
      <div className="text-[13px] font-extrabold mt-0.5">{f.kind}</div>
      {f.container && <div className="text-[10px] font-bold">{f.container}</div>}
      <div className="text-[10px] font-bold">{f.count}</div>
    </div>
  );
}

/**
 * Nov 19 client: "we updated the label and it prints differently, but in the history I don't see the new print."
 * The picture is now drawn from the printer commands that were actually sent (first label), so it shows
 * exactly what printed: driver, times, QR code, notes. TSPL: BLOCK x,y,w,h,"font",rot,xm,ym,space,align,"text";
 * BAR x,y,w,h; QRCODE x,y,ecc,cell,mode,rot,"data"; SIZE in inches at 203 dpi.
 */
const FONT_H: Record<string, number> = { '1': 12, '2': 20, '3': 24, '4': 32, '5': 48, '6': 64, '7': 64, '8': 64 };
type Part = { k: 'text'; x: number; y: number; w: number; h: number; size: number; align: number; text: string }
  | { k: 'bar'; x: number; y: number; w: number; h: number } | { k: 'qr'; x: number; y: number; cell: number; data: string };
function parseTspl(cmds: string): { w: number; h: number; parts: Part[] } | null {
  const first = cmds.split(/\r?\nPRINT[^\n]*/)[0] ?? '';
  let w = 608, h = 597;
  const parts: Part[] = [];
  for (const line of first.split(/\r?\n/)) {
    const s = line.trim();
    let m = /^SIZE\s+([\d.]+)\s*,\s*([\d.]+)/.exec(s);
    if (m) { w = Math.round(Number(m[1]) * 203); h = Math.round(Number(m[2]) * 203); continue; }
    m = /^BLOCK\s+(\d+),(\d+),(\d+),(\d+),"(\w+)",\d+,(\d+),(\d+)(?:,\d+)?(?:,(\d))?,"(.*)"$/.exec(s);
    if (m) {
      const ym = Number(m[7]) || 1;
      parts.push({ k: 'text', x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]!, size: (FONT_H[m[5]!] ?? 24) * ym, align: Number(m[8] ?? 0), text: m[9]!.replace(/\\(["\\])/g, '$1') });
      continue;
    }
    m = /^BAR\s+(\d+),(\d+),(\d+),(\d+)/.exec(s);
    if (m) { parts.push({ k: 'bar', x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! }); continue; }
    m = /^QRCODE\s+(\d+),(\d+),\w,(\d+),\w,\d+,"(.*)"$/.exec(s);
    if (m) parts.push({ k: 'qr', x: +m[1]!, y: +m[2]!, cell: +m[3]!, data: m[4]! });
  }
  return parts.length ? { w, h, parts } : null;
}
function SentLabel({ cmds }: { cmds: string }) {
  const p = parseTspl(cmds);
  if (!p) return null;
  const qrOf = (data: string) => { try { return qrMatrix(data); } catch { return null; } };
  return (
    <svg data-sent-label viewBox={`0 0 ${p.w} ${p.h}`} className="shrink-0 w-[200px] h-[200px]" role="img" aria-label="The label as it was sent to the printer">
      <defs><clipPath id="lbl-round"><ellipse cx={p.w / 2} cy={p.h / 2} rx={p.w / 2 - 3} ry={p.h / 2 - 3} /></clipPath></defs>
      <ellipse cx={p.w / 2} cy={p.h / 2} rx={p.w / 2 - 3} ry={p.h / 2 - 3} fill="#fff" stroke="#555" strokeWidth={6} />
      <g clipPath="url(#lbl-round)">
        {p.parts.map((x, i) => x.k === 'bar' ? <rect key={i} x={x.x} y={x.y} width={x.w} height={x.h} fill="#111" />
          : x.k === 'text' ? (
            <text key={i} x={x.align === 2 ? x.x + x.w / 2 : x.align === 3 ? x.x + x.w : x.x} y={x.y + x.size * 0.82}
                  textAnchor={x.align === 2 ? 'middle' : x.align === 3 ? 'end' : 'start'} fontSize={x.size * 0.92} fontWeight={700}
                  fontFamily="Arial, Helvetica, sans-serif" fill="#111" textLength={undefined}>{x.text}</text>)
          : (() => { const q = qrOf(x.data); return q ? (
            <g key={i}>{q.flatMap((row, r) => row.map((d, c) => d ? <rect key={`${r}-${c}`} x={x.x + c * x.cell} y={x.y + r * x.cell} width={x.cell} height={x.cell} fill="#111" /> : null))}</g>) : null; })())}
      </g>
    </svg>
  );
}

export function PrintLogCard() {
  const [open, setOpen] = useState(false);
  const [cmd, setCmd] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ['kiosk-print-log'], enabled: open, refetchInterval: open ? 30_000 : false,
    queryFn: () => api<{ data: Row[] }>('/api/admin/kiosk-print-log'),
  });
  const rows = q.data?.data ?? [];
  return (
    <div className="rounded-[14px] border border-line bg-paper">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between px-4 py-3 text-left">
        <span>
          <span className="font-bold text-[15px]">🖨️ Printed labels</span>
          <span className="block text-[12px] text-muted">Each kiosk print: what was sent to the label printer and what happened.</span>
        </span>
        <span className="text-muted font-bold">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="border-t border-line px-4 py-3 space-y-3">
          {q.isLoading ? <div className="text-[13px] text-muted">Loading…</div>
            : q.isError ? <div className="text-[13px] text-clay">Couldn't load the print log.</div>
            : rows.length === 0 ? <div className="text-[13px] text-muted">No prints logged yet. The kiosk tablet starts logging with the next app build.</div>
            : rows.map((r) => {
              const f = r.faces?.[0];
              const result = r.ok
                ? (r.stopped ? `${r.printed} of ${r.total} printed, then "Don't need labels"` : `${r.printed} of ${r.total} printed`)
                : `Didn't print (${r.printed} of ${r.total})${r.error ? ` — ${r.error}` : ''}`;
              return (
                <div key={r.id} className="flex gap-3 items-start border-b border-line/70 pb-3 last:border-0">
                  {r.commands && parseTspl(r.commands) ? <SentLabel cmds={r.commands} /> : f && <MiniLabel f={f} />}
                  <div className="min-w-0 text-[13px]">
                    <div className="font-bold">{whenAt(r.at)}{r.driver ? ` · ${r.driver}` : ''}</div>
                    {f && <div className="text-muted">{f.caterer ? `🍽 Caterer: ${f.store.join(' ')}${f.sub ? ` · ${f.sub}` : ''}` : f.store.join(' ')}</div>}
                    <div className={r.ok ? 'text-forest font-bold' : 'text-clay font-bold'}>{r.ok ? '✓ ' : '⚠️ '}{result}</div>
                    <div className="text-muted">Sent {PATH[r.transport] ?? r.transport}{r.layout ? ` · ${r.layout === 'round' ? 'new round label' : 'old label'}` : ''}</div>
                    {r.commands && (
                      <button type="button" onClick={() => setCmd(cmd === r.id ? null : r.id)} className="text-[12px] underline text-muted mt-1">
                        {cmd === r.id ? 'Hide printer commands' : 'Show printer commands'}
                      </button>
                    )}
                    {cmd === r.id && r.commands && (
                      <pre className="mt-1 text-[10px] bg-cream rounded-[8px] p-2 whitespace-pre-wrap break-all">{r.commands}</pre>
                    )}
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}

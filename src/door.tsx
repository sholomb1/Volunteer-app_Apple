/**
 * Nov 16 client: "a button we can press to open the door" (Akuvox / SmartPlus door unit).
 * The door unit only answers on the office network, so THIS device opens the link:
 *   - phone app / kiosk tablet (native): a native request (no browser pop-up), with a real "opened" answer;
 *   - a computer's browser: a small window opens the link for a few seconds, then closes.
 * API: GET/PUT /api/door, POST /api/door/open, GET /api/door/log (door.ts).
 * Dec 12 client: "remotely open the door". When the office computer helper is connected (bridgeOnline),
 * the server opens the door through it, from anywhere: no pop-up, and a real "opened" answer.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE, getToken } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { cx } from './design';
import { uiConfirm, uiNotify } from './ui-dialogs';

type DoorView = { canOpen: boolean; bridgeOnline?: boolean; camera?: boolean; ringUrl?: string | null; on?: boolean; ip?: string | null; user?: string | null; door?: 1 | 2; who?: 'office' | 'dispatchers'; hasPassword?: boolean; bridgeSet?: boolean; bridgeSeenAt?: string | null;
  cam?: boolean; camUrl?: string | null; camUser?: string | null; camHasPassword?: boolean; helperOld?: boolean;
  textOn?: boolean; textCodeSet?: boolean; textLocked?: boolean; textNumber?: string | null };
type OpenAnswer = { url?: string; via?: 'bridge'; ok?: boolean; error?: string };
const isNative = () => { try { return !!(window as any).Capacitor?.isNativePlatform?.(); } catch { return false; } };

/** Dec 13 client: "will we be able to see a picture of the door?" A picture that refreshes about every second. */
function DoorPicture() {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true; let last: string | null = null; let seq = 0;
    const tick = async () => {
      while (alive) {
        const started = Date.now();
        let live = false;
        try {
          // Dec 13: with the newest helper the server answers as soon as a newer picture arrives (?after=).
          const r = await fetch(`${API_BASE.replace(/\/$/, '')}/api/door/snap?after=${seq}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` }, cache: 'no-store' });
          if (!alive) break;
          const f = Number(r.headers.get('X-Frame'));
          if (f > 0) { seq = f; live = true; }
          if (r.ok) {
            const u = URL.createObjectURL(await r.blob());
            if (!alive) { URL.revokeObjectURL(u); break; }
            setSrc(u); setErr(null); if (last) URL.revokeObjectURL(last); last = u;
          } else {
            const b = await r.json().catch(() => ({}));
            setErr(b?.error ?? "Couldn't get the picture.");
            if (r.status === 403) break;
          }
        } catch { setErr("Couldn't get the picture."); }
        await new Promise((res) => setTimeout(res, live ? 0 : Math.max(300, 1000 - (Date.now() - started))));
      }
    };
    void tick();
    return () => { alive = false; if (last) URL.revokeObjectURL(last); };
  }, []);
  return (
    <div className="relative w-full aspect-[4/3] rounded-[10px] bg-ink/90 overflow-hidden flex items-center justify-center" data-door-picture>
      {src && <img src={src} alt="The front door camera" className="w-full h-full object-contain" />}
      {!src && <span className="text-paper/80 text-[13px] px-3 text-center">{err ?? 'Getting the picture…'}</span>}
      {src && err && <span className="absolute bottom-1 left-1 right-1 text-[11.5px] text-paper bg-ink/70 rounded px-2 py-0.5">{err}</span>}
    </div>
  );
}

/** "Open the front door now?" with the door camera picture. */
function askWithPicture(): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement('div'); document.body.appendChild(el);
    const root = createRoot(el);
    const done = (ok: boolean) => { root.unmount(); el.remove(); resolve(ok); };
    root.render(
      <div className="fixed inset-0 z-[1000] bg-ink/50 flex items-center justify-center p-3" onClick={(e) => { if (e.target === e.currentTarget) done(false); }}>
        <div className="w-full max-w-[520px] rounded-[14px] bg-paper p-4 space-y-3 shadow-xl" role="dialog" aria-label="Open the front door">
          <div className="font-display font-semibold text-[16px] text-ink">🚪 Open the front door now?</div>
          <DoorPicture />
          <div className="flex justify-end gap-2">
            <button type="button" className={cx(btn, 'bg-paper text-muted border-line')} onClick={() => done(false)}>Cancel</button>
            <button type="button" autoFocus className={cx(btn, 'bg-forest text-paper border-forest px-5')} onClick={() => done(true)}>🚪 Open</button>
          </div>
        </div>
      </div>,
    );
  });
}

/** Dec 13 client: "a log of everyone who opened the door with a picture". The saved picture of one open. */
function showLogPicture(id: number, line: string) {
  const el = document.createElement('div'); document.body.appendChild(el);
  const root = createRoot(el);
  let url: string | null = null;
  const done = () => { root.unmount(); el.remove(); if (url) URL.revokeObjectURL(url); };
  const Pic = () => {
    const [src, setSrc] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { void (async () => {
      try {
        const r = await fetch(`${API_BASE.replace(/\/$/, '')}/api/door/log/${id}/picture`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
        if (!r.ok) { const b = await r.json().catch(() => ({})); setErr(b?.error ?? "Couldn't show the picture."); return; }
        url = URL.createObjectURL(await r.blob()); setSrc(url);
      } catch { setErr("Couldn't show the picture."); }
    })(); }, []);
    return (
      <div className="fixed inset-0 z-[1000] bg-ink/50 flex items-center justify-center p-3" onClick={(e) => { if (e.target === e.currentTarget) done(); }}>
        <div className="w-full max-w-[520px] rounded-[14px] bg-paper p-4 space-y-3 shadow-xl" role="dialog" aria-label="Door picture">
          <div className="font-display font-semibold text-[15px] text-ink">📷 {line}</div>
          <div className="w-full aspect-[4/3] rounded-[10px] bg-ink/90 overflow-hidden flex items-center justify-center">
            {src ? <img src={src} alt="The front door when it was opened" className="w-full h-full object-contain" /> : <span className="text-paper/80 text-[13px]">{err ?? 'Loading…'}</span>}
          </div>
          <div className="flex justify-end"><button type="button" autoFocus className={cx(btn, 'bg-paper text-forest border-forest')} onClick={done}>Close</button></div>
        </div>
      </div>
    );
  };
  root.render(<Pic />);
}

/** remote: the office computer helper is connected, so the server opens the door (from anywhere). camera: show the door picture first. */
export async function openDoor(remote = false, camera = false, asked = false, onOpening?: () => void): Promise<void> {
  const native = isNative();
  if (remote && !asked) {
    const ok = camera ? await askWithPicture() : await uiConfirm('Open the front door now?', { okLabel: '🚪 Open', cancelLabel: 'Cancel' });
    if (!ok) return;
  }
  onOpening?.(); // Dec 22 client: "Says opening even when only look pic" - only now say Opening
  // A browser only allows the pop-up right on the click, so open it first and fill it in after.
  const w = native || remote ? null : window.open('about:blank', 'zlz-door', 'width=360,height=180');
  try {
    const r = await api<{ data: OpenAnswer }>('/api/door/open', { method: 'POST', body: JSON.stringify({ how: native ? 'app' : 'computer' }) });
    if (r.data.via === 'bridge') {
      try { w?.close(); } catch { /* */ }
      uiNotify(r.data.ok ? '🚪 The door is open.' : (r.data.error ?? "The door didn't open."), r.data.ok ? 'ok' : 'err');
      return;
    }
    if (!r.data.url) { uiNotify("Couldn't open the door. Try again.", 'err'); return; }
    if (native) {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
      try {
        const res = await fetch(r.data.url, { signal: ctl.signal });
        // Dec 13: the door answers a wrong password with a normal page {"retcode":-1, "message":"Wrong Password"}.
        const said = await res.text().catch(() => '');
        const opened = res.ok && !/"retcode"\s*:\s*-/.test(said);
        uiNotify(opened ? '🚪 The door is open.' : "The door didn't open. Check the door's username and password.", opened ? 'ok' : 'err');
      } catch { uiNotify("Couldn't reach the door. It works only on the office Wi-Fi.", 'err'); }
      finally { clearTimeout(t); }
      return;
    }
    const win = w ?? window.open('about:blank', 'zlz-door', 'width=360,height=180');
    if (!win) { uiNotify('Your browser blocked the door window. Allow pop-ups for this site and tap again.', 'err'); return; }
    win.location.href = r.data.url;
    setTimeout(() => { try { win.close(); } catch { /* already closed */ } }, 4000);
    // Dec 22 client: "goes in a circle ... not bringing me to the camera" - this way is used only when the office
    // computer helper is NOT connected: no picture, and it works only on the office Wi-Fi. Say so honestly.
    uiNotify('🚪 Sent the open signal from this device. It works only on the office Wi-Fi, and there is no camera picture because the office computer helper is not connected right now.', 'ok');
  } catch (e: any) {
    try { w?.close(); } catch { /* */ }
    uiNotify(e?.body?.error ?? "Couldn't open the door. Try again.", 'err');
  }
}

/** The header button: only for people allowed to open the door. */
export function OpenDoorButton() {
  // Dec 22 client (#1): a dispatcher set to "During their shift" gets / loses the button as shifts start and end.
  const q = useQuery({ queryKey: ['door'], queryFn: () => summaryPart<{ data: DoorView }>('door'), staleTime: 60_000 }); // Dec 24 speed: one office request; the office timer refreshes it (60 s)
  const [busy, setBusy] = useState(false);
  if (!q.data?.data?.canOpen) return null;
  const remote = !!q.data.data.bridgeOnline;
  const camera = !!q.data.data.camera;
  return (
    <button type="button" data-open-door disabled={busy} onClick={() => { void openDoor(remote, camera, false, () => setBusy(true)).finally(() => setTimeout(() => setBusy(false), 1500)); }}
            title="Open the front door"
            className="haptic inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-forest text-forest bg-paper px-3 py-1.5 text-[12.5px] font-bold hover:bg-sage/60 disabled:opacity-60">
      🚪 {busy ? 'Opening…' : 'Open door'}
    </button>
  );
}

const input = 'w-full rounded-[10px] border border-line bg-paper px-3 py-2 text-[14px] text-ink';
const btn = 'px-3 py-1.5 rounded-full text-[12.5px] font-bold border haptic disabled:opacity-50';

type DispDoorMode = 'never' | 'shift' | 'always';
/** Dec 22 client (#1): which dispatchers get the Open door button — each one Never / During their shift / Always. */
function DispatcherDoorAccess() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['door-dispatchers'], queryFn: () => api<{ data: Array<{ id: number; name: string; mode: DispDoorMode; onShift: boolean }> }>('/api/door/dispatchers') });
  const set = useMutation({
    mutationFn: (a: { id: number; mode: DispDoorMode }) => api(`/api/door/dispatchers/${a.id}`, { method: 'PUT', body: JSON.stringify({ mode: a.mode }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['door-dispatchers'] }); },
    onError: (e: any) => uiNotify(e?.body?.error ?? "Couldn't save.", 'err'),
  });
  const list = q.data?.data ?? [];
  return (
    <div className="space-y-1.5" data-door-dispatchers>
      <div className="text-[12.5px] font-bold text-ink">Who gets the button</div>
      <p className="text-[12px] text-muted">The office (admins) always has it. Choose for each dispatcher:</p>
      {q.isLoading && <p className="text-[12px] text-muted">Loading…</p>}
      {q.isError && <p className="text-[12px] text-red-700">Couldn't load the list. Refresh to try again.</p>}
      {!q.isLoading && !q.isError && list.length === 0 && <p className="text-[12px] text-muted">No dispatcher logins yet.</p>}
      <div className="divide-y divide-line rounded-[10px] border border-line">
        {list.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold text-ink truncate">{r.name}</div>
              {r.onShift && <div className="text-[11.5px] text-forest font-bold">On shift now</div>}
            </div>
            <select className={cx(input, 'max-w-[200px] py-1.5 text-[13px]')} value={r.mode} disabled={set.isPending}
                    onChange={(e) => set.mutate({ id: r.id, mode: e.target.value as DispDoorMode })}>
              <option value="never">Never</option>
              <option value="shift">During their shift</option>
              <option value="always">Always</option>
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Admin → Dispatch settings → Phone system: the door settings, a test, and who opened it. */
export function DoorSettingsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['door'], queryFn: () => api<{ data: DoorView }>('/api/door') });
  const log = useQuery({ queryKey: ['door-log'], queryFn: () => api<{ data: Array<{ id?: number; picture?: boolean; at: string; who: string; how: string | null; via?: string | null; ok?: boolean | null }> }>('/api/door/log') });
  const d = q.data?.data;
  const [ip, setIp] = useState<string | null>(null);
  const [user, setUser] = useState<string | null>(null);
  const [pass, setPass] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [camUrl, setCamUrl] = useState<string | null>(null);
  const [camUser, setCamUser] = useState<string | null>(null);
  const [camPass, setCamPass] = useState('');
  const [textCode, setTextCode] = useState('');
  const [shotMsg, setShotMsg] = useState<string | null>(null); // Dec 14 client: text me the door picture
  const save = useMutation({
    mutationFn: (b: Record<string, unknown>) => api('/api/door', { method: 'PUT', body: JSON.stringify(b) }),
    onSuccess: () => { setMsg('Saved.'); setIp(null); setUser(null); setPass(''); setCamUrl(null); setCamUser(null); setCamPass(''); setTextCode(''); qc.invalidateQueries({ queryKey: ['door'] }); },
    onError: (e: any) => setMsg(e?.body?.error ?? "Couldn't save."),
  });
  const textMe = useMutation({ // Dec 14 client: text the door picture to the requester's own phone
    mutationFn: () => api('/api/door/text-me', { method: 'POST' }),
    onSuccess: (r: any) => setShotMsg(`\uD83D\uDCF2 Sent to your phone ending ${r?.data?.last4 ?? ''}.`),
    onError: (e: any) => setShotMsg(e?.body?.error ?? "Couldn't send the picture."),
  });
  if (!d || d.on === undefined) return null;
  const ipVal = ip ?? d.ip ?? '';
  const userVal = user ?? d.user ?? '';
  const changed = ip !== null || user !== null || pass.length > 0;
  const fmt = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="rounded-[14px] border border-line bg-paper p-4 space-y-3" data-door-settings>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display font-semibold text-[16px] text-ink">🚪 Front door (Akuvox)</h3>
          <p className="text-[12.5px] text-muted mt-0.5">Adds an “🚪 Open door” button at the top of the app. With the office computer helper (below) it works from anywhere; without it, only on the office network.</p>
        </div>
        <button type="button" role="switch" aria-checked={!!d.on} disabled={save.isPending} onClick={() => save.mutate({ on: !d.on })}
                className={cx('shrink-0', btn, d.on ? 'bg-forest text-paper border-forest' : 'bg-paper text-muted border-line')}>{d.on ? 'On' : 'Off'}</button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Door address (IP)</span>
          <input className={input} value={ipVal} placeholder="192.168.1.57" autoComplete="off" spellCheck={false} onChange={(e) => setIp(e.target.value)} /></label>
        <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Username</span>
          <input className={input} value={userVal} placeholder="zlzapp" autoComplete="off" spellCheck={false} onChange={(e) => setUser(e.target.value)} /></label>
        <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Password</span>
          <input className={input} type="password" value={pass} placeholder={d.hasPassword ? '•••••• (saved)' : 'The “Open Relay via HTTP” password'} autoComplete="new-password" onChange={(e) => setPass(e.target.value)} /></label>
        <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Which relay</span>
          <select className={input} value={d.door ?? 1} onChange={(e) => save.mutate({ door: Number(e.target.value) })}>
            <option value={1}>Relay A (DoorNum 1)</option><option value={2}>Relay B (DoorNum 2)</option>
          </select></label>
      </div>
      <DispatcherDoorAccess />
      <div className="flex flex-wrap items-center gap-2">
        {changed && <button type="button" disabled={save.isPending} onClick={() => save.mutate({ ...(ip !== null ? { ip } : {}), ...(user !== null ? { user } : {}), ...(pass ? { password: pass } : {}) })}
                            className={cx(btn, 'bg-forest text-paper border-forest')}>Save</button>}
        {d.canOpen && !changed && <button type="button" onClick={() => void openDoor(!!d.bridgeOnline, !!d.camera).then(() => log.refetch())} className={cx(btn, 'bg-paper text-forest border-forest')}>🚪 Test: open the door</button>}
      </div>
      {msg && <p className="text-[12.5px] text-ink">{msg}</p>}
      {/* Dec 12 client: open the door from anywhere, through an office computer */}
      <div className="rounded-[10px] border border-line bg-cream/40 p-3 space-y-1.5" data-door-bridge>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-bold text-ink">🖥 Office computer helper (open from anywhere)</span>
          <span className={cx('text-[11.5px] font-bold rounded-full px-2 py-0.5', d.bridgeOnline ? 'bg-forest text-paper' : 'bg-paper text-muted border border-line')}>
            {d.bridgeOnline ? 'Connected' : d.bridgeSet ? 'Not connected' : 'Not set up'}
          </span>
          {d.bridgeSeenAt && !d.bridgeOnline && <span className="text-[11.5px] text-muted">last seen {fmt(d.bridgeSeenAt)}</span>}
        </div>
        <p className="text-[12px] text-muted">A computer at the office that is always on keeps a link to the app. When someone taps Open door, from home or anywhere, that computer opens the door. Nothing to buy or install.</p>
        <ol className="text-[12px] text-muted list-decimal pl-5 space-y-0.5">
          <li>On that office computer, open the app and tap <b>Download the helper</b>. Save it as <b>C:\ZLZ\door-bridge.ps1</b>.</li>
          <li>Open <b>PowerShell as administrator</b> and paste: <code className="bg-paper border border-line rounded px-1">powershell -ExecutionPolicy Bypass -File C:\ZLZ\door-bridge.ps1 -Install</code></li>
          <li>This card shows <b>Connected</b> within a minute. It starts by itself when the computer restarts.</li>
        </ol>
        <button type="button" className={cx(btn, 'bg-paper text-forest border-forest')} onClick={() => { void (async () => {
          if (d.bridgeSet && !(await uiConfirm('Make a new helper file? The old one stops working, so put the new one on the office computer.', { okLabel: 'Make new file' }))) return;
          try {
            const r = await api<{ data: { script: string } }>('/api/door/bridge-script', { method: 'POST', body: '{}' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([r.data.script], { type: 'text/plain' }));
            a.download = 'door-bridge.ps1'; document.body.appendChild(a); a.click(); a.remove();
            setMsg('Helper downloaded. Keep the file private: it can open the door.');
            qc.invalidateQueries({ queryKey: ['door'] });
          } catch (e: any) { setMsg(e?.body?.error ?? "Couldn't make the helper."); }
        })(); }}>⬇ Download the helper</button>
        {d.helperOld && <p className="text-[12px] font-bold text-ink">The office computer has an older helper. For the smooth door picture, download the helper again and run the line above on that computer.</p>}
      </div>
      {/* Dec 13 client: "will we be able to see a picture of the door?" */}
      <div className="rounded-[10px] border border-line bg-cream/40 p-3 space-y-2" data-door-camera>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold text-ink">📷 Door camera picture</div>
            <p className="text-[12px] text-muted">Shows a picture from the door camera when someone taps Open door, so you see who is there first. Needs the office computer helper. On the door’s settings page, <b>Surveillance</b>: set the camera’s username and password, and type them here.</p>
          </div>
          <button type="button" role="switch" aria-checked={!!d.cam} disabled={save.isPending} onClick={() => save.mutate({ cam: !d.cam })}
                  className={cx('shrink-0', btn, d.cam ? 'bg-forest text-paper border-forest' : 'bg-paper text-muted border-line')}>{d.cam ? 'On' : 'Off'}</button>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Camera username</span>
            <input className={input} value={camUser ?? d.camUser ?? ''} placeholder="Camera username" autoComplete="off" spellCheck={false} onChange={(e) => setCamUser(e.target.value)} /></label>
          <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Camera password</span>
            <input className={input} type="password" value={camPass} placeholder={d.camHasPassword ? '•••••• (saved)' : 'Camera password'} autoComplete="new-password" onChange={(e) => setCamPass(e.target.value)} /></label>
        </div>
        <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Picture link (usually leave as is)</span>
          <input className={input} value={camUrl ?? d.camUrl ?? ''} placeholder="http://192.168.1.194:8080/picture.jpg" autoComplete="off" spellCheck={false} onChange={(e) => setCamUrl(e.target.value)} /></label>
        <div className="flex flex-wrap items-center gap-2">
          {(camUrl !== null || camUser !== null || camPass.length > 0) && <button type="button" disabled={save.isPending}
            onClick={() => save.mutate({ ...(camUrl !== null ? { camUrl } : {}), ...(camUser !== null ? { camUser } : {}), ...(camPass ? { camPassword: camPass } : {}) })}
            className={cx(btn, 'bg-forest text-paper border-forest')}>Save</button>}
          {d.camera && camUrl === null && camUser === null && !camPass && <button type="button" className={cx(btn, 'bg-paper text-forest border-forest')}
            onClick={() => { void askWithPicture().then((ok) => { if (ok) void openDoor(true, false, true).then(() => log.refetch()); }); }}>📷 Test: see the door</button>}
          {d.camera && <button type="button" disabled={textMe.isPending} className={cx(btn, 'bg-paper text-forest border-forest')}
            onClick={() => { setShotMsg(null); textMe.mutate(); }}>📲 {textMe.isPending ? 'Sending…' : 'Text me the picture'}</button>}
        </div>
        {shotMsg && <p className="text-[12.5px] text-ink">{shotMsg}</p>}
      </div>
      {/* Dec 13 client: "text a code to open the door" */}
      <div className="rounded-[10px] border border-line bg-cream/40 p-3 space-y-2" data-door-text>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold text-ink">💬 Open by text</div>
            <p className="text-[12px] text-muted">Text <b>door</b> and the code (for example “door 4821”) to {d.textNumber ? <b>{d.textNumber}</b> : 'the app’s texting number'}. It opens only for people who have the Open door button, texting from the phone on their app profile. They get “🚪 The door is open.” back. Needs the office computer helper. Other numbers get no answer. 5 wrong tries pause it for 15 minutes.</p>
          </div>
          <button type="button" role="switch" aria-checked={!!d.textOn} disabled={save.isPending} onClick={() => save.mutate({ textOn: !d.textOn })}
                  className={cx('shrink-0', btn, d.textOn ? 'bg-forest text-paper border-forest' : 'bg-paper text-muted border-line')}>{d.textOn ? 'On' : 'Off'}</button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block space-y-1"><span className="text-[12.5px] font-bold text-ink">Code (4–8 numbers)</span>
            <input className={cx(input, 'max-w-[200px]')} type="password" inputMode="numeric" value={textCode} placeholder={d.textCodeSet ? '•••• (saved)' : 'e.g. 4821'} autoComplete="new-password"
                   onChange={(e) => setTextCode(e.target.value.replace(/\D/g, '').slice(0, 8))} /></label>
          {textCode.length > 0 && <button type="button" disabled={save.isPending || textCode.length < 4} onClick={() => save.mutate({ textCode })}
                                          className={cx(btn, 'bg-forest text-paper border-forest')}>Save code</button>}
        </div>
        {d.textLocked && <p className="text-[12px] font-bold text-ink">Paused: 5 wrong tries. It opens by text again within 15 minutes.</p>}
      </div>
      {d.ringUrl && ( // Nov 16 client: the bell rings -> a pop-up in the app
        <div className="rounded-[10px] border border-line bg-cream/40 p-3 space-y-1.5" data-door-ring>
          <div className="text-[12.5px] font-bold text-ink">🔔 Doorbell pop-up</div>
          <p className="text-[12px] text-muted">In the door unit’s settings, open <b>Action URL</b>, turn it on, and paste this link for the <b>Make Call</b> event. When someone rings, the office gets a pop-up “Someone is at the door” with 🚪 Open door.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="text-[11.5px] break-all bg-paper border border-line rounded-[8px] px-2 py-1">{d.ringUrl}</code>
            <button type="button" className={cx(btn, 'bg-paper text-forest border-forest')} onClick={() => { void navigator.clipboard?.writeText(d.ringUrl!).then(() => setMsg('Link copied.')); }}>Copy</button>
            <button type="button" className={cx(btn, 'bg-paper text-muted border-line')} onClick={() => { void api('/api/door/ring-key', { method: 'POST', body: '{}' }).then(() => { setMsg('New link made. Paste it in the door unit again.'); qc.invalidateQueries({ queryKey: ['door'] }); }); }}>New link</button>
          </div>
        </div>
      )}
      {(log.data?.data ?? []).length > 0 && (
        <div>
          <div className="text-[12.5px] font-bold text-ink mb-1">Opened lately</div>
          <ul className="text-[12.5px] text-muted space-y-0.5">
            {log.data!.data.slice(0, 15).map((r, i) => {
              const line = `${fmt(r.at)} · ${r.who}${r.how === 'app' ? ' (app)' : r.how === 'computer' ? ' (computer)' : r.how === 'text' ? ' (text)' : r.how === 'driver-text' ? ' (driver text)' : r.how === 'driver-app' ? ' (driver app)' : ''}`;
              return <li key={i}>{line}{r.via ? ` · through the office computer${r.ok === false ? ' — didn’t open' : r.ok === null ? ' — no answer' : ''}` : ''}
                {r.picture && r.id && <button type="button" className="ml-2 underline text-forest font-bold" onClick={() => showLogPicture(r.id!, line)}>📷 picture</button>}</li>;
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

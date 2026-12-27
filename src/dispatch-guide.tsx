/**
 * Nov 2 client: "can we make instructions for dispatchers? … and for my team, who are the admins?"
 * Nov 5 client: the office's own Dispatcher Guide replaces the short dispatcher quick guide — its words, lightly
 * matched to the app (real button names, the dispatch line). Shown on Dispatch → Now and My Dispatch, folded to
 * its section titles (tap one to open it); "Hide" folds the whole card (remembered on this device).
 * Section 4 (owner decision): the app does NOT text every store — store texts are on only where the office turned
 * them on. Admins also keep "How dispatch phones work (admins)".
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDispatchLine, type DispatchLine } from './dispatch-line'; // Nov 4 client: "(845) 363-5323 ext. 103"
import { api, getUser, centerHelpPeople } from './api';
import { uiNotify } from './ui-dialogs';

const KEY = 'zlz-dispatch-guide-closed';
const GUIDE_KEY = 'zlz-dispatcher-guide-closed'; // Nov 5 client

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="shrink-0 h-7 w-7 rounded-full bg-forest text-paper grid place-items-center text-[13px] font-extrabold">{n}</span>
      <div className="text-[13.5px] leading-snug"><b className="text-ink">{title}</b><div className="text-ink/80">{children}</div></div>
    </li>
  );
}

function useFold(key: string): [boolean, () => void] {
  const [open, setOpen] = useState<boolean>(() => { try { return localStorage.getItem(key) !== '1'; } catch { return true; } });
  const toggle = () => { const n = !open; setOpen(n); try { localStorage.setItem(key, n ? '0' : '1'); } catch { /* private mode */ } };
  return [open, toggle];
}

type Section = { n?: number; title: string; body: React.ReactNode };
// Nov 26 client: "can we make a nice design?" — an icon per section.
const ICON: Record<string, string> = {
  'Answering Calls': '📞', 'Entering and Posting Pickups': '📝', 'Following Up with Drivers': '💬', 'Supplier Notifications': '🏪',
  'Monitoring Pickups and Routes': '🗺️', 'Responding to Drivers': '🤝', 'Handling Cancellations': '❌', 'Uncovered Pickups': '🚨',
  'Center Entry': '🚪', 'System Issues': '🛠️', 'Driver and Supplier Information': '🔒', 'Urgent Situations': '⚡',
  'Transfer a Call from Your Cellphone': '☎️', 'Dispatcher Shift Responsibilities': '📅', 'End-of-Shift Handover': '✅', 'Feedback and Improvements': '💡',
  'Dispatcher chat and Announcements': '🗨️', // Dec 22 client
};

// Nov 26 client: module level, so the same text feeds the app, the PDF and the email.
const P = ({ children }: { children: React.ReactNode }) => <p className="text-[13.5px] leading-snug text-ink/85">{children}</p>;
const UL = ({ items, check }: { items: React.ReactNode[]; check?: boolean }) => check
  ? <ul className="check space-y-1 text-[13.5px] leading-snug text-ink/85">{items.map((x, i) => <li key={i} className="flex gap-2"><span className="shrink-0 mt-[1px] h-4 w-4 rounded-[4px] border-2 border-forest/60" />{x}</li>)}</ul>
  : <ul className="list-disc pl-5 space-y-1 text-[13.5px] leading-snug text-ink/85">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
const App = ({ children }: { children: React.ReactNode }) => <div className="app-note mt-1.5 rounded-[10px] bg-sage/50 px-3 py-1.5 text-[12.5px] text-forest"><b>In the app:</b> {children}</div>;
/** Dec 9 client: transfer a forwarded call back to an office extension (confirmed by Reliable PBX, tested by Yakov Taub).
 *  Used in the guide and in the ☎️ Transfer a call menu item. */
export function TransferCallSteps() {
  return <>
    <P>If you answer a Zeh L'Zeh call on your personal cellphone and need to transfer it back to an office extension:</P>
    <ol className="list-decimal pl-5 space-y-1 text-[13.5px] leading-snug text-ink/85">
      <li>While on the call, press <b>##</b>.</li>
      <li>You'll hear "Transfer."</li>
      <li>Enter the extension number.</li>
      <li>Press <b>#</b> to complete the transfer.</li>
    </ol>
    <P>Example: to transfer to extension 105, dial <b>##105#</b>. The call will transfer, and your cellphone will disconnect.</P>
    <P>Confirmed by Reliable PBX and tested by Yakov Taub.</P>
  </>;
}

/** Dec 9 client: "a tab that dispatchers have, like settings, sign out, feedback" — menu item + pop-up. */
export function TransferCallLink({ className, onClick }: { className?: string; onClick?: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => { onClick?.(); setOpen(true); }} data-transfer-call
            className={className ?? 'w-full flex items-center gap-2 px-3 py-2 rounded-[10px] text-[12px] font-bold text-[#a9c2a0] hover:bg-paper/5 haptic'}>
      <span aria-hidden>☎️</span> Transfer a call
    </button>
    {open && (
      <div className="fixed inset-0 z-[3000] bg-ink/40 grid place-items-center p-4" onClick={() => setOpen(false)} role="dialog" aria-modal="true" aria-label="Transfer a call from your cellphone">
        <div className="w-full max-w-[420px] rounded-[16px] bg-paper shadow-lift p-5 space-y-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-3">
            <div className="font-display font-semibold text-[17px] text-ink">☎️ Transfer a call from your cellphone</div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="haptic h-8 w-8 grid place-items-center rounded-full hover:bg-cream text-[16px]">✕</button>
          </div>
          <TransferCallSteps />
        </div>
      </div>
    )}
  </>;
}

export function buildSections(dl: DispatchLine): Section[] {
  return [
    { n: 1, title: 'Answering Calls', body: <><P>Answer incoming phone calls from suppliers and drivers on the dispatch line, {dl.full}. Be helpful and courteous. Enter all pickup information into the system accurately.</P></> },
    { n: 2, title: 'Entering and Posting Pickups', body: <P>Post pickups on the system so drivers can see and accept them. Make sure all information is complete and accurate.</P> },
    { n: 3, title: 'Following Up with Drivers', body: <>
      <P>Send follow-up messages to drivers when needed (<b>📣 Remind drivers</b> on the pickup). If you see a driver who regularly covers these pickups or is already in the area, you may reach out to him directly by text (<b>💬 Text driver (name)</b>).</P>
      <P>Some drivers have indicated that they are comfortable receiving calls. If you call someone and discover that they only selected this option as part of the application and do not want calls, please let us know so their preferences can be updated.</P>
      <App>after the call, tap <b>🚫 Doesn't want calls</b> in the call note. The office gets the message and updates his settings.</App></> },
    { n: 4, title: 'Supplier Notifications', body: <>{/* Nov 26 client: the office's new guide text */}
      <P>The system automatically sends a message to the supplier once a pickup is covered. Make sure the pickup is properly assigned in the system.</P>
      <App>only stores that have store texts turned on get it. For other stores, if they need to know, tap <b>💬 Text store</b> on the pickup.</App></> },
    { n: 5, title: 'Monitoring Pickups and Routes', body: <>
      <P>Make sure routes are assigned properly and pickups are running smoothly. If a driver has not arrived within 2 hours after accepting the pickup, send him a check-in text. The system has a ready-made message for this. If there is no response within 30 minutes, call the driver to check in and make sure everything is okay.</P>
      <App>Pickups → Recent shows the last 48 hours and today. Messaging → Recent sends shows what was just texted. Keep an eye on pickups that were taken a while ago and are not dropped off yet. To check in, tap <b>💬 Text</b> and pick the "Driver check-in" message (you press Send). No answer in 30 minutes? Tap <b>📞 Call</b>.</App></> },
    { n: 6, title: 'Responding to Drivers', body: <>
      <P>Every message from a driver should receive a response (check the driver messages often). If something is not running smoothly or a situation needs clarification, call the driver directly (<b>📞 Call driver (name)</b>). Make sure drivers feel supported and know who to contact when they need help.</P>
      <App>during your shift you get a text copy of driver and store texts. Reply in the app, not by text. To stop the copies: My Dispatch → <b>⚙️ My week and settings</b> (at the bottom) → Get text replies during the shift.</App></> }, // Dec 22 client
    { n: 7, title: 'Handling Cancellations', body: <>
      <P>If a supplier cancels a pickup, notify the driver personally as soon as possible. If the driver has already started driving, apologize and explain the situation. Let the driver know that his effort is appreciated and that the pickup will still count as a covered pickup. Make sure the cancellation is properly updated in the system.</P>
      <P>If a supplier repeatedly cancels pickups, notify the coordinator for follow-up.</P>
      <App>when a store texts CANCEL, the app cancels the pickup. Then call the driver who had it. When a store cancels 3 times in 30 days, the office is told too.</App></> },
    { n: 8, title: 'Uncovered Pickups', body: <P>Keep track of pickups that are still waiting for a driver. Follow up with available drivers when needed. If a pickup is urgent or difficult to cover, notify the appropriate coordinator.</P> },
    { n: 9, title: 'Center Entry', body: <>
      <P>If someone rings the doorbell, ask for their name and unit number. Only open the door for a driver.</P>
      <App>tap <b>🚪 Open door</b> at the top (if the office gave you the button). Drivers the office turned on can open it themselves around their pickup: they text <b>door</b> or tap <b>🚪 Open the front door</b> on their pickup.</App></> }, // Dec 22 client
    { n: 10, title: 'System Issues', body: <P>If something is not working properly in the system, report it. Don't assume an issue has been resolved until it is confirmed.</P> },
    { n: 11, title: 'Driver and Supplier Information', body: <P>Make sure all information entered into the system is accurate. Keep driver and supplier information private and only share it when necessary for the pickup.</P> },
    { n: 12, title: 'Urgent Situations', body: <P>If a driver is unreachable, a pickup is delayed, or something unusual happens, contact the appropriate coordinator. Don't hesitate to ask for help when needed.</P> },
    // Dec 9 client: transfer a forwarded call back to an office extension (confirmed by Reliable PBX, tested by Yakov Taub).
    { title: 'Transfer a Call from Your Cellphone', body: <TransferCallSteps /> },
    { title: 'Dispatcher Shift Responsibilities', body: <>
      <P>Dispatchers are responsible for their assigned shifts. If you need to change or remove a shift, please update it within the required timeframe so alternative coverage can be arranged. Please make sure your shift is properly covered before making changes.</P>
      <App>My Dispatch → <b>🗓️ My shifts</b> shows your next 7 days. To take more hours, tap a time under <b>🟧 Open hours</b> → Take it. A shift you took you can <b>Give back</b> up to 1 hour before it starts; for other changes, ask the office. Nobody dispatching right now? Tap <b>🙋 Take it</b>. <b>📞 My calls ring</b> sets which phone rings.</App></> }, // Dec 22 client
    { title: 'End-of-Shift Handover', body: <>
      <P>Before finishing your shift:</P>
      <UL check items={['Make sure any open pickups are communicated to the next dispatcher.', 'Sign out from your shift, and phone.', 'Pass along pending calls, follow-ups, or unresolved issues.',
        'Make sure the next dispatcher knows about anything that needs immediate attention.', "Don't leave important matters without communicating them."]} />
      <App>My Dispatch → tap <b>📝 Write handover note</b>. The next dispatcher sees it at the top until they tap <b>✓ Read</b>. Your shift ends by itself at its end time. Leaving early, or you took it with Take it? Tap <b>⏹ End my dispatching</b>.</App></> },
    { title: 'Dispatcher chat and Announcements', body: <>{/* Dec 22 client */}
      <P><b>Dispatcher chat</b> (in the menu): a green dot shows who is online. Tap a name to chat with one person, or <b>📣 Message all dispatchers</b>. In the app only, no texts.</P>
      <P><b>Announcements</b> (in the menu): notices from the office. A red number means new ones; they say NEW.</P></> },
    { title: 'Feedback and Improvements', body: <P>As this is a new system, feedback is very important and will help us improve. If you notice something that could work better, have a question, or encounter an issue, please feel free to let us know. Thank you for being part of the Zeh L'Zeh team and helping make everything run smoothly!</P> },
  ];
}

/** Nov 5 client: the office's Dispatcher Guide. `inHelp` = shown in the ? help menu pop-up (always open, no Hide). */
export function DispatcherGuide({ inHelp = false }: { inHelp?: boolean } = {}) {
  const dl = useDispatchLine();
  const [folded, toggle] = useFold(GUIDE_KEY);
  const open = inHelp || folded;
  const [shown, setShown] = useState<Set<string>>(new Set());
  const flip = (t: string) => setShown((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n; });
  const sections = buildSections(dl);
  const allOpen = shown.size === sections.length;
  return (
    <section className="rounded-[18px] border border-line bg-paper overflow-hidden" data-dispatcher-guide>
      <div className="bg-forest text-paper px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="font-display font-semibold text-[18px]">📖 Dispatcher guide</div>
          {!inHelp && <button type="button" onClick={toggle} className="haptic rounded-full bg-paper/15 px-3 py-1 text-[12.5px] font-bold">{open ? 'Hide' : 'Show'}</button>}
        </div>
        {open && <p className="mt-2 text-[13.5px] leading-snug text-paper/90"><b>Welcome!</b> {WELCOME}</p>}
        {open && <GuideButtons dl={dl} />}
      </div>
      {open && (
        <div className="p-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11.5px] text-muted">Tap a section to open it.</span>
            <button type="button" onClick={() => setShown(allOpen ? new Set() : new Set(sections.map((x) => x.title)))}
                    className="text-[12px] font-bold text-forest underline">{allOpen ? 'Close all' : 'Open all'}</button>
          </div>
          {sections.map((sec) => {
            const on = shown.has(sec.title);
            return (
              <div key={sec.title} className={`rounded-[12px] border transition-colors ${on ? 'border-forest/40 bg-cream/50' : 'border-line bg-paper'}`}>
                <button type="button" onClick={() => flip(sec.title)} aria-expanded={on} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-cream/60 rounded-[12px]">
                  <span className="shrink-0 h-9 w-9 rounded-[10px] bg-sage grid place-items-center text-[18px]" aria-hidden>{ICON[sec.title] ?? '•'}</span>
                  <span className="flex-1 min-w-0">
                    {sec.n && <span className="block text-[10.5px] font-extrabold uppercase tracking-[.06em] text-muted">Step {sec.n}</span>}
                    <span className="block text-[14px] font-bold text-ink leading-tight">{sec.title}</span>
                  </span>
                  <span className="text-muted text-[12px]">{on ? '▲' : '▼'}</span>
                </button>
                {on && <div className="px-3 pb-3 pl-[60px] space-y-1.5">{sec.body}</div>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Nov 26 client: "give me the PDF … with the logo … click a button and email it … to a new volunteer or to an existing"
// ---------------------------------------------------------------------------
const WELCOME = "Dispatchers play a vital role in keeping Zeh L'Zeh running smoothly. Your job is to make sure every pickup is handled properly, drivers are supported, and all information is entered into the system. This guide walks you through your main responsibilities during your shift.";
const LIVE_LOGO = 'https://staging.zehlzeh.org/rescue/zlz-logo-wordmark.png'; // public, so it shows in email apps
const OFFICE_SENDERS = ['admin', 'staff', 'coordinator'];

export function GuideDoc({ sections, logo }: { sections: Section[]; logo: string }) {
  return (
    <div className="guide">
      <div className="head"><img src={logo} alt="Zeh L'Zeh" /><h1>Dispatcher Guide</h1></div>
      <p><b>Welcome!</b> {WELCOME}</p>
      {sections.map((x) => (
        <div className="sec" key={x.title}>
          <h2>{ICON[x.title] ? `${ICON[x.title]}  ` : ''}{x.n ? `${x.n}. ` : ''}{x.title}</h2>
          {x.body}
        </div>
      ))}
    </div>
  );
}
export const STYLES: Array<[string, string]> = [
  ['div.guide', 'font-family:Arial,Helvetica,sans-serif;color:#1f2a24;max-width:680px;margin:0 auto'],
  ['div.head', 'border-bottom:3px solid #1f4d3a;padding-bottom:10px;margin-bottom:14px'],
  ['img', 'display:block;width:130px;height:auto;margin:0 0 6px'],
  ['h1', 'font-size:24px;color:#1f4d3a;margin:0'],
  ['div.sec', 'border:1px solid #e3ddd0;border-radius:10px;padding:10px 14px;margin:0 0 10px;page-break-inside:avoid;break-inside:avoid'],
  ['h2', 'font-size:16px;color:#1f4d3a;margin:0 0 6px'],
  ['p', 'font-size:14px;line-height:1.55;margin:0 0 8px'],
  ['ul', 'font-size:14px;line-height:1.55;margin:0 0 8px;padding-left:22px'],
  ['ul.check', 'list-style:none;padding-left:0'],
  ['ul.check li > span:first-child', 'display:inline-block;width:10px;height:10px;border:2px solid #1f4d3a;border-radius:3px;margin-right:8px;vertical-align:-1px'],
  ['.app-note', 'background:#e8efe6;border-radius:8px;padding:6px 10px;font-size:13px;line-height:1.45;color:#1f4d3a;margin-top:6px'],
];
/** The guide as plain HTML with inline styles (email apps drop style sheets). */
async function guideHtml(dl: DispatchLine, logo: string): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const doc = new DOMParser().parseFromString(`<div id="g">${renderToStaticMarkup(<GuideDoc sections={buildSections(dl)} logo={logo} />)}</div>`, 'text/html');
  const root = doc.getElementById('g')!;
  for (const [sel, css] of STYLES) root.querySelectorAll<HTMLElement>(sel).forEach((el) => el.setAttribute('style', [el.getAttribute('style'), css].filter(Boolean).join(';')));
  root.querySelectorAll('[class]').forEach((el) => el.removeAttribute('class'));
  return root.innerHTML;
}

async function downloadGuide(dl: DispatchLine) {
  const w = window.open('', '_blank');
  if (!w) { uiNotify('Your browser blocked the new window. Allow pop-ups and try again.', 'err'); return; }
  const body = await guideHtml(dl, `${location.origin}${import.meta.env.BASE_URL}zlz-logo-wordmark.png`.replace('/./', '/'));
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Zeh L'Zeh Dispatcher Guide</title>
<style>body{margin:0;padding:28px;background:#fff}@page{margin:14mm}@media print{body{padding:0}}</style></head><body>${body}</body></html>`);
  w.document.close();
  const go = () => { w.focus(); w.print(); };
  const img = w.document.querySelector('img');
  if (img && !img.complete) { img.onload = go; img.onerror = go; } else setTimeout(go, 300);
}

function GuideButtons({ dl }: { dl: DispatchLine }) {
  const [emailing, setEmailing] = useState(false);
  const canEmail = OFFICE_SENDERS.includes(String(getUser()?.role ?? ''));
  const b = 'haptic rounded-full bg-paper text-forest px-3 py-1.5 text-[12.5px] font-bold';
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={b} onClick={() => void downloadGuide(dl)}>⬇ Download PDF</button>
      {canEmail && <button type="button" className={b} onClick={() => setEmailing(true)}>✉ Email it</button>}
      {emailing && <EmailGuideDialog dl={dl} onClose={() => setEmailing(false)} />}
    </div>
  );
}

function EmailGuideDialog({ dl, onClose }: { dl: DispatchLine; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [who, setWho] = useState<{ id: number; name: string } | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const search = q.trim();
  const cand = useQuery({ queryKey: ['guide-email-cand', search], queryFn: () => centerHelpPeople.candidates(search), enabled: !who && search.length > 1 });
  const send = async () => {
    setErr(null);
    if (!who && !email.trim()) return setErr('Pick a person or type an email.');
    setBusy(true);
    try {
      const html = await guideHtml(dl, LIVE_LOGO);
      const r = await api<{ data: { status: string; to: string } }>('/api/dispatch/guide-email', { method: 'POST', body: JSON.stringify({ volunteerId: who?.id ?? null, email: email.trim() || null, html }) });
      const st = r.data.status;
      if (st === 'sent') { uiNotify(`Guide emailed to ${r.data.to}.`, 'ok'); onClose(); }
      else if (st === 'held') { uiNotify(`Saved, not sent: email is off here (test site, or email isn't connected).`, 'info'); onClose(); }
      else setErr("Couldn't send the email. Try again.");
    } catch (e: any) { setErr(e?.body?.error ?? e?.message ?? 'Try again.'); }
    finally { setBusy(false); }
  };
  const inp = 'w-full border border-line rounded-[10px] px-3 py-2 bg-paper text-[14px] text-ink';
  return (
    <div className="fixed inset-0 z-[3100] bg-ink/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-paper rounded-[16px] shadow-lift w-full max-w-[420px] p-5 text-ink" onClick={(e) => e.stopPropagation()}>
        <div className="font-display font-semibold text-[18px]">✉ Email the Dispatcher Guide</div>
        <div className="text-[12.5px] text-muted mt-1">With the logo. It goes from the office email.</div>
        <div className="mt-3 text-[11px] font-extrabold uppercase tracking-[.05em] text-muted mb-1">A volunteer</div>
        {who ? (
          <div className="flex items-center justify-between rounded-[10px] border border-line bg-cream/60 px-3 py-2 text-[14px]">
            <b>{who.name}</b><button type="button" className="text-[12.5px] font-bold text-clay" onClick={() => setWho(null)}>Change</button>
          </div>
        ) : (
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name, phone or unit #" className={inp} />
            {search.length > 1 && (
              <div className="mt-1 max-h-48 overflow-auto rounded-[10px] border border-line">
                {cand.isLoading && <div className="px-3 py-2 text-[12.5px] text-muted">Searching…</div>}
                {!cand.isLoading && (cand.data?.data ?? []).length === 0 && <div className="px-3 py-2 text-[12.5px] text-muted italic">No one matches.</div>}
                {(cand.data?.data ?? []).map((r: any) => {
                  const name = `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() + (r.unitNumber != null ? ` #${r.unitNumber}` : '');
                  return <button key={r.id} type="button" onClick={() => { setWho({ id: Number(r.id), name }); setQ(''); }}
                                 className="w-full text-left px-3 py-2 text-[13.5px] hover:bg-cream/70">{name}</button>;
                })}
              </div>
            )}
          </>
        )}
        <div className="mt-3 text-[11px] font-extrabold uppercase tracking-[.05em] text-muted mb-1">{who ? 'Email (empty = the one saved on his profile)' : 'Or type an email'}</div>
        <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" placeholder="name@example.com" className={inp} />
        {err && <div className="text-[12.5px] font-bold text-clay mt-2">{err}</div>}
        <div className="flex gap-2 mt-4">
          <button type="button" onClick={onClose} className="haptic flex-1 min-h-[44px] rounded-[10px] border border-line font-bold">Cancel</button>
          <button type="button" onClick={() => void send()} disabled={busy} className="haptic flex-1 min-h-[44px] rounded-[10px] bg-forest text-paper font-bold disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </div>
  );
}

/** Admins: "How dispatch phones work". Nov 5 client: on Admin → Dispatch settings → Phone system (was Dispatch → Now). */
export function AdminPhonesGuide() {
  const dl = useDispatchLine();
  const [open, toggle] = useFold(KEY);
  return (
    <section className="rounded-[18px] border border-line bg-paper">
      <button type="button" onClick={toggle} className="w-full flex items-center justify-between px-5 py-3 text-left">
        <span className="font-display font-semibold text-[16px] text-ink">📖 How dispatch phones work (admins)</span>
        <span className="text-muted font-bold text-[13px]">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <ol className="px-5 pb-5 space-y-3">
          <Step n={1} title="One dispatch line">All dispatch calls go to {dl.full}. The app moves {dl.short}'s forwarding to whoever is dispatching — nobody needs to log in or out of Reliable.</Step>
          <Step n={2} title="Who gets the calls">The <b>Dispatch</b> page shows it. Ways it changes: the <b>regular schedule</b> (tick "Follow the regular schedule"), a dispatcher tapping <b>Take it</b> on My Dispatch (or taking an Open hours spot), an office login tapping <b>I'm dispatching now</b>, or <b>➕ Override the schedule</b>. Gaps go to the saved <b>backup</b> cell.</Step>
          <Step n={3} title="Set up the schedule">Dispatch → <b>▸ Weekly shift template</b>: put each dispatcher on their slots. Every dispatcher needs a <b>cell number</b> on their profile ("no cell!" warns you).</Step>
          <Step n={4} title="Adding a dispatcher">Admin → Dispatch settings → Logins & attendance → invite with the <b>Dispatcher</b> role. They see only My Dispatch — no settings.</Step>
          <Step n={5} title="Only change forwarding here">Not in Reliable's own website — the app can't see changes made there. Never press ⟳ / delete on Reliable's Webhooks or API keys pages: it cuts the app off.</Step>
          <Step n={6} title="Phone settings">Admin → Dispatch settings → <b>Phone system</b>: the Reliable connection (key under {dl.short}), Subscribe webhooks, and the phone options. Risky buttons ask "Are you sure?".</Step>
          <Step n={7} title="Everything is logged">Dispatch → Calls history: every call in and out, who was on shift. Voicemails: Admin → Dispatch settings → Voicemail. Each forwarding change is saved (who, when, which number).</Step>
        </ol>
      )}
    </section>
  );
}


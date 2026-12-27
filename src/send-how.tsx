/**
 * Nov 9 client: office announcements (Messaging → Compose → Other SMS) also go by WhatsApp and
 * app notification. The Send box asks "How should this go out?" and shows the counts first
 * ("74 people: 66 by text, 8 by WhatsApp, 51 app notifications"). Server rule: announce-plan.ts.
 */
import { cx } from './design';

export type SendHow = 'each' | 'text' | 'whatsapp';
export type SendChoice = { how: SendHow; app: boolean };
export const DEFAULT_SEND_CHOICE: SendChoice = { how: 'each', app: true };
export type SendCounts = { people: number; text: number; whatsapp: number; app: number; backupText: number; noWhatsApp: number; nothing: number };
export type QuietPerson = { name: string; until: string | null };
export type SendPlan = { people: number; withApp: Record<SendHow, SendCounts>; noApp: Record<SendHow, SendCounts>; quiet?: QuietPerson[] };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "74 people: 66 by text, 8 by WhatsApp, 51 app notifications" */
export function countsLine(c: SendCounts): string {
  const parts: string[] = [];
  if (c.text) parts.push(`${c.text} by text`);
  if (c.whatsapp) parts.push(`${c.whatsapp} by WhatsApp`);
  if (c.app) parts.push(plural(c.app, 'app notification', 'app notifications'));
  return `${plural(c.people, 'person', 'people')}: ${parts.length ? parts.join(', ') : 'nothing will go out'}`;
}

/** About how long the WhatsApp messages take (they go out one at a time, about one every 10 seconds). */
export function waTimeWords(n: number): string {
  const secs = n * 10;
  if (secs < 60) return 'under a minute';
  const min = Math.round(secs / 60);
  return `about ${plural(min, 'minute', 'minutes')}`;
}

/** Short words for a saved choice (scheduled list). */
export function choiceWords(c: SendChoice | null | undefined): string {
  if (!c) return 'Text only';
  const how = c.how === 'each' ? 'Each person’s way' : c.how === 'whatsapp' ? 'WhatsApp only' : 'Text only';
  return c.app ? `${how} + app` : how;
}

const OPTIONS: Array<{ how: SendHow; label: string }> = [
  { how: 'each', label: 'The way each person chose (text, WhatsApp, app)' },
  { how: 'text', label: 'Text only' },
  { how: 'whatsapp', label: 'WhatsApp only' },
];

export function SendHowBox({ choice, onChange, plan, loading, failed }: {
  choice: SendChoice; onChange: (c: SendChoice) => void; plan: SendPlan | null; loading: boolean; failed: boolean;
}) {
  const counts = plan ? (choice.app ? plan.withApp : plan.noApp)[choice.how] : null;
  const noWa = plan ? plan.noApp.whatsapp.noWhatsApp : null;
  return (
    <div data-send-how className="rounded-[10px] border border-line bg-paper p-3 mb-3 space-y-1.5">
      <div className="text-[13px] font-extrabold text-ink">How should this go out?</div>
      {OPTIONS.map((o) => (
        <label key={o.how} className="flex items-start gap-2 text-[13px] cursor-pointer">
          <input type="radio" name="send-how" checked={choice.how === o.how}
                 onChange={() => onChange({ ...choice, how: o.how })}
                 className="mt-0.5 h-4 w-4 accent-forest" />
          <span>
            <span className={cx(choice.how === o.how && 'font-bold')}>{o.label}</span>
            {o.how === 'each' && <span className="text-muted"> (best)</span>}
            {o.how === 'whatsapp' && noWa != null && noWa > 0 && (
              <span className="block text-[11.5px] text-clay font-semibold">
                {noWa} {noWa === 1 ? 'person doesn’t' : 'people don’t'} have WhatsApp ready {'—'} they won{'’'}t get it
              </span>
            )}
          </span>
        </label>
      ))}
      <label className="flex items-center gap-2 text-[13px] cursor-pointer pt-1 border-t border-line/60">
        <input type="checkbox" checked={choice.app} onChange={(e) => onChange({ ...choice, app: e.target.checked })}
               className="h-4 w-4 accent-forest" />
        <span>Also send an app notification</span>
      </label>
      <div data-send-counts className="rounded-[8px] bg-sage/50 px-2.5 py-1.5 text-[12.5px] font-bold text-forest-deep">
        {loading ? 'Counting…' : failed || !counts ? 'Couldn’t count right now — it still goes to the same people.' : countsLine(counts)}
      </div>
      {counts && counts.nothing > 0 && (
        <div className="text-[11.5px] text-clay font-semibold">{plural(counts.nothing, 'person gets', 'people get')} nothing with this choice.</div>
      )}
      {counts && counts.backupText > 0 && choice.how === 'each' && (
        <div className="text-[11.5px] text-muted">{plural(counts.backupText, 'person', 'people')} chose WhatsApp but it isn{'’'}t ready yet, so they get a text instead.</div>
      )}
      {counts && counts.text > 0 && (
        // Nov 12 client: announcement texts come from the office number (Reliable sends 30 a minute)
        <div className="text-[11.5px] text-muted">Texts come from the office number, (845) 363-5323, about 30 a minute{counts.text > 30 ? ` (about ${Math.ceil(counts.text / 30)} minutes for all ${counts.text})` : ''}. Replies show in Dispatch → Texts.</div>
      )}
      {counts && counts.whatsapp > 0 && (
        <div className="text-[11.5px] text-muted">WhatsApp messages go out one at a time, about one every 10 seconds, so the WhatsApp number stays safe ({waTimeWords(counts.whatsapp)} for all {counts.whatsapp}).</div>
      )}
    </div>
  );
}

/** "11:00" -> "11 AM", "13:30" -> "1:30 PM" */
export function hhmmWords(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
}

/** Dec 10 client (Yakov Taub got "0 people: nothing will go out"): say who is in their quiet time,
 *  and offer "Send at <end>" or "Send anyway". Only for people picked by name. */
export function QuietNote({ quiet, override, onOverride, onSendAt }: {
  quiet: QuietPerson[]; override: boolean; onOverride: (v: boolean) => void; onSendAt: (hhmm: string) => void;
}) {
  if (quiet.length === 0) return null;
  const untils = quiet.map((q) => q.until);
  const allKnown = untils.every((u): u is string => !!u);
  const latest = allKnown ? (untils as string[]).slice().sort().pop()! : null;
  const one = quiet.length === 1;
  return (
    <div data-quiet-note className="rounded-[10px] border border-clay/40 bg-clay-soft/40 p-3 mb-3 space-y-2">
      <div className="text-[12.5px] font-bold text-clay">
        {one
          ? `${quiet[0].name} is in their quiet time${quiet[0].until ? ` until ${hhmmWords(quiet[0].until)}` : ''}, so they won’t get it now.`
          : `${quiet.length} people are in their quiet time, so they won’t get it now: ${quiet.map((q) => q.until ? `${q.name} (until ${hhmmWords(q.until)})` : q.name).join(', ')}.`}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {latest && !override && (
          <button type="button" onClick={() => onSendAt(latest)}
                  className="haptic text-[12.5px] font-extrabold bg-forest text-paper px-3 py-1.5 rounded-[8px]">
            Send at {hhmmWords(latest)}
          </button>
        )}
        <label className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
          <input type="checkbox" checked={override} onChange={(e) => onOverride(e.target.checked)} className="h-4 w-4 accent-clay" />
          <span className="font-bold">Send anyway, now</span>
        </label>
      </div>
      {override && <div className="text-[11.5px] text-muted">{one ? 'They' : 'They'}{'’'}ll get it now, even though it{'’'}s their quiet time.</div>}
    </div>
  );
}

/** The line after pressing Send. */
export function sentLine(d: any): string {
  if (!d) return 'Sent.';
  if (d.background) return String(d.note ?? 'Still sending.');
  const parts: string[] = [];
  if (d.sent) parts.push(`${plural(Number(d.sent), 'text', 'texts')}${d.failed ? ` (${d.failed} failed)` : ''}`);
  else if (d.failed) parts.push(`${d.failed} texts failed`);
  const wa = d.whatsapp;
  if (wa?.queued) parts.push(`${plural(Number(wa.queued), 'WhatsApp', 'WhatsApps')} (going out one every ~10 seconds)`);
  if (wa?.texted) parts.push(`${wa.texted} texted instead of WhatsApp`);
  const ap = d.appResult;
  if (ap?.sent) parts.push(plural(Number(ap.sent), 'app notification', 'app notifications'));
  if (ap && !ap.sent && (ap.notSent || ap.failed)) parts.push(`app notifications not sent${ap.why ? ` (${ap.why})` : ''}`);
  return parts.length ? `Sent: ${parts.join(' · ')}` : 'Nothing went out.';
}

/**
 * Oct 14 client: office Help — a "?" button in the portal header with
 *   • Welcome tour: 5–8 short steps (Next / Back / Skip), the real menu item
 *     is circled when it's on screen. Opens by itself once per user (saved on
 *     the server: GET /api/help/state, POST /api/help/tour-seen; plus localStorage).
 *   • Guide: every part of the office portal THIS user can see, 2–4 plain
 *     bullets each, with an "Open" button that goes there.
 *   • Report a problem (report-problem.tsx), and for admins: Problem reports.
 * Only the menu items in `tabs` (the user's visible menu) get a section.
 * Oct 14 client: a "NEW" badge + soft pulse on the ? button, and (desktop) a
 *   one-time hint "New: Help, guide & report a problem", until this user opens
 *   the ? menu once (server: GET /api/help/state newSeen, POST /api/help/new-seen;
 *   plus localStorage). The × on the hint only closes the hint.
 * Oct 14 client: "✨ What's new" in the ? menu for everyone (the What's new list in
 *   a pop-up; "Coming soon" releases only for admins). Each user's newest viewed
 *   liveAt is saved (GET /api/help/state whatsNewSeenAt, POST /api/help/whats-new-seen;
 *   plus localStorage) → "3 new" on the menu item and a dot on the ? button.
 */
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { api, getUser, isDispatcherLogin } from './api';
import { summaryPart } from './office-summary'; // Dec 24 speed
import { cx } from './design';
import { ReportProblemHost, openReportProblem, setReportPage, ProblemReportsModal } from './report-problem';
import { lazyNamed } from './lazy-load';
const DispatcherGuide = lazyNamed(() => import('./dispatch-guide'), 'DispatcherGuide'); // Nov 5 client: the Dispatcher guide lives in the ? menu
// Oct 14 client: What's new. Nov 3 client: speed — the (long) list loads a moment after the portal opens, not in the first download.
let wnMod: typeof import('./whats-new') | null = null;
const loadWn = () => import('./whats-new').then((m) => (wnMod = m));
const WhatsNewPanel = lazyNamed(loadWn, 'WhatsNewPanel');

// Dec 22 fix: office = hidden for dispatcher logins (they can't open it); disp = only for dispatcher logins.
type Bullet = string | { t: string; need?: string; admin?: boolean; write?: boolean; office?: boolean; disp?: boolean };
type Section = {
  key: string; icon: string; title: string;
  tabs: string[];                         // shown if the user can see any of these
  open?: { tab: string; sub?: string; label?: string };
  bullets: Bullet[];
  links?: { tab: string; sub?: string; label: string; office?: boolean }[]; // Dec 22 fix: office = not for dispatchers
  whatsNew?: boolean;                     // Oct 14 client: everyone; button opens What's new
};

// Dec 2 client: "Where do I find…?" — the questions the office actually asks (most were already in the
// portal), each with a short answer and a "Go there" button. Shown at the top of the Guide, only the ones
// this user can open. `go` = the menu item (+ sub-tab for Pickups / Driver messages).
// Dec 22 fix: noDispatcher = hidden for dispatcher logins (the screen or tab is not in their menu, so "Go there" landed
// somewhere else). dispA / dispGo = the answer and the place for dispatchers, when they do it from another screen.
type Find = { g: string; q: string; a: string; go: { tab: string; sub?: string }; any?: string[]; write?: boolean;
  noDispatcher?: boolean; dispA?: string; dispGo?: { tab: string; sub?: string } };
// Dec 2 client: "Turn on the help list" (the full reviewed list, grouped).
const SHOW_FIND = true;
const FIND: Find[] = [
  {"g": "Pickups", "q": "Add a new pickup", "a": "Live Board → \"+ Add Pickup\". Pick the store under Store and the address fills in.", "go": {"tab": "live"}, "write": true},
  {"g": "Pickups", "q": "Add a delivery to a family", "a": "Live Board → \"+ Add Pickup\" → \"Delivery (from 3 Regina to a family)\" → pick the family, or \"+ New family\". Every week: Pickups → Steady → New steady pickup → tick \"🏠 This is a delivery to a family\".", "go": {"tab": "live"}, "write": true, "dispA": "Live Board → \"+ Add Pickup\" → \"Delivery (from 3 Regina to a family)\" → pick the family, or \"+ New family\"."},
  {"g": "Pickups", "q": "Remove a driver from a pickup", "a": "Open the pickup → red \"Remove\" next to the driver. It asks if you still need another driver. On a Done pickup you can only remove a driver marked \"Didn't check in\".", "go": {"tab": "live"}, "write": true},
  {"g": "Pickups", "q": "When does a pickup count as Done?", "a": "Taking it makes it Covered. A store pickup is Done when the driver checks in at the kiosk, or the office presses \"Mark done\". A delivery is Done with \"Delivered\" in the app or \"DONE\" by text.", "go": {"tab": "pickups"}},
  {"g": "Pickups", "q": "Why does it say it needs another driver?", "a": "\"Drivers needed\" is more than 1. Tap \"✓ Only needs 1 driver\" on the card or the pickup page (just today, or every week).", "go": {"tab": "live"}},
  {"g": "Pickups", "q": "Who added this pickup?", "a": "Open the pickup → \"Form by\". A store post says \"📱 STORE APP\"; a text post says \"Text\".", "go": {"tab": "live"}},
  {"g": "Pickups", "q": "Undo a cancelled pickup", "a": "Open the pickup → \"Un-cancel\".", "go": {"tab": "pickups"}, "write": true},
  {"g": "Pickups", "q": "Why was this pickup cancelled?", "a": "Usually its day was taken off the steady schedule. Pickups → Steady → the store → tick the day again → Save, then \"Un-cancel\" the pickup.", "go": {"tab": "pickups", "sub": "recurring"}, "noDispatcher": true},
  {"g": "Pickups", "q": "Put a pickup back in the queue", "a": "Open the pickup → \"Put back in queue\".", "go": {"tab": "live"}, "write": true},
  {"g": "Pickups", "q": "Still need a driver for a pickup that is done or past", "a": "Live Board → Duplicate → Drivers needed 1 → tick \"Text drivers now\" → Save.", "go": {"tab": "live"}, "write": true},
  {"g": "Pickups", "q": "Give a driver credit when the food wasn't ready", "a": "Pickups → Close out → ✗ Missed → \"Driver went, food wasn't ready\".", "go": {"tab": "pickups", "sub": "closeout"}, "write": true, "noDispatcher": true},
  {"g": "Pickups", "q": "Give a driver credit when it was cancelled", "a": "Open the cancelled pickup → \"Count it for (name)\" under the red Cancelled line.", "go": {"tab": "pickups"}, "write": true},
  {"g": "Pickups", "q": "Who got the text for this pickup", "a": "Open the pickup → \"Texted to N\".", "go": {"tab": "live"}},
  {"g": "Pickups", "q": "A driver texted \"400 DONE\". What does it mean?", "a": "They marked that pickup done by text. Open the pickup: History shows \"Marked done by text\".", "go": {"tab": "live"}},
  {"g": "Pickups", "q": "See the photo a store sent", "a": "The small photo on the pickup card (tap to make it bigger), or open the pickup → under Food.", "go": {"tab": "live"}},
  {"g": "Pickups", "q": "Pickups that have no driver yet", "a": "Pickups → Needs attention.", "go": {"tab": "pickups", "sub": "attention"}, "noDispatcher": true},
  {"g": "Pickups", "q": "Close out the day", "a": "Pickups → Close out.", "go": {"tab": "pickups", "sub": "closeout"}, "write": true, "noDispatcher": true},
  // Dec 22 client: "Update" (the ? menu) - Dec 17-22 changes.
  {"g": "Pickups", "q": "I'm a dispatcher and Pickups only shows Recent", "a": "Dispatchers see one Pickups tab: Recent (the last 48 hours and today). The office sees every tab.", "go": {"tab": "pickups"}},
  {"g": "Steady pickups", "q": "Make a new steady pickup", "a": "Pickups → Steady → \"+ New steady pickup\".", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Change or stop a steady (weekly) pickup", "a": "Pickups → Steady → open the store. Edit this time only, this and later, or the whole schedule.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Put a steady pickup on hold for a while", "a": "Pickups → Steady → \"⏸ On hold\" → pick the date it starts again → Put on hold. No texts go out, so tell the store and the driver.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "The usual driver is away. Let other drivers take it", "a": "Pickups → Steady → open the store → Edit → \"🚗 Usual driver off — open for others\" → From / To → \"Open for other drivers\". This is not \"On hold\".", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Set up a school drop-off", "a": "Pickups → Steady → Edit → tick \"Only counts when they show up\" → Save.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Change how many drivers a steady pickup needs", "a": "Pickups → Steady → open it → Edit → Drivers needed → Save.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Friday pickup at a time before candle lighting", "a": "Pickups → Steady → Edit → Time → \"Before candle lighting\" → hours → Fridays only → Save.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Make a driver the regular driver for a day", "a": "Pickups → Steady → the store → that day → add the driver.", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Steady pickups", "q": "Remind the store before the pickup", "a": "Pickups → Steady → the store → \"⏰ Remind the store before pickup\".", "go": {"tab": "pickups", "sub": "recurring"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Change a driver's phone number", "a": "Drivers → the ✏️ at the end of their row → Phone numbers → Save.", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Why isn't this driver getting texts?", "a": "Messaging → Who gets texts → find the driver. It shows the reason.", "go": {"tab": "who-gets-texts"}},
  {"g": "Drivers", "q": "A driver's texts, quiet times or on-call hours", "a": "Drivers → open the driver → \"Alerts & schedule\".", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "Turn the \"Did you drop it off?\" text on or off for a driver", "a": "Drivers → open the driver → \"Alerts & schedule\" → Messages.", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Approve a new driver", "a": "Drivers → New sign-ups → Approve or Not now.", "go": {"tab": "signups"}, "write": true},
  {"g": "Drivers", "q": "The welcome text for new drivers", "a": "Drivers → New sign-ups → Approve → \"Send welcome text\" (ticked by default). Change the words: Messaging → SMS Composer & Broadcast → Groups → \"Welcome to pickup texts\".", "go": {"tab": "signups"}},
  {"g": "Drivers", "q": "Get drivers onto the app", "a": "Drivers → tick the drivers → \"📲 Invite to the app\".", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Send someone the sign-up link", "a": "Drivers → \"📨 Send sign-up link\". \"💬 Text it\" opens a ready text (you press Send). \"📧 Email it\" sends it right away from the dispatch email. \"🔗 Copy link\" copies the link.", "go": {"tab": "volunteers"}, "write": true},
  {"g": "Drivers", "q": "Let a driver open the front door", "a": "Drivers → open the driver → \"Alerts & schedule\" → \"Open the front door by texting door\": Off, On once per pickup, or On unlimited (within 2h). Then, around their pickup, the driver texts \"door\" or taps \"🚪 Open the front door\" on their pickup in the app.", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Text a WhatsApp driver when WhatsApp isn't working", "a": "It's on for everyone. Drivers → open the driver → under App / WhatsApp / Text: \"If WhatsApp isn't working, text … instead\". Drivers can change it in their own Settings.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "Print name tags", "a": "Drivers → tick the drivers → \"🪪 Make name tags\".", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "Mailing labels or a phone list for drivers who did 4+ pickups", "a": "Drivers → \"Did at least 4 pickups last month\" → Tick all → Mailing labels or Phone list.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "How many pickups each driver did (last 3 months, last month…)", "a": "Drivers → pick the period next to \"Did at least\" (e.g. last 90 days) → 🔢 Show pickups. Most pickups first; ⬇ Download saves the list for Excel.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "Drivers who haven't taken a pickup lately", "a": "Reports → \"Driver activity\" → Needs follow-up or Inactive. Each driver shows their last pickup.", "go": {"tab": "reports"}},
  {"g": "Drivers", "q": "Drivers with no full address", "a": "Drivers → \"📭 Missing full address\" → Tick all → \"📬 Ask for address\".", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "Send drivers their driver numbers", "a": "Drivers → \"📨 Send driver numbers\".", "go": {"tab": "volunteers"}, "write": true, "noDispatcher": true},
  {"g": "Drivers", "q": "See archived drivers", "a": "Drivers → \"Show archived\" next to the count.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "A driver isn't in the member directory", "a": "Only Active and VIP drivers show, and only if their \"Show me in the directory\" switch is on. Open the driver → Status → Active or VIP.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "A driver's kiosk drop-offs are missing from their history", "a": "Drivers → the driver → Pickup history shows them as \"Brought to the kiosk\". One visit counts as one trip, however many stickers. They don't count toward rewards.", "go": {"tab": "volunteers"}},
  {"g": "Drivers", "q": "When did a driver change their settings?", "a": "Open the driver: \"Set by … · date\" under App / WhatsApp / Text, and Change history.", "go": {"tab": "volunteers"}, "noDispatcher": true},
  {"g": "Drivers", "q": "A text to a driver says \"send failed\"", "a": "They texted STOP. Call them or use App chat. They text START to get texts again.", "go": {"tab": "driver-messages"}},
  {"g": "Drivers", "q": "Who is using the app", "a": "Admin → App Usage (drivers only).", "go": {"tab": "app-usage"}},
  {"g": "Dispatch", "q": "I'm a dispatcher but I only see the driver screens", "a": "Tap the yellow bar at the top: \"Back to dispatcher view\". No yellow bar means the login isn't a dispatcher login (Admin → Dispatch settings).", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Where is the dispatcher guide?", "a": "The ? button → 🎧 Dispatcher guide.", "go": {"tab": "dispatchers-combo"}, "any": ["my-shift"]},
  {"g": "Dispatch", "q": "Change a dispatcher's schedule (who gets the calls)", "a": "Dispatch → 📅 Schedule. One day: tap the shift on the calendar → Edit. Every week: Weekly shift template.", "go": {"tab": "dispatchers-combo"}},
  {"g": "Dispatch", "q": "Dispatching shifts", "a": "Admin → Dispatching Shifts.", "go": {"tab": "shifts"}},
  {"g": "Dispatch", "q": "Nobody is dispatching. Can I take the calls?", "a": "My Dispatch → \"🙋 Take it\" (it shows only when nobody gets the calls). Calls ring you until you tap \"⏹ End my dispatching\", until the next dispatcher's shift starts, or 12 hours at most.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Stop getting the dispatch calls", "a": "My Dispatch → \"⏹ End my dispatching\" → Yes, end it.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Change which phone my dispatch calls ring", "a": "My Dispatch → \"📞 My calls ring\" → Change → My cell or Another number → Save.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Take an open shift", "a": "My Dispatch → 🟧 Open hours → tap a time → pick From and Until → Take it. It is your shift now and the office gets a message.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Give back a shift I took", "a": "My Dispatch → 🗓️ My shifts → Give back (up to 1 hour before it starts). For a shift the office gave you, ask the office.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "My shift reminder, thank-you and text copies", "a": "My Dispatch → ⚙️ My week and settings (at the bottom): Reminder before the shift, Thank-you at the end of the shift, Get text replies during the shift. The office can change them on the dispatcher's card.", "go": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Message another dispatcher", "a": "Dispatcher chat in the menu. A green dot = online now. Tap a name to chat, or \"📣 Message all dispatchers\". In the app only, no texts.", "go": {"tab": "chat-dispatchers"}},
  {"g": "Dispatch", "q": "Notices for dispatchers", "a": "Announcements in the menu. A red number = new notices; new ones say NEW. The office adds and pins them.", "go": {"tab": "announcements"}},
  {"g": "Dispatch", "q": "Open the front door", "a": "\"🚪 Open door\" at the top of the portal (only if you have the button).", "go": {"tab": "live"}, "any": ["my-shift"]},
  {"g": "Dispatch", "q": "Who gets the Open door button", "a": "The office always has it. For each dispatcher: Admin → Dispatch settings → Phone system → Front door → \"Who gets the button\": Never, During their shift, or Always.", "go": {"tab": "dispatch-setup"}},
  {"g": "Dispatch", "q": "Call a driver from my cell", "a": "📞 Call on the driver → under \"Ring first\" pick \"My cell\" → 📞 Call. Your cell rings, then it calls the driver.", "go": {"tab": "dispatchers-combo"}, "any": ["my-shift"], "dispA": "Drivers → 📞 Call on the driver, or 📞 Call driver (name) on the pickup. It calls from your own phone.", "dispGo": {"tab": "volunteers"}},
  {"g": "Dispatch", "q": "Call someone from the office number", "a": "Dispatch → \"📞 Call someone\", or 📞 Call on a driver's card.", "go": {"tab": "dispatchers-combo"}, "any": ["my-shift"], "dispA": "My Dispatch → \"📞 Call someone\". Your phone rings first; pick it up and it dials them from the office number.", "dispGo": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Did we text this person before from the office number?", "a": "Dispatch → Texts → search the name or number.", "go": {"tab": "dispatchers-combo"}, "dispA": "My Dispatch → Texts (top right) → search the name or number.", "dispGo": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Send a text from the office number", "a": "Dispatch → Texts → \"New text to a number…\".", "go": {"tab": "dispatchers-combo"}, "dispA": "My Dispatch → Texts (top right) → \"New text to a number…\".", "dispGo": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "See older calls", "a": "Dispatch → Calls → pick how many days back.", "go": {"tab": "dispatchers-combo"}, "dispA": "My Dispatch → Calls history (top right) → pick how many days back.", "dispGo": {"tab": "my-shift"}},
  {"g": "Dispatch", "q": "Change who gets the \"no driver\" alerts", "a": "Admin → Settings → No-driver alerts → Escalation contacts.", "go": {"tab": "settings"}},
  {"g": "Dispatch", "q": "Change who gets text copies of App chat", "a": "Admin → Settings → Admin users → \"💬 Chat texts\".", "go": {"tab": "settings"}},
  {"g": "Texts and messages", "q": "Read and answer drivers' messages", "a": "Messaging → Driver messages. \"Texts & WhatsApp\" for texts, \"App chat\" for the app.", "go": {"tab": "driver-messages", "sub": "chat"}},
  {"g": "Texts and messages", "q": "Send a text to all drivers or a group", "a": "Messaging → SMS Composer & Broadcast → Compose. \"Upcoming\" shows when the next automatic text goes out.", "go": {"tab": "sms-combo"}, "write": true},
  {"g": "Texts and messages", "q": "Change the name at the end of my texts", "a": "Under the text box, tap \"Edit my signature\". Each person has their own. Automatic pickup texts don't use it.", "go": {"tab": "driver-messages"}, "any": ["sms-combo", "my-shift"]},
  {"g": "Texts and messages", "q": "See WhatsApp conversations", "a": "Messaging → SMS Composer & Broadcast → \"WA threads\".", "go": {"tab": "sms-combo"}},
  {"g": "Texts and messages", "q": "See replies to an old announcement", "a": "Messaging → SMS Composer & Broadcast → 📣 Past announcements → tap one.", "go": {"tab": "sms-combo"}},
  {"g": "Texts and messages", "q": "Who gets a text right now, and why", "a": "Messaging → Who gets texts. Turn texts back on in one tap.", "go": {"tab": "who-gets-texts"}},
  {"g": "Texts and messages", "q": "See the texts and WhatsApps that just went out", "a": "Messaging → Recent sends (the last 3 days). A message sent to many people shows once (\"Sent to 12 people\"); tap Show who.", "go": {"tab": "recent-sends"}},
  {"g": "Texts and messages", "q": "A pickup text to drivers I pick by name", "a": "Messaging → SMS Composer & Broadcast → Compose → Pickup SMS → pick the drivers → Send. If some are away, app-only, paused or in quiet time, it asks \"Include them?\".", "go": {"tab": "sms-combo"}, "write": true},
  {"g": "Texts and messages", "q": "Stop texts for a holiday", "a": "Admin → Holiday & SMS Controls.", "go": {"tab": "holiday-sms"}},
  {"g": "Texts and messages", "q": "Tell someone their problem report is fixed", "a": "The ? button → Feedback → Mark fixed → Send text. Marking it Done in To-Do sends nothing.", "go": {"tab": "bug-reports"}},
  {"g": "To-dos", "q": "Make a to-do from a message", "a": "Tap the small 📋 under the message → \"📋 To-Do\".", "go": {"tab": "driver-messages"}},
  {"g": "To-dos", "q": "Add a to-do", "a": "To-Do → \"+ New task\".", "go": {"tab": "tasks"}, "write": true},
  {"g": "To-dos", "q": "Find my to-dos", "a": "To-Do → Mine, Team, Overdue or Done.", "go": {"tab": "tasks"}},
  {"g": "To-dos", "q": "Mark a to-do as being worked on or done", "a": "New → Working on it → Done. Open the to-do → Working on it, or ✓ Done (add a note). Or tap ✓ Done right on the list.", "go": {"tab": "tasks"}, "write": true},
  {"g": "To-dos", "q": "Stay updated on a to-do", "a": "Open the to-do → Follow (or add other people). Followers get an email for each comment and when it is Done.", "go": {"tab": "tasks"}},
  {"g": "To-dos", "q": "Who gets to-do emails", "a": "The person it's given to (even if you give it to yourself). Comments and Done go to who made it, who has it, and followers. Still open: a reminder email every 3 days, 8 AM to 10 PM, never on Shabbos or Yom Tov.", "go": {"tab": "tasks"}},
  {"g": "Center help and kiosk", "q": "See the center helpers' hours (punch in / out)", "a": "Center Help → \"Punch in / out (kiosk)\". Tap a name for each visit. \"Fix time\" if someone forgot to punch.", "go": {"tab": "center-help"}},
  {"g": "Center help and kiosk", "q": "Who helps at the center which day", "a": "Center Help → the calendar.", "go": {"tab": "center-help"}},
  {"g": "Center help and kiosk", "q": "Take someone off center help for one week", "a": "Center Help → the calendar → that week → tap the day → Edit → ✕ by their name → Save.", "go": {"tab": "center-help"}, "write": true},
  {"g": "Center help and kiosk", "q": "A group of helpers comes to the center", "a": "One person punches in and answers \"Coming with a group? How many people?\"", "go": {"tab": "center-help"}},
  {"g": "Center help and kiosk", "q": "Everything dropped off at the kiosk", "a": "Admin → Kiosk Activity.", "go": {"tab": "kiosk-activity"}},
  {"g": "Center help and kiosk", "q": "Someone new signs in as a guest. Are they a driver now?", "a": "No. Only the drop-off is saved (Admin → Kiosk Activity). They can tap \"📲 Text me a sign-up link\", then you approve them in Drivers → New sign-ups.", "go": {"tab": "kiosk-activity"}},
  {"g": "Center help and kiosk", "q": "The kiosk link", "a": "Admin → Settings → \"Copy kiosk link\" or \"Open the kiosk\".", "go": {"tab": "settings"}},
  {"g": "Center help and kiosk", "q": "Turn kiosk mode on or off", "a": "On the kiosk: ⚙ bottom-left → Start kiosk mode → PIN. To leave: 🔒 → PIN.", "go": {"tab": "kiosk-activity"}},
  {"g": "Center help and kiosk", "q": "Kiosk tablet is stuck or on the home screen", "a": "Swipe in from the left edge, or tap the top-left corner about 7 times → Fully PIN → menu. Frozen: hold Power + Volume Down to restart.", "go": {"tab": "kiosk-activity"}},
  {"g": "Center help and kiosk", "q": "Update the app on the kiosk tablet", "a": "Exit Fully from its menu → Play Store → Zeh L'Zeh Volunteer → Update → open Fully again.", "go": {"tab": "kiosk-activity"}},
  {"g": "Center help and kiosk", "q": "Food to handle (packing kiosk items)", "a": "Menu → Food to handle.", "go": {"tab": "food-handle"}},
  {"g": "Center help and kiosk", "q": "What the center needs (drinks, snacks)", "a": "Admin → Pantry Stock. Tick what is running low, about how many, and a note. It shows who updated it and when.", "go": {"tab": "pantry"}},
  {"g": "Stores", "q": "Approve a new store", "a": "Stores → press Approve on the new store.", "go": {"tab": "suppliers"}, "write": true},
  {"g": "Stores", "q": "Give a store an app login", "a": "Stores → the store → App access → make the login. Copy the username and password link.", "go": {"tab": "suppliers"}, "write": true},
  {"g": "Stores", "q": "Change the choices on the store post form", "a": "Admin → Settings → Store post form.", "go": {"tab": "settings"}},
  {"g": "Other", "q": "How many pickups this week / month", "a": "Reports → Numbers.", "go": {"tab": "numbers"}},
  {"g": "Other", "q": "See a food donation email that came in", "a": "Food Donations.", "go": {"tab": "donations"}},
  {"g": "Other", "q": "Make everyone update the phone app", "a": "Admin → Settings → 📱 Phone app versions → \"Require at least version\".", "go": {"tab": "settings"}},
  {"g": "Other", "q": "The screen still looks old", "a": "Press Ctrl+Shift+R. On a phone, close the app all the way and open it again.", "go": {"tab": "whats-new"}},
  {"g": "Other", "q": "What changed in the app", "a": "The ? button → ✨ What's new.", "go": {"tab": "whats-new"}},
  {"g": "Other", "q": "Change my password", "a": "Change password in the menu.", "go": {"tab": "change-password"}},
];

const SECTIONS: Section[] = [
  {
    key: 'live', icon: '📋', title: 'Live Board', tabs: ['live'], open: { tab: 'live' },
    bullets: [
      'The whole day on one page, opened at the current time (scroll up for earlier pickups). Green = covered, red = needs attention, orange = needs confirmation today (Confirm / Decline on the card), grey = finished or cancelled. "Hide finished" hides the grey ones. Tap a card to open the pickup.',
      'Tags on a card: ONE-TIME = a single pickup. STEADY = it repeats. 📱 STORE APP = the store sent it from its app. Reposted = it was put back in the queue (with when).',
      '"📤 Texted 2:06 PM · 12 min ago" = when drivers were last texted about it. Tap it to see who got the text, and why others did not. The top of the board says when the next pickup text goes out.',
      { t: 'Buttons: Assign driver, Edit, 📣 Remind drivers (asks before texting again), Repost (for a pickup whose time passed), Dismiss (close it, with a reason). "📞 Drivers happy to be called" at the top = who said a phone call is OK now.', write: true },
    ],
  },
  {
    key: 'new-pickup', icon: '➕', title: 'New pickup', tabs: ['live'], open: { tab: 'live', label: 'Go to Live Board' },
    bullets: [
      { t: 'Live Board → "+ Add Pickup" (top right).', write: true },
      'Type the store name and pick it: name, address and phone fill in. If it was used before, past contacts and addresses show — pick one or type someone else.',
      '"Use info from a previous pickup" copies an old pickup. You can find it by store, phone number or contact name.',
      '1-hour rule: a new pickup is texted at the top of the hour before its time (9:53 PM → 9:00 PM), or right away if that time passed. Tick "Text drivers now" to send it now.',
    ],
  },
  {
    key: 'pickup-drivers', icon: '🚗', title: 'Drivers on this pickup', tabs: ['live', 'pickups'],
    bullets: [
      '"Assign driver" (or "+ Add driver") shows everyone: recommended, on call and regulars first. Search by name or unit #.',
      'Taking a driver off a pickup texts the driver, and the pickup goes out again as new.',
      '"+ Someone not on our list": write down an outside helper who did the pickup. They never get our texts. One tap makes them a volunteer.',
    ],
  },
  {
    key: 'pickups', icon: '📅', title: 'Pickups', tabs: ['pickups'], open: { tab: 'pickups', sub: 'today' },
    bullets: [
      { t: 'Tabs: Today · Calendar · History (any dates, also future ones, 50 at a time, "Show more") · Steady (pickups that repeat) · Needs attention (time passed, no driver) · Close out.', office: true },
      'Dispatchers see one tab: Recent (the last 48 hours and today).', // Dec 22 client
      { t: 'Steady → "New steady pickup" (top right) adds a pickup that repeats every week. Edit a steady one: this time only, this and later, or the whole schedule.', write: true, office: true },
      { t: 'Food check: a steady pickup can text the store "Do you have food today?". YES sends it to drivers, NO cancels today, no answer = an alert to call the store.', office: true },
      { t: 'Duplicate copies a pickup to a new date and time.', write: true },
    ],
    links: [
      { tab: 'pickups', sub: 'attention', label: 'Needs attention', office: true },
      { tab: 'pickups', sub: 'recurring', label: 'Steady', office: true },
      { tab: 'pickups', sub: 'calendar', label: 'Calendar', office: true },
    ],
  },
  {
    key: 'drivers', icon: '👥', title: 'Drivers', tabs: ['volunteers'], open: { tab: 'volunteers' },
    bullets: [
      { t: 'Tap a driver to open the profile: Overview (At a glance = a one-line summary and the last 30 days), Alerts & schedule, Sign-up info, Pickup history.', office: true },
      { t: 'Each driver has 📞 Call, 💬 Text, Pickup history and Messages. Search by name, unit # or phone.', disp: true }, // Dec 22 fix: dispatcher view
      { t: 'Alerts & schedule: does this driver get pickup texts, and if not, why. Text groups, quiet times, away dates, steady pickups.', office: true },
      { t: 'On-call hours = "happy to be called". Pick "Weekdays (Mon–Thu)" or "Every day", or one day. "📞 Drivers happy to be called" on the Live Board lists them; press "Log call" after you call.', office: true },
      { t: 'New sign-ups: new drivers waiting for review. Approve (Active + Default text group) or Not now.', need: 'signups' },
      { t: '"📨 Send sign-up link" (top of Drivers): Text it (a ready text, you press Send), Email it (sends right away from the dispatch email), or Copy link.', write: true }, // Dec 22 client
      { t: 'Front door: Alerts & schedule → "Open the front door by texting door" (Off / once per pickup / unlimited within 2h). Those drivers can also tap "🚪 Open the front door" on their pickup.', office: true },
      { t: 'WhatsApp drivers: "If WhatsApp isn\'t working, text … instead" is on unless turned off (under App / WhatsApp / Text).', office: true },
    ],
    links: [{ tab: 'signups', label: 'New sign-ups' }],
  },
  {
    key: 'suppliers', icon: '🏪', title: 'Stores', tabs: ['suppliers'], open: { tab: 'suppliers' },
    bullets: [
      'Tap a store for its profile: At a glance, usual drivers, days, steady schedule, what they usually give.',
      { t: 'New stores from the public form wait for you: press Approve to show them in store lists and on the kiosk.', write: true },
      { t: '"📍 Find missing locations" puts stores with no map spot on the map. You approve each one.', admin: true },
      'Texts to the store ("driver on the way", "picked up") have switches in each store profile. They are off unless you turn them on.',
    ],
  },
  {
    key: 'messaging', icon: '💬', title: 'Messaging', tabs: ['driver-messages', 'who-gets-texts', 'chat-stores', 'recent-sends', 'sms-combo', 'emails', 'texting-rules'],
    open: { tab: 'driver-messages', sub: 'texts' },
    bullets: [
      { t: 'Driver messages: Texts, App chat, Replies to pickup texts, and Code words (every word drivers can text — PICKUPS, INFO, DONE, CANCEL, STOP… — and who used it).', need: 'driver-messages', office: true },
      { t: 'Driver messages: "Texts & WhatsApp" and "App chat". Answer drivers here.', need: 'driver-messages', disp: true }, // Dec 22 fix: dispatcher view
      { t: 'Who gets texts: who gets a text right now and who is quiet now, and why. "By time of day" shows any hour. Turn texts back on in one tap.', need: 'who-gets-texts' },
      { t: 'SMS Composer & Broadcast: "Upcoming" shows when the next automatic pickup text goes out. Compose a text to drivers or a group. A Pickup SMS to drivers picked by name asks "Include them?" for anyone away, app-only, paused or quiet.', need: 'sms-combo' },
      { t: 'Recent sends: texts and WhatsApps from the last 3 days. A message sent to many people shows once ("Sent to 12 people"); tap Show who.', need: 'recent-sends' }, // Dec 22 client
      { t: 'Small 📋 under a message: tap it, then "📋 To-Do" to make a to-do from it.', need: 'driver-messages' },
      { t: 'Emails: write a New email, Send now or Schedule it. "Automatic emails" lists the ones the system sends.', need: 'emails' },
    ],
    links: [
      { tab: 'driver-messages', sub: 'words', label: 'Code words', office: true },
      { tab: 'who-gets-texts', label: 'Who gets texts' },
      { tab: 'recent-sends', label: 'Recent sends' },
      { tab: 'texting-rules', label: 'How texting works' },
      { tab: 'sms-combo', label: 'Next text time (Upcoming)' },
    ],
  },
  {
    key: 'alerts', icon: '🔔', title: 'Alerts (the bell)', tabs: ['live', 'pickups', 'volunteers', 'suppliers', 'my-shift'],
    bullets: [
      'The bell at the top: a new text reply, a driver gave a pickup back, a store post with no driver after 15 min, a pickup starting within an hour with no driver, a reply not opened in 10 min.',
      'A new alert pops up with a beep. Tap it to open the pickup or the message.',
      'Alerts clear by themselves once handled (a driver took it, the text was answered). Dismiss / Dismiss all clears them for everyone in the office. Undo if it was a mistake.',
      '"Turn on phone alerts" is in the bell menu (on a phone, add the portal to the Home Screen first).',
    ],
  },
  {
    key: 'myshift', icon: '🕘', title: 'My Dispatch', tabs: ['my-shift'], open: { tab: 'my-shift' },
    bullets: [ // Dec 22 client
      'The top card says who is dispatching now. Your shift starts by itself; just open the app.',
      'Nobody dispatching? "🙋 Take it" and the calls ring you until you tap "⏹ End my dispatching", the next shift starts, or 12 hours at most.',
      '"📞 My calls ring": your cell or another number. Tap Change.',
      '🗓️ My shifts: the next 7 days. 🟧 Open hours: tap a time to take it as your shift. A shift you took you can Give back up to 1 hour before it starts.',
      '⚙️ My week and settings (at the bottom): Reminder before the shift, Thank-you at the end of the shift, Get text replies during the shift.',
    ],
  },
  {
    key: 'chat', icon: '🗨️', title: 'Dispatcher chat', tabs: ['chat-dispatchers'], open: { tab: 'chat-dispatchers' },
    bullets: [ // Dec 22 client
      'Chat with dispatchers and the office. A green dot = online now; "on shift" = on a shift now.',
      'Tap a name to chat with one person, or "📣 Message all dispatchers" to send one message to everyone.',
      'In the app only. It does not send texts.',
    ],
  },
  {
    key: 'announcements', icon: '📢', title: 'Announcements', tabs: ['announcements'], open: { tab: 'announcements' },
    bullets: [ // Dec 22 client
      'Notices from the office for dispatchers. Pinned ones are first.',
      'A red number on Announcements in the menu = new notices. New ones say NEW. The number goes away once you open it.',
      { t: 'The office adds, edits, pins and deletes notices.', admin: true },
    ],
  },
  {
    key: 'door', icon: '🚪', title: 'Front door', tabs: ['live', 'my-shift'],
    bullets: [ // Dec 22 client
      '"🚪 Open door" at the top of the portal opens the front door. The office always has it.',
      { t: 'Dispatchers: Admin → Dispatch settings → Phone system → Front door → "Who gets the button": Never, During their shift, or Always.', admin: true },
      'Drivers the office turned on can text "door" or tap "🚪 Open the front door" on their pickup, only around their pickup time. Every open is in the door log.',
    ],
  },
  {
    key: 'shifts', icon: '🗓️', title: 'Dispatching Shifts', tabs: ['shifts'], open: { tab: 'shifts' },
    bullets: [
      'See the shifts as a week Calendar or a List. Open shifts (no dispatcher) are marked.',
      '"New shift" adds one shift. A Series repeats every week.',
      'Click a shift to edit or cancel it. A dispatcher can Sign in / Sign out of a shift.',
      'Dispatcher roster: who dispatches and their shifts.',
    ],
  },
  {
    key: 'tasks', icon: '✅', title: 'To-Do', tabs: ['tasks'], open: { tab: 'tasks' },
    bullets: [ // Dec 22 client
      'One list of office to-dos: who has it, due date, priority, notes and history. Filters: Mine, Team, Overdue, Done.',
      { t: '"+ New task" adds one. New → Working on it → Done. Tap ✓ Done right on the list.', write: true },
      'Follow a to-do to get its emails. The person it is given to gets an email; comments and Done are emailed to who made it, who has it, and followers. Open to-dos: a reminder email every 3 days.',
      'Feedback from "Report a problem" shows here too, titled "Bug report: …". Mark them Done when fixed.',
    ],
  },
  {
    key: 'reports', icon: '📊', title: 'Reports', tabs: ['reports'], open: { tab: 'reports' },
    bullets: [
      'Pick the dates (This week, This month, Last month, This year, All time, or From–To) and the status.',
      'The numbers at the top always match the filters. Search by store or driver.',
      'Export CSV downloads the list for Excel.',
    ],
  },
  {
    key: 'kiosk', icon: '🖥️', title: 'Kiosk', tabs: ['kiosk-activity', 'settings'],
    bullets: [
      'Drivers record their drop-off on the kiosk tablet.',
      'Kiosk mode: ⚙ on the kiosk start screen → Start kiosk mode (PIN). To leave it, tap 🔒 and enter the PIN.',
      { t: 'Admin → Settings: "Open the kiosk" and "Copy kiosk link". Admin → Activity → Kiosk Activity: every drop-off.', admin: true },
    ],
    links: [{ tab: 'kiosk-activity', label: 'Kiosk Activity' }, { tab: 'settings', label: 'Settings' }],
  },
  {
    key: 'pantry', icon: '🥫', title: 'Pantry Stock', tabs: ['pantry'], open: { tab: 'pantry' },
    bullets: [ // Dec 22 client
      'Admin → Pantry Stock: tick what the center is running low on (drinks, snacks…), about how many, and a note.',
      'It shows who updated it and when.',
    ],
  },
  // Oct 14 client: "See what changed" → What's new (for everyone).
  {
    key: 'whats-new', icon: '✨', title: 'See what changed', tabs: [], whatsNew: true,
    bullets: [
      '"✨ What\'s new" in the ? menu lists every update to the portal, newest first, with the day it went live.',
      'A small dot on the ? button means there are updates you have not seen yet; the menu shows how many ("3 new"). Updates since your last look have a "New" tag.',
      'Tap an update with an arrow to read more about it.',
    ],
  },
  {
    key: 'help', icon: '❓', title: 'Help and Report a problem', tabs: ['change-password'],
    bullets: [
      'The ? button at the top opens this Guide and the short tour again.',
      'Something not working? "Report a problem" (in the ? menu, or at the bottom of the menu). Write what happened. The page and your device are sent by themselves.',
      'Your password: "Change password" in the menu.',
    ],
  },
];

// Dec 22 fix: dt = the text for dispatcher logins (they see fewer tabs).
const TOUR: { title: string; text: string; target?: string; need?: string; dt?: string }[] = [
  { title: "Welcome to the office portal 👋", text: 'This short tour shows the main parts. It takes 1 minute. You can open it again any time from the ? button at the top.' },
  { title: 'The menu', text: 'Everything is in the menu on the left (on a phone: ☰ at the top). You only see the parts you have access to.', target: 'nav' },
  { title: 'Live Board', text: 'All open pickups as cards. Tap a card to open it. Assign a driver, Edit, 📣 Remind drivers or Dismiss right from the card.', target: 'Live Board', need: 'live' },
  { title: 'Pickups', text: 'Today, Calendar, History, Steady (repeating) and Needs attention (no driver yet).', target: 'Pickups', need: 'pickups', dt: 'Recent: the pickups of the last 48 hours and today.' },
  { title: 'Drivers', text: 'Every driver: who gets texts and why, quiet times, on-call hours, and new sign-ups to approve.', target: 'Drivers', need: 'volunteers', dt: 'Every driver: 📞 Call, 💬 Text, Pickup history and Messages.' },
  { title: 'Messaging', text: 'Driver texts and chat, code words, who gets texts, and sending texts.', target: 'Messaging', need: 'driver-messages', dt: 'Driver texts, WhatsApp and App chat, and Recent sends (what just went out).' },
  { title: 'Alerts', text: 'The bell rings when something needs you: a reply, a driver gave a pickup back, a pickup with no driver. Dismiss when done.', target: 'bell' },
  // Oct 14 client: the last step points at the ? button.
  { title: 'Help any time', text: 'You can always find this guide here: the ? button at the top. It has this tour, the full Guide, and "Report a problem" if something does not work.', target: 'help' },
];

const ADMIN_ROLES = ['admin', 'staff', 'coordinator'];
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const seenKey = () => `zlz-help-tour-seen-${getUser()?.id ?? 'me'}`;
// Oct 14 client: "NEW" badge on the ? button (until the menu is opened once) + the hint's ×.
const newKey = () => `zlz-help-new-seen-${getUser()?.id ?? 'me'}`;
const hintKey = () => `zlz-help-hint-closed-${getUser()?.id ?? 'me'}`;
// Oct 14 client: newest "What's new" liveAt this user has viewed ('YYYY-MM-DDTHH:MM').
const wnKey = () => `zlz-whats-new-seen-${getUser()?.id ?? 'me'}`;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const laterStamp = (a: string | null | undefined, b: string | null | undefined) => {
  const x = a && STAMP.test(a) ? a : null; const y = b && STAMP.test(b) ? b : null;
  return !x ? y : !y ? x : (x > y ? x : y);
};
const NEW_CSS = `
@keyframes zlzHelpPulse { 0% { box-shadow: 0 0 0 0 rgb(var(--c-clay) / .55); } 70% { box-shadow: 0 0 0 9px rgb(var(--c-clay) / 0); } 100% { box-shadow: 0 0 0 0 rgb(var(--c-clay) / 0); } }
.zlz-help-pulse { animation: zlzHelpPulse 2.4s ease-out infinite; }
@media (prefers-reduced-motion: reduce) { .zlz-help-pulse { animation: none; box-shadow: 0 0 0 2px rgb(var(--c-clay) / .6); } }
`;

export function HelpMenu({ tabs, writeOk, pageLabel, onOpenTab }: {
  tabs: string[];                 // the tabs in this user's menu
  writeOk: boolean;
  pageLabel: string;              // page the user is on (sent with problem reports)
  onOpenTab: (tab: string, sub?: string) => void;
}) {
  const user = getUser();
  const isAdmin = ADMIN_ROLES.includes(String(user?.role ?? '').toLowerCase()) && tabs.includes('dispatchers-combo');
  const [menu, setMenu] = useState(false);
  const [view, setView] = useState<'tour' | 'guide' | 'reports' | 'whats-new' | 'dispatcher-guide' | null>(null);
  const dispatching = tabs.includes('dispatchers-combo') || tabs.includes('my-shift'); // Nov 5 client
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Oct 14 client: "NEW" badge + pulse, and the one-time hint (desktop).
  const [isNew, setIsNew] = useState(false);
  const [hint, setHint] = useState(false);
  // Oct 14 client: What's new — seen stamp (server + this device), and the stamp from
  // before this opening (items newer than it get a "New" tag in the pop-up).
  const [wnSeen, setWnSeen] = useState<string | null>(() => laterStamp(lsGet(wnKey()), null));
  const [wnReady, setWnReady] = useState(false);
  const [wnSince, setWnSince] = useState<string | null>(null);
  const [wnLoaded, setWnLoaded] = useState(() => !!wnMod); // Nov 3 client: speed
  useEffect(() => {
    if (wnMod) return;
    // Dec 24 speed: the What's new list is big (~340 KB); fetch it once the screen has opened and is quiet
    // (8 s, then when the browser is idle) instead of 1.5 s in, while the Live Board is still loading.
    let idle: number | null = null;
    const go = () => { loadWn().then(() => setWnLoaded(true)).catch(() => { /* badge waits for the next open */ }); };
    const t = window.setTimeout(() => {
      const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: { timeout: number }) => number) | undefined;
      if (ric) idle = ric(go, { timeout: 4000 }); else go();
    }, 8000);
    return () => { window.clearTimeout(t); if (idle != null) (window as any).cancelIdleCallback?.(idle); };
  }, []);
  const unseen = wnReady && wnLoaded && wnMod ? wnMod.unseenCount(wnSeen) : 0;
  useEffect(() => { setReportPage(pageLabel); }, [pageLabel]);
  // The bell's problem-report alert opens the list (office-alerts.tsx).
  useEffect(() => {
    const h = () => { if (isAdmin) setView('reports'); };
    window.addEventListener('zlz:problem-reports', h);
    return () => window.removeEventListener('zlz:problem-reports', h);
  }, [isAdmin]);

  // First time this user opens the portal (after this release): the tour, once.
  // Oct 14 client: the same call also says if the "NEW" badge was already seen.
  useEffect(() => {
    const tourDone = !!lsGet(seenKey());
    const newDone = !!lsGet(newKey());
    // Oct 14 client: always ask now (What's new seen stamp); tour/badge only if not done here.
    let alive = true;
    const showNew = () => { setIsNew(true); setHint(!lsGet(hintKey())); };
    summaryPart<{ tourSeen: boolean; newSeen?: boolean; whatsNewSeenAt?: string | null }>('help-state') // Dec 24 speed: with the other office parts
      .then((r) => {
        if (!alive) return;
        if (!tourDone) {
          if (r?.tourSeen) lsSet(seenKey(), '1');
          else setView((v) => v ?? 'tour');
        }
        if (!newDone) {
          if (r?.newSeen) lsSet(newKey(), '1');
          else showNew();
        }
        // Oct 14 client: What's new — the later of the server and this device; resend if the server is behind.
        const srv = laterStamp(r?.whatsNewSeenAt, null);
        const loc = laterStamp(lsGet(wnKey()), null);
        const best = laterStamp(srv, loc);
        setWnSeen(best); setWnReady(true);
        if (best && best !== srv) api('/api/help/whats-new-seen', { method: 'POST', body: JSON.stringify({ seenAt: best }) }).catch(() => {});
      })
      .catch(() => { if (alive) { if (!newDone) showNew(); setWnReady(true); } /* offline: tour next time; badge + What's new from localStorage */ });
    return () => { alive = false; };
  }, []);
  const markNewSeen = () => {
    setIsNew(false); setHint(false);
    if (lsGet(newKey())) return;
    lsSet(newKey(), '1');
    api('/api/help/new-seen', { method: 'POST' }).catch(() => {});
  };
  const closeHint = () => { setHint(false); lsSet(hintKey(), '1'); };
  // Oct 14 client: open What's new → everything live is now seen.
  const openWhatsNew = () => {
    setMenu(false);
    setWnSince(wnSeen);
    setView('whats-new');
    const markTop = (top: string | null) => {
      if (top && (!wnSeen || top > wnSeen)) {
        setWnSeen(top); lsSet(wnKey(), top);
        api('/api/help/whats-new-seen', { method: 'POST', body: JSON.stringify({ seenAt: top }) }).catch(() => {});
      }
    };
    if (wnMod) markTop(wnMod.latestLiveAt());
    else loadWn().then((m) => { setWnLoaded(true); markTop(m.latestLiveAt()); }).catch(() => {});
  };
  const markSeen = () => {
    if (lsGet(seenKey())) return;
    lsSet(seenKey(), '1');
    api('/api/help/tour-seen', { method: 'POST' }).catch(() => {});
  };

  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [menu]);

  const item = 'w-full text-left px-3 py-2 rounded-[9px] text-[14px] font-bold text-ink hover:bg-cream flex items-center gap-2';
  return (
    <div className="relative" ref={boxRef}>
      <button data-help-button onClick={() => { if (isNew) markNewSeen(); setMenu((v) => !v); }}
              aria-label={(isNew ? 'Help (new)' : 'Help') + (unseen > 0 ? `, ${unseen} new updates` : '')} title="Help"
              className={cx('haptic grid h-9 w-9 place-items-center rounded-full border border-line bg-paper hover:bg-cream text-[16px] font-extrabold text-ink', isNew && 'zlz-help-pulse')}>
        ?
      </button>
      {/* Oct 14 client: dot = What's new has updates this user hasn't seen (separate from NEW). */}
      {unseen > 0 && (
        <span data-help-wn-dot aria-hidden="true"
              className="pointer-events-none absolute -top-0.5 -left-0.5 h-2.5 w-2.5 rounded-full bg-clay ring-2 ring-paper" />
      )}
      {/* Oct 14 client: "NEW" badge + pulse until the ? menu is opened once. */}
      {isNew && (
        <>
          <style>{NEW_CSS}</style>
          <span data-help-new-badge aria-hidden="true"
                className="pointer-events-none absolute -top-2 -right-3 rounded-full bg-clay px-1.5 text-[9.5px] font-extrabold leading-[15px] tracking-[.04em] text-white shadow-sm">
            NEW
          </span>
        </>
      )}
      {/* Oct 14 client: one-time hint next to the ? (desktop only). */}
      {isNew && hint && !menu && (
        <div data-help-new-hint role="status"
             className="hidden md:flex absolute right-0 top-full mt-2.5 z-[1500] items-center gap-2 whitespace-nowrap rounded-[10px] bg-ink text-paper pl-3 pr-1.5 py-1.5 text-[12.5px] font-bold shadow-lift">
          <span className="absolute -top-1 right-3.5 h-2.5 w-2.5 rotate-45 bg-ink" aria-hidden="true" />
          <span>New: Help, guide &amp; report a problem</span>
          <button onClick={closeHint} aria-label="Close hint" className="haptic grid h-6 w-6 place-items-center rounded-full text-[14px] leading-none hover:bg-white/15">×</button>
        </div>
      )}
      {menu && (
        <div className="absolute right-0 top-full mt-2 z-[1600] w-[240px] rounded-[12px] border border-line bg-paper shadow-lift p-1.5">
          {SHOW_FIND && <button className={item} data-help-find-menu onClick={() => { setMenu(false); setView('guide'); }}>🔎 Where do I find…?</button>}{/* Dec 2 client */}
          <button className={item} onClick={() => { setMenu(false); setView('guide'); }}>📖 Guide: how to use the portal</button>
          {dispatching && <button className={item} data-help-dispatcher-guide onClick={() => { setMenu(false); setView('dispatcher-guide'); }}>🎧 Dispatcher guide</button>}{/* Nov 5 client: was on Dispatch → Now */}
          {/* Oct 14 client: What's new for everyone, with the unseen count. */}
          <button className={item} data-help-whats-new onClick={openWhatsNew}>
            <span>✨ What&apos;s new</span>
            {unseen > 0 && <span data-help-wn-count className="ml-auto shrink-0 rounded-full bg-clay px-2 py-0.5 text-[11px] font-extrabold leading-[15px] text-white">{unseen > 9 ? '9+' : unseen} new</span>} {/* Oct 14 client: cap 9+ */}
          </button>
          <button className={item} onClick={() => { setMenu(false); setView('tour'); }}>👋 Welcome tour</button>
          <button className={item} onClick={() => { setMenu(false); openReportProblem(); }}>🐞 Report a problem</button>
          {isAdmin && <button className={item} onClick={() => { setMenu(false); setView('reports'); }}>📥 Feedback</button>}
        </div>
      )}
      {view === 'tour' && <TourModal tabs={tabs} onClose={() => { markSeen(); setView(null); }} onGuide={() => { markSeen(); setView('guide'); }} />}
      {view === 'guide' && (
        <GuideModal tabs={tabs} isAdmin={isAdmin} writeOk={writeOk} role={String(user?.role ?? '')}
                    onClose={() => setView(null)}
                    onGo={(t, s) => { setView(null); onOpenTab(t, s); }}
                    onTour={() => setView('tour')}
                    onWhatsNew={openWhatsNew} />
      )}
      {view === 'dispatcher-guide' && createPortal(
        <div className="fixed inset-0 z-[2000] bg-ink/40 flex items-start justify-center overflow-y-auto p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setView(null); }}>
          <div className="relative w-full max-w-[680px] my-6" role="dialog" aria-label="Dispatcher guide">
            <button type="button" onClick={() => setView(null)} aria-label="Close" className="absolute right-3 top-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-cream text-[18px] font-bold text-ink">×</button>
            <Suspense fallback={<div className="rounded-[18px] bg-paper p-5 text-[13px] text-muted">Loading…</div>}><DispatcherGuide inHelp /></Suspense>
          </div>
        </div>, document.body)}
      {view === 'whats-new' && <WhatsNewModal isAdmin={isAdmin} newSince={wnSince} onClose={() => setView(null)} />}
      {view === 'reports' && <ProblemReportsModal onClose={() => setView(null)} onOpenTasks={tabs.includes('bug-reports') || tabs.includes('tasks') ? () => { setView(null); onOpenTab(tabs.includes('bug-reports') ? 'bug-reports' : 'tasks'); } : undefined} />}
      <ReportProblemHost />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tour
// ---------------------------------------------------------------------------
function findTarget(target?: string): HTMLElement | null {
  if (!target) return null;
  const visible = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).offsetParent !== null
    && (el as HTMLElement).getBoundingClientRect().width > 0;
  if (target === 'help') { const el = document.querySelector('[data-help-button]'); return visible(el) ? el : null; }
  if (target === 'bell') { const el = document.querySelector('button[title="Alerts"]'); return visible(el) ? el : null; }
  if (target === 'nav') { const el = document.querySelector('aside nav'); return visible(el) ? el : null; }
  for (const b of Array.from(document.querySelectorAll('aside nav button'))) {
    if (visible(b) && (b.textContent ?? '').trim().startsWith(target)) return b;
  }
  return null;
}

function TourModal({ tabs, onClose, onGuide }: { tabs: string[]; onClose: () => void; onGuide: () => void }) {
  const disp = isDispatcherLogin(); // Dec 22 fix
  const steps = useMemo(() => TOUR.filter((s) => !s.need || tabs.includes(s.need)).map((s) => (disp && s.dt ? { ...s, text: s.dt } : s)), [tabs, disp]);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = steps[Math.min(i, steps.length - 1)]!;
  const last = i >= steps.length - 1;
  useLayoutEffect(() => {
    const upd = () => setRect(findTarget(step.target)?.getBoundingClientRect() ?? null);
    upd();
    window.addEventListener('resize', upd);
    return () => window.removeEventListener('resize', upd);
  }, [i, step.target]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, steps.length - 1));
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [steps.length]);

  // Card next to the circled item when there is room, else in the middle.
  const W = 360;
  let pos: CSSProperties ={ left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  if (rect && window.innerWidth >= 700) {
    if (rect.right + W + 32 < window.innerWidth && rect.left < window.innerWidth / 3) {
      pos = { left: rect.right + 20, top: Math.max(16, Math.min(rect.top - 20, window.innerHeight - 300)) };
    } else if (rect.bottom + 260 < window.innerHeight) {
      pos = { left: Math.max(16, Math.min(rect.right - W, window.innerWidth - W - 16)), top: rect.bottom + 16 };
    }
  }
  const pad = 6;
  return createPortal(
    <div className="fixed inset-0 z-[3000]" role="dialog" aria-modal="true" aria-label="Welcome tour" data-help-tour>
      {rect ? (
        <div className="fixed rounded-[12px] ring-4 ring-amber pointer-events-none transition-all"
             style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2,
                      boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)' }} />
      ) : <div className="fixed inset-0 bg-black/45" />}
      <div className="fixed w-[min(360px,calc(100vw-24px))] rounded-[16px] bg-paper border border-line shadow-lift p-5" style={pos}>
        <div className="text-[11.5px] font-extrabold uppercase tracking-[.06em] text-muted">Step {i + 1} of {steps.length}</div>
        <div className="mt-1 font-display font-semibold text-[19px] text-ink">{step.title}</div>
        <div className="mt-2 text-[14.5px] leading-[1.45] text-ink">{step.text}</div>
        <div className="mt-3 flex gap-1">
          {steps.map((_, n) => <span key={n} className={cx('h-1.5 flex-1 rounded-full', n <= i ? 'bg-forest' : 'bg-line')} />)}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button onClick={onClose} className="haptic text-[13px] font-bold text-muted hover:text-ink px-1">Skip</button>
          <span className="flex-1" />
          {i > 0 && <button onClick={() => setI(i - 1)} className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[13.5px] font-bold text-ink hover:bg-cream">Back</button>}
          {last ? (
            <>
              <button onClick={onGuide} className="haptic rounded-[10px] border border-forest px-3 py-1.5 text-[13.5px] font-bold text-forest hover:bg-sage/50">Open the Guide</button>
              <button onClick={onClose} className="haptic rounded-[10px] bg-forest px-4 py-1.5 text-[13.5px] font-bold text-paper">Done</button>
            </>
          ) : (
            <button onClick={() => setI(i + 1)} className="haptic rounded-[10px] bg-forest px-4 py-1.5 text-[13.5px] font-bold text-paper">Next</button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Guide
// ---------------------------------------------------------------------------
function GuideModal({ tabs, isAdmin, writeOk, role, onClose, onGo, onTour, onWhatsNew }: {
  tabs: string[]; isAdmin: boolean; writeOk: boolean; role: string;
  onClose: () => void; onGo: (tab: string, sub?: string) => void; onTour: () => void;
  onWhatsNew?: () => void;   // Oct 14 client
}) {
  const [q, setQ] = useState('');
  const has = (t: string) => tabs.includes(t);
  const disp = isDispatcherLogin(role); // Dec 22 fix: hide what dispatchers can't open
  const sections = useMemo(() => SECTIONS
    .filter((s) => s.whatsNew || s.tabs.some(has)) // Oct 14 client: What's new is for everyone
    .map((s) => ({
      ...s,
      bullets: s.bullets.map((b) => (typeof b === 'string' ? { t: b } : b))
        .filter((b) => (!b.need || has(b.need)) && (!b.admin || isAdmin) && (!b.write || writeOk)
          && (!b.office || !disp) && (!b.disp || disp)),
      links: (s.links ?? []).filter((l) => has(l.tab) && (!l.office || !disp)),
      open: s.open && has(s.open.tab) ? s.open : undefined,
    }))
    .filter((s) => s.bullets.length > 0)
    .filter((s) => {
      const n = q.trim().toLowerCase();
      return !n || s.title.toLowerCase().includes(n) || s.bullets.some((b) => b.t.toLowerCase().includes(n));
    }), [tabs, isAdmin, writeOk, q, disp]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  // Dec 2 client: "Where do I find…?" — only what this user can open; the search box filters it too.
  const finds = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!SHOW_FIND) return [];
    return FIND.filter((f) => !(disp && f.noDispatcher))
      .map((f) => (disp && (f.dispA || f.dispGo) ? { ...f, a: f.dispA ?? f.a, go: f.dispGo ?? f.go } : f))
      .filter((f) => (has(f.go.tab) || (f.any ?? []).some(has)) && (!f.write || writeOk)
      && (!n || f.q.toLowerCase().includes(n) || f.a.toLowerCase().includes(n)));
  }, [tabs, writeOk, q, disp]);
  const roleName = role === 'dispatcher' ? 'Dispatcher' : role === 'admin' ? 'Admin' : role ? role[0]!.toUpperCase() + role.slice(1) : 'Office';
  const jump = (key: string) => document.getElementById(`help-sec-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return createPortal(
    <div className="fixed inset-0 z-[3000] bg-black/40 grid place-items-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="How to use the office portal" data-help-guide>
      <div className="w-full max-w-[860px] h-[94vh] flex flex-col rounded-[16px] bg-paper shadow-lift border border-line">
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-line">
          <div>
            <div className="font-display font-semibold text-[20px] text-ink">📖 How to use the office portal</div>
            <div className="text-[12.5px] text-muted">You are signed in as <b>{roleName}</b>. This guide shows only the parts you can use.</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="haptic h-9 w-9 shrink-0 grid place-items-center rounded-full hover:bg-cream text-[18px]">✕</button>
        </div>
        <div className="px-5 py-3 flex flex-wrap items-center gap-2 border-b border-line">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: hours, on hold, schedule…" aria-label="Search the guide"
                 className="flex-1 min-w-[180px] rounded-[10px] border border-line bg-paper px-3 py-1.5 text-[14px] focus:outline-none focus:border-forest" />
          <button onClick={onTour} className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[13px] font-bold text-ink hover:bg-cream">👋 Tour</button>
          <button onClick={() => { onClose(); openReportProblem(); }} className="haptic rounded-[10px] border border-line px-3 py-1.5 text-[13px] font-bold text-ink hover:bg-cream">🐞 Report a problem</button>
        </div>
        <div className="flex-1 min-h-0 flex">
          <nav className="hidden md:block w-[210px] shrink-0 overflow-y-auto border-r border-line p-2">
            {finds.length > 0 && (
              <button onClick={() => jump('find')} className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[13.5px] font-bold text-ink hover:bg-cream">
                <span className="mr-1.5">🔎</span>Where do I find…?
              </button>
            )}
            {sections.map((s) => (
              <button key={s.key} onClick={() => jump(s.key)} className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[13.5px] font-bold text-ink hover:bg-cream">
                <span className="mr-1.5">{s.icon}</span>{s.title}
              </button>
            ))}
          </nav>
          <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 space-y-4">
            {sections.length === 0 && finds.length === 0 && <div className="text-[14px] text-muted">Nothing found for "{q}".</div>}
            {finds.length > 0 && (
              <section id="help-sec-find" data-help-find className="rounded-[14px] border border-forest/40 bg-sage/30 px-4 py-3 scroll-mt-2">
                <h3 className="font-display font-semibold text-[17px] text-ink"><span className="mr-1.5">🔎</span>Where do I find…?</h3>
                <div className="mt-2 divide-y divide-line">
                  {finds.map((f, i) => (
                    <div key={f.q}>
                    {(i === 0 || finds[i - 1]!.g !== f.g) && <div className="pt-2.5 pb-0.5 text-[11.5px] font-extrabold uppercase tracking-[.06em] text-muted">{f.g}</div>}
                    <details className="group py-1.5">
                      <summary className="cursor-pointer list-none flex items-center gap-2 text-[14.5px] font-bold text-ink">
                        <span className="text-muted group-open:rotate-90 transition-transform">›</span>{f.q}
                      </summary>
                      <div className="mt-1 ml-4 flex flex-wrap items-center gap-2">
                        <span className="text-[14px] leading-[1.45] text-ink">{f.a}</span>
                        <button onClick={() => { if (has(f.go.tab)) onGo(f.go.tab, f.go.sub); else { const t = (f.any ?? []).find(has); if (t) onGo(t); } }}
                                className="haptic rounded-[9px] bg-forest px-3 py-1 text-[12.5px] font-bold text-paper">Go there →</button>
                      </div>
                    </details>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {sections.map((s) => (
              <section key={s.key} id={`help-sec-${s.key}`} className="rounded-[14px] border border-line bg-paper px-4 py-3 scroll-mt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display font-semibold text-[17px] text-ink"><span className="mr-1.5">{s.icon}</span>{s.title}</h3>
                  <span className="flex-1" />
                  {s.open && (
                    <button onClick={() => onGo(s.open!.tab, s.open!.sub)}
                            className="haptic rounded-[9px] bg-forest px-3 py-1 text-[12.5px] font-bold text-paper">{s.open.label ?? 'Open'} →</button>
                  )}
                  {s.whatsNew && onWhatsNew && (
                    <button onClick={onWhatsNew}
                            className="haptic rounded-[9px] bg-forest px-3 py-1 text-[12.5px] font-bold text-paper">Open What&apos;s new →</button>
                  )}
                </div>
                <ul className="mt-2 space-y-1.5 text-[14.5px] leading-[1.45] text-ink list-disc pl-5">
                  {s.bullets.map((b, n) => <li key={n}>{b.t}</li>)}
                </ul>
                {s.links.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {s.links.map((l) => (
                      <button key={l.label} onClick={() => onGo(l.tab, l.sub)}
                              className="haptic rounded-full border border-forest/40 bg-sage/40 px-3 py-1 text-[12.5px] font-bold text-forest hover:bg-sage">
                        {l.label} →
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Oct 14 client: What's new (the same list as Admin → Activity → What's new), read-only.
// ---------------------------------------------------------------------------
function WhatsNewModal({ isAdmin, newSince, onClose }: { isAdmin: boolean; newSince: string | null; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[3000] bg-black/40 grid place-items-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="What's new" data-help-whats-new-modal
         onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-[860px] h-[94vh] flex flex-col rounded-[16px] bg-paper shadow-lift border border-line">
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-line">
          <div>
            <div className="font-display font-semibold text-[20px] text-ink">✨ What&apos;s new</div>
            <div className="text-[12.5px] text-muted">Every update to the portal, newest first. &quot;New&quot; = came out since you last looked.</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="haptic h-9 w-9 shrink-0 grid place-items-center rounded-full hover:bg-cream text-[18px]">✕</button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto bg-cream/30 px-3 py-3 sm:px-5 sm:py-4">
          <Suspense fallback={<div className="text-[13px] text-muted">Loading…</div>}><WhatsNewPanel mode="menu" showComingSoon={isAdmin} isAdmin={isAdmin} newSince={newSince} /></Suspense>
        </div>
      </div>
    </div>,
    document.body,
  );
}

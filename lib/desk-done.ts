// Builds the "Done today" list for the owner's Today screen from journey marks.
// Pure: no server imports, so it can ship to the browser.
import type { Marks } from "./journey-marks.ts";

export type DoneItem = { key: string; name: string; what: string; at: number };

const ACTION_WORDS: Record<string, string> = {
  ideal_hello: "Said hello",
  rebook: "Offered new times",
  mark_call: "Call marked",
  paid_ask: "Payment answered",
  lead_nudge: "Messaged",
  reminder: "Reminder sent",
  followup: "Follow-up sent",
  pay_link: "Payment link sent",
  send_price: "Price sent",
  precall: "Pre-call PDF done",
  notes_today: "Notes done",
  notes_live: "Notes done",
  notes_after: "Notes done",
  replied: "Replied",
  onboard: "Onboarded",
  thanks: "Thanked",
  summary: "Summary done",
  waiting_nudge: "Meet link sent",
  welcome: "Welcomed",
};

/** Past-tense words for a desk_done item key, from its action id. */
export function doneWordsOf(itemKey: string): string {
  const actionId = String(itemKey ?? "").split("@")[0];
  return Object.prototype.hasOwnProperty.call(ACTION_WORDS, actionId) ? ACTION_WORDS[actionId] : "Done";
}

// Mark kinds that count as done items, with their fixed words. desk_done takes its words from the mark's url.
const KIND_WORDS = {
  summary_sent: "Summary sent",
  thank_you_sent: "Thank-you sent",
  followup_1: "Follow-up 1 sent",
  followup_2: "Follow-up 2 sent",
  followup_3: "Follow-up 3 sent",
  precall_sent: "Pre-call PDF sent",
  onboarded: "Onboarded",
  desk_done: "",
} as const;

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Day number of the IST (UTC+5:30) calendar day that holds `ms`. */
function istDay(ms: number): number {
  return Math.floor((ms + IST_OFFSET_MS) / DAY_MS);
}

/** Everything recorded today (IST calendar day of `now`), newest first. */
export function doneTodayOf(marks: Map<string, Marks>, nameOf: (phone: string) => string, now: number): DoneItem[] {
  const today = istDay(now);
  const out: DoneItem[] = [];
  for (const [phone, m] of marks) {
    if (!m) continue;
    // Newest first within a woman, so the kept copy of a repeated `what` is the latest one.
    const items: DoneItem[] = [];
    for (const kind of Object.keys(KIND_WORDS) as (keyof typeof KIND_WORDS)[]) {
      const mark = m[kind];
      if (!mark || typeof mark.at !== "number" || !Number.isFinite(mark.at)) continue;
      if (istDay(mark.at) !== today) continue;
      const what = kind === "desk_done" ? doneWordsOf(mark.url) : KIND_WORDS[kind];
      items.push({ key: `${phone}:${kind}`, name: nameOf(phone) || "(no name)", what, at: mark.at });
    }
    items.sort((a, b) => b.at - a.at);
    const seen = new Set<string>();
    for (const it of items) {
      if (seen.has(it.what)) continue;
      seen.add(it.what);
      out.push(it);
    }
  }
  out.sort((a, b) => b.at - a.at);
  return out;
}

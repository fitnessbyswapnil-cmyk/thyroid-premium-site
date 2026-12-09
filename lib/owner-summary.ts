/**
 * lib/owner-summary.ts — the one message a night to the coach's OWN WhatsApp
 * number: five counts from the day, and a button to Today.
 *
 * WHO IT CAN REACH: the number in OWNER_ALERT_PHONE and nobody else
 * (lib/owner-alert ownerAlertPhone). Unset: nothing is read and nothing sends.
 *
 * WHAT IT SAYS: five whole numbers. No name, phone, answer or score.
 *   {{1}} leads today        lib/metrics summarize over the Indian day so far,
 *   {{2}} booked today       the same call Today makes: never a second definition
 *   {{3}} calls to mark      lib/metrics callsToMark, the list Today shows
 *   {{4}} payments to confirm   0 until the "Confirm this sale" card exists
 *   {{5}} failures           WhatsApp messages that failed since Indian midnight
 *                            (lib/wa-status) plus Meta events given up in the
 *                            last 24 hours (lib/meta-health, not recounted here)
 *
 * WHEN (runOwnerSummary), in this order, and anything else is a skip:
 *   1. It is hour 21 in India. The hourly trigger fires at minute 7 UTC, which
 *      is minute 37 in India, so the message lands at about 21:37.
 *   2. OWNER_ALERT_PHONE is set.
 *   3. The switch nightly_summary (lib/send-modes) is exactly "on". It starts
 *      off; "owner" does not send it, because this message is about nobody.
 *   4. Tonight's claim is won (D1 booking_claims: uid "nightly", kind = the
 *      Indian date), so one night is one message whatever calls the route.
 * The numbers are built only after all four. A build that throws sends
 * nothing and frees the claim; so does a send Meta refuses.
 *
 * A dry run builds and returns the numbers at any hour, and neither claims
 * nor sends.
 *
 * No I/O of its own: the route passes the readers in, so every rule runs
 * under node --test. NEVER THROWS.
 */
import { istDayKey } from "./ist-day.ts";
import { callsToMark, callsWithoutOutcome, markWindow, summarize, type Dataset } from "./metrics.ts";
import type { Modes } from "./send-modes.ts";
import type { WhatsAppResult } from "./whatsapp.ts";
import { OWNER_ALERT_TEMPLATE } from "./owner-alert.ts";

/** The hour in India (0 to 23) the summary goes in. */
export const SUMMARY_IST_HOUR = 21;
/** booking_claims uid of the nightly claim; the kind is the Indian date. */
export const SUMMARY_CLAIM_UID = "nightly";

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The hour of the day in India, 0 to 23. */
export function istHour(ms: number): number {
  return new Date(ms + IST_OFFSET_MS).getUTCHours();
}

/** The instant the current Indian day began. */
export function istMidnightMs(ms: number): number {
  return Math.floor((ms + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
}

export type SummaryNumbers = {
  leads: number;
  booked: number;
  callsToMark: number;
  paymentsToConfirm: number;
  failures: number;
};

export type SummaryInputs = {
  /** The dataset Today computes from (lib/metrics-source). */
  data: Dataset;
  /** Failed WhatsApp statuses since Indian midnight; null when they could not be read. */
  waFailed: number | null;
  /** Meta events given up (lib/meta-health `dead`); null when the ledger could not be read. */
  metaDead: number | null;
  /** From the "Confirm this sale" card's helper once it exists. */
  paymentsToConfirm?: number;
};

const whole = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/**
 * PURE. The five numbers. Leads and booked are lib/metrics' own summary of
 * the Indian day so far; calls to mark is the length of the list Today shows.
 * A failure count that could not be read adds nothing (the route logs it).
 */
export function summaryNumbers(input: SummaryInputs, now: number): SummaryNumbers {
  const day = summarize(input.data, { from: istMidnightMs(now), to: now + 1 }, now);
  return {
    leads: day.leads,
    booked: day.booked,
    callsToMark: callsToMark(callsWithoutOutcome(input.data, now), markWindow(null), now).length,
    paymentsToConfirm: whole(input.paymentsToConfirm),
    failures: whole(input.waFailed) + whole(input.metaDead),
  };
}

/** The five numbers, in order, as plain digits. */
export function summaryParams(n: SummaryNumbers): string[] {
  return [n.leads, n.booked, n.callsToMark, n.paymentsToConfirm, n.failures].map((v) => String(whole(v)));
}

/**
 * The one body parameter of owner_alert_v1 ("Alert: {{1}}. Open inbox.").
 * Meta would not take a separate summary template as Utility (9-Dec), so the
 * nightly summary rides on the alert template. Numbers only, no names.
 */
export function summaryText(n: SummaryNumbers): string {
  const [leads, booked, toMark, payments, failures] = summaryParams(n);
  return `today ${leads} leads, ${booked} booked, ${toMark} calls to mark, ${payments} payments to confirm, ${failures} failures`;
}

export type OwnerSummaryDeps = {
  /** lib/owner-alert ownerAlertPhone: "" when unset. */
  ownerPhone: () => string;
  /** lib/send-modes readModes. */
  modes: () => Promise<Modes>;
  /** Claim tonight: lib/precall-story claimKind(db, SUMMARY_CLAIM_UID, <Indian date>, now). */
  claim: (dayKey: string, now: number) => Promise<"claimed" | "duplicate" | "unclaimed">;
  release: (dayKey: string) => Promise<unknown>;
  /** Loads the data and counts. May throw; a throw sends nothing. */
  build: (now: number) => Promise<SummaryNumbers>;
  /** Sends the template to `to`, not mirrored into the Messages tab. */
  send: (to: string, template: string, params: string[]) => Promise<WhatsAppResult>;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type OwnerSummaryResult =
  | { sent: true; numbers: SummaryNumbers }
  | { dryRun: true; numbers: SummaryNumbers }
  | { skipped: "not_time" | "no_phone" | "mode_off" | "already_sent" | "no_ledger" | "build_failed" | "send_failed" };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One night's summary, or why not. See the header for the order of the checks. */
export async function runOwnerSummary(opts: { dryRun?: boolean }, deps: OwnerSummaryDeps): Promise<OwnerSummaryResult> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  try {
    if (opts.dryRun) {
      try {
        return { dryRun: true, numbers: await deps.build(now) };
      } catch (err) {
        error(`[owner-summary] dry run: numbers could not be built: ${errText(err)}`);
        return { skipped: "build_failed" };
      }
    }
    if (istHour(now) !== SUMMARY_IST_HOUR) return { skipped: "not_time" };
    const to = deps.ownerPhone();
    if (!to) return { skipped: "no_phone" };
    const modes = await deps.modes();
    if (modes?.nightly_summary !== "on") return { skipped: "mode_off" };

    const dayKey = istDayKey(now);
    const claim = await deps.claim(dayKey, now);
    if (claim === "duplicate") return { skipped: "already_sent" };
    if (claim !== "claimed") return { skipped: "no_ledger" };

    let numbers: SummaryNumbers;
    try {
      numbers = await deps.build(now);
    } catch (err) {
      error(`[owner-summary] numbers could not be built, nothing sent: ${errText(err)}`);
      await Promise.resolve(deps.release(dayKey)).catch(() => undefined);
      return { skipped: "build_failed" };
    }

    const r = await deps
      .send(to, OWNER_ALERT_TEMPLATE, [summaryText(numbers)])
      .catch((e): WhatsAppResult => ({ sent: false, error: errText(e) }));
    if (!r.sent) {
      error(`[owner-summary] not sent: ${r.skipped ?? r.error ?? "unknown"}`);
      await Promise.resolve(deps.release(dayKey)).catch(() => undefined);
      return { skipped: "send_failed" };
    }
    log(`[owner-summary] sent for ${dayKey}`);
    return { sent: true, numbers };
  } catch (err) {
    error(`[owner-summary] threw (swallowed): ${errText(err)}`);
    return { skipped: "send_failed" };
  }
}

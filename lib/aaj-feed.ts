/**
 * lib/aaj-feed.ts — PURE: no fetch, no D1, no clock of its own.
 *
 * The parts of GET /api/admin/today that only the desk's Aaj tab reads
 * (app/admin/aaj-model.ts types them), shaped from what the route has
 * already read:
 *
 *   aajLeadOf          a journey card as one row of "Leads, last 7 days"
 *   mapMarksOf         her Blocker Map's sent and opened times (lib/blocker-map readMapChips)
 *   priceAskOf         a roadmap waiting for his price tap (lib/roadmap listRoadmapHolds)
 *   sendAskOf          a priced roadmap that cannot go by itself, to send by hand
 *   planMayGo          whether her plan may still be offered to send: not paid, no STOP, not muted
 *   reportAsksOf       reports the reader would not pass (lib/report-markers
 *                      reportsNeedingCheck), one per woman, newest first
 *   aajHealthOf        lib/health-alerts' dot as Aaj's { ok, reasons }
 *   showUpBookingsOf   the route's Cal.com bookings in the shape lib/show-up
 *                      noShowCasesForOwner reads
 */
import type { AajLead, MapMarks, PriceAsk, ReportAsk, SendAsk } from "../app/admin/aaj-model.ts";
import { draftWaLink, firstName } from "./draft-message.ts";
import { roadmapMessage } from "./roadmap-copy.ts";
import type { ClientCard } from "./next-action.ts";
import type { MapChip } from "./blocker-map.ts";
import { TOKEN_AMOUNT } from "./payment-links.ts";
import { BY_HAND, type HoldReason, type RoadmapHold } from "./roadmap.ts";
import type { ReportNeedingCheck } from "./report-markers.ts";
import type { NeedsCheckReason } from "./report-read.ts";
import type { HealthDot } from "./health-alerts.ts";
import type { BookingRecord } from "./metrics.ts";
import type { UpcomingBooking } from "./precall-story.ts";

/** Where a price tap goes: app/api/admin/roadmap/confirm, body { bookingUid, tier }. */
export const ROADMAP_CONFIRM_URL = "/api/admin/roadmap/confirm";

/** Where "Sent by hand" goes: app/api/admin/roadmap/sent, body { bookingUid }. */
export const ROADMAP_SENT_URL = "/api/admin/roadmap/sent";

/** Why her roadmap waits for his price, one line per lib/roadmap hold reason. */
export const HOLD_REASON_LABEL: Record<HoldReason | "late", string> = {
  no_consent: "No yes to the call recording is on file, so the call was not read.",
  not_read: "The call has not been read.",
  no_price: "No programme price was heard on the call.",
  two_prices: "More than one price was said on the call.",
  discount: "A lower figure was offered on the call.",
  unsure: "The price on the call was not clear.",
  not_a_tier: "The price said is not one of your prices.",
  no_link: "That price has no payment link saved.",
  typed_differs: "The price you typed is not the price heard on the call.",
  late: "The price was read more than 48 hours after the call.",
};

/** Why a report needs his eyes, one line per lib/report-read reason. */
export const REPORT_REASON_LABEL: Record<NeedsCheckReason, string> = {
  not_a_lab_report: "Not a lab report.",
  name_mismatch: "Name on report is not hers.",
  no_date: "No date on report.",
  too_old: "Report older than 12 months.",
  unparsed_value: "A value or range could not be read.",
  no_range: "A value or range could not be read.",
  no_consent: "Sent before the reading notice.",
  unreadable: "File could not be read.",
};

const isoOrNull = (t: number | null) => (t !== null && Number.isFinite(t) ? new Date(t).toISOString() : null);

/** Her map's times as ISO, or null when no live map of hers is on record. */
export function mapMarksOf(chip: MapChip | null | undefined): MapMarks | null {
  return chip ? { sentAt: isoOrNull(chip.sentAt), openedAt: isoOrNull(chip.openedAt) } : null;
}

/** One row of "Leads": the card's fields that row reads, and her map. */
export function aajLeadOf(c: ClientCard, map: MapMarks | null): AajLead {
  return {
    key: c.key, name: c.name, stage: c.stage, score: c.score, lead: c.lead, steps: c.steps,
    firstLeadAt: c.firstLeadAt, bookingUid: c.bookingUid, map,
  };
}

/** "₹25,000". */
const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/**
 * A roadmap held for his price as a "price" ask: the reason, the price to
 * offer first, and one button per tier posting { bookingUid, tier }. Null for
 * a priced roadmap that only waits to be sent (kind "waiting").
 */
export function priceAskOf(hold: RoadmapHold, name: string, tiers: readonly number[]): PriceAsk | null {
  if (hold.kind !== "confirm_price") return null;
  const reason = HOLD_REASON_LABEL[hold.reason as HoldReason | "late"] ?? "Her roadmap waits for the price.";
  return {
    kind: "price",
    key: `price:${hold.bookingUid}`,
    name,
    why: hold.suggested ? `${reason} Suggested: ${rupees(hold.suggested)}.` : reason,
    said: null,
    tiers: [...tiers],
    post: { url: ROADMAP_CONFIRM_URL, body: { bookingUid: hold.bookingUid } },
  };
}

/**
 * A priced roadmap that cannot go by itself (kind "waiting": her window is
 * shut, the price has no payment link, or he sends it himself; kind "check_send": a send was tried
 * and WhatsApp did not confirm it) as a "send" ask: why, wa.me with
 * her number and the roadmap message carrying her page (lib/roadmap-copy, the
 * words the job sends), and "Sent by hand" posting { bookingUid }. Null for a
 * roadmap waiting for its price (kind "confirm_price").
 */
export function sendAskOf(hold: RoadmapHold, name: string, phone: string): SendAsk | null {
  if ((hold.kind !== "waiting" && hold.kind !== "check_send") || !hold.url) return null;
  const first = firstName(name);
  return {
    kind: "send",
    key: `send:${hold.bookingUid}`,
    name,
    why: hold.kind === "check_send"
      ? "WhatsApp did not confirm her plan went: check her chat, and send it by hand if it is not there."
      : hold.reason === BY_HAND
      ? `${hold.price ? `Her price is ${rupees(hold.price)}` : "Her price is set"}: her plan is ready for you to send.`
      : hold.reason === "no_link"
      ? `No payment link saved for ${hold.price ? rupees(hold.price) : "this price"}: add it in Settings, or send by hand.`
      : "Her WhatsApp window is shut: send her plan from your phone.",
    page: hold.url,
    price: hold.price,
    wa: draftWaLink(phone, roadmapMessage(first === "there" ? "" : first, hold.url)),
    post: { url: ROADMAP_SENT_URL, body: { bookingUid: hold.bookingUid } },
  };
}

/** Her numbers (10 digits) among a journey's identity keys. */
export const phonesOf = (keys: readonly string[]) => keys.filter((k) => k.startsWith("p:")).map((k) => k.slice(2));

/**
 * Whether her plan, which carries the full price, may still be offered to
 * send. Not when she is won or paid a part of the fee (TOKEN_AMOUNT or more),
 * and not when any of her numbers is on the STOP list or on his do-not-message
 * list. A list that could not be read (null) offers nothing.
 */
export function planMayGo(
  her: { won: boolean; keys: readonly string[]; person: { rows: readonly { paidAmount: number | null }[] } },
  stopped: ReadonlySet<string> | null,
  muted: ReadonlySet<string> | null,
): boolean {
  if (her.won || her.person.rows.some((r) => (r.paidAmount ?? 0) >= TOKEN_AMOUNT)) return false;
  return !!stopped && !!muted && !phonesOf(her.keys).some((p) => stopped.has(p) || muted.has(p));
}

/**
 * The reports to check, for the women `nameOf` knows (by phone key), one per
 * woman: the newest of hers, as `reports` comes newest first. Her chat opens
 * from the inbox; the file itself stays in Drive.
 */
export function reportAsksOf(reports: readonly ReportNeedingCheck[], nameOf: ReadonlyMap<string, string>): ReportAsk[] {
  const seen = new Set<string>();
  const out: ReportAsk[] = [];
  for (const r of reports) {
    const name = nameOf.get(r.phoneKey);
    if (name === undefined || seen.has(r.phoneKey)) continue;
    seen.add(r.phoneKey);
    out.push({
      kind: "report",
      key: `report:${r.fileId}`,
      name,
      why: REPORT_REASON_LABEL[r.reason] ?? "The reader could not pass it.",
      reportUrl: null,
      chat: "/inbox",
    });
  }
  return out;
}

/** Green is ok; red carries its reasons. */
export const aajHealthOf = (dot: HealthDot): { ok: boolean; reasons: string[] } => ({ ok: dot.dot === "green", reasons: dot.reasons });

/**
 * lib/metrics bookings as lib/show-up's UpcomingBooking: her 10 digits as the
 * phone key, "cancelled" or "accepted", and no event slug (read as the free call).
 */
export function showUpBookingsOf(bookings: readonly BookingRecord[]): UpcomingBooking[] {
  return bookings.map((b) => {
    const phone = String(b.phone ?? "").replace(/\D/g, "").slice(-10);
    return {
      uid: b.uid,
      startMs: Date.parse(b.startAt),
      status: b.cancelled ? "cancelled" : "accepted",
      eventSlug: "",
      phones: phone.length === 10 ? [phone] : [],
      name: b.name,
      email: b.email,
      rescheduledFromUid: "",
    };
  });
}

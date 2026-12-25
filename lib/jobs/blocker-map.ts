/**
 * lib/jobs/blocker-map.ts — sends each booked woman the private link to her
 * Blocker Map (lib/blocker-map, app/map/[token]) before her call, inside the
 * five-minute poll.
 *
 * WHICH MAP, AND WHEN (lib/blocker-map decideMap)
 *   quiz     no map went yet, no verified report, the booking was first seen
 *            3 hours ago and the call is at least 3 hours away.
 *   report   a verified report (lib/report-markers) and the call at least an
 *            hour away: once, worded "updated" when the quiz map went.
 * NEVER: a cancelled booking, a slot her phone has no live Cal.com booking at
 * (ctx.calBookings: the sheet can miss a move or a cancel; Cal.com unreadable:
 * nothing at all), a number that replied STOP (ctx.optedOut) or is on his
 * do-not-message list (ctx.messagesOff), under an hour before the call, a
 * woman the blocker_map switch does not cover
 * (lib/send-modes, "owner" = his test identities only), outside 09:00 to
 * 21:00 IST.
 *
 * HOW IT REACHES HER
 *   her window open   a free-form text with the link (lib/blocker-copy
 *                     MESSAGES), copied into the inbox.
 *   window shut       precall_map_ready_v1 (UTILITY, first name + URL button)
 *                     once precall_map_template_approved is on; until then
 *                     nothing, and the next poll looks again. A window that
 *                     cannot be read counts as shut.
 *
 * ONCE. ctx.takeSend() before each send (false: stop, the next poll picks it
 * up), then the claim in D1 (claimMap) with the new link's token. Meta said no,
 * or nothing was attempted: the claim and its token are dropped and the next
 * poll tries again. An unknown outcome keeps the claim, so it never goes twice.
 * No database: nothing is sent.
 *
 * DRY RUN: reads the sheet rows it is given, D1, which women have a verified
 * report (one read for all of them) and the Messages tab; writes and sends
 * nothing. `items` lists each woman who would get a map now, which version,
 * and how. Logs and items carry the last four digits of her phone, never her
 * name.
 */
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";
import type { D1Database } from "../ledger.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import { readModes, modeCovers, type Modes, type SendMode } from "../send-modes.ts";
import { readFlags, type Flags } from "../automation-flags.ts";
import { phoneKeysWithVerifiedReport } from "../report-markers.ts";
import { CAL_SAME_SLOT_TOLERANCE_MS, isWithinSendingHoursIST } from "../reminder-plan.ts";
import { replyWindow } from "../summary.ts";
import { sendDidNotGo } from "../show-up.ts";
import { callWhen } from "../call-snapshot.ts";
import { MAP_TEMPLATE, MESSAGES } from "../blocker-copy.ts";
import {
  MIN_LEAD_MS,
  bookingsFromSheet,
  claimMap,
  decideMap,
  firstNameFor,
  mapUrl,
  mapsFor,
  markMapSent,
  newToken,
  noteBookingsSeen,
  phoneKeyOf,
  readBookingMaps,
  releaseMap,
  tokenHash,
  type BookingMaps,
  type MapChannel,
  type SheetBooking,
} from "../blocker-map.ts";

type InboxMessage = { phone: string; direction: "in" | "out"; ts: string };

export type BlockerMapDeps = {
  readModes: (db: D1Database | null) => Promise<Modes>;
  readFlags: (db: D1Database | null) => Promise<Flags>;
  covers: (mode: SendMode, who: { name: string; email: string; phone: string }) => boolean;
  /** Which of these phone keys have a verified report: one read for the whole run. */
  verifiedReports: (db: D1Database, phoneKeys: readonly string[]) => Promise<ReadonlySet<string>>;
  /** The inbox's Messages tab, for her 24-hour window. */
  messages: () => Promise<InboxMessage[]>;
  sendText: (to: string, text: string) => Promise<WhatsAppResult>;
  /** precall_map_ready_v1: her first name as {{1}}, her token as the button's {{1}}. */
  sendTemplate: (to: string, first: string, token: string) => Promise<WhatsAppResult>;
  /** One outbound row in the Messages tab, so the inbox shows what she was sent. */
  logOut: (entry: { phone: string; text: string; messageId: string; now: number }) => Promise<void>;
  newToken: () => string;
};

export const BLOCKER_MAP_DEPS: BlockerMapDeps = {
  readModes: (db) => readModes(db),
  readFlags: (db) => readFlags(db),
  covers: (mode, who) => modeCovers(mode, who),
  verifiedReports: (db, phoneKeys) => phoneKeysWithVerifiedReport(db, phoneKeys),
  messages: async () => (await import("../wa-messages.ts")).readMessages(),
  sendText: async (to, text) => (await import("../whatsapp.ts")).sendWhatsAppText(to, text),
  sendTemplate: async (to, first, token) => {
    const wa = await import("../whatsapp.ts");
    // Meta matches a template on name AND language; "English" may be stored as en, en_US or en_GB.
    return wa.sendTryingLanguages((language) => wa.sendWhatsAppTemplate(to, MAP_TEMPLATE, [first], language, token));
  },
  logOut: async (e) =>
    (await import("../wa-messages.ts")).appendMessage({
      ts: new Date(e.now).toISOString(),
      phone: e.phone,
      direction: "out",
      text: e.text,
      messageId: e.messageId,
      name: "",
    }),
  newToken,
};

/** Meta's refusal of a free-form text outside her window (lib/whatsapp sendWhatsAppText). */
const WINDOW_SHUT = /131047|window has closed/i;

const didNotGo = (r: WhatsAppResult) => sendDidNotGo(r) || WINDOW_SHUT.test(r.error ?? "");

type Due = { b: SheetBooking; phoneKey: string; version: "quiz" | "report"; updated: boolean };

/** Her phone has a live Cal.com booking at the sheet's slot (the call reminders' same-slot tolerance). */
const liveOnCal = (cal: ReadonlyMap<string, readonly number[]>, b: SheetBooking) =>
  (cal.get(b.phone10) ?? []).some((start) => Math.abs(start - b.slotAt) <= CAL_SAME_SLOT_TOLERANCE_MS);

/** Her report map has been claimed or sent for this booking. */
const reportTaken = (m: BookingMaps) => !!m.report && (m.report.claimedAt != null || m.report.sentAt != null);

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function runBlockerMapJobs(ctx: JobCtx, deps: BlockerMapDeps = BLOCKER_MAP_DEPS): Promise<JobResult> {
  const result = emptyResult("blocker-map");
  const skip = (reason: string) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
  };
  try {
    const bookings = bookingsFromSheet(ctx.sheet.header, ctx.sheet.rows, ctx.now);
    if (!bookings.length) return result;
    // The map names her call's day and time, and the sheet can miss a move or
    // a cancel: no Cal.com this run, no map.
    const cal = ctx.calBookings;
    if (!cal) {
      for (let i = 0; i < bookings.length; i++) skip("cal_unavailable");
      return result;
    }

    const db = await ctx.db().catch(() => null);
    if (!db && !ctx.dryRun) {
      for (let i = 0; i < bookings.length; i++) skip("no_ledger");
      return result;
    }
    const [modes, flags] = await Promise.all([deps.readModes(db), deps.readFlags(db)]);
    const mode = modes.blocker_map;

    // Live bookings still far enough ahead. Each is noted in D1 the first
    // time it is seen, whoever the switch covers, so "3 hours after booking"
    // holds from the booking and not from the day the switch was turned on.
    const stop = await ctx.optedOut(bookings.filter((b) => !b.cancelled && liveOnCal(cal, b)).map((b) => b.phone10));
    if (!stop) {
      for (let i = 0; i < bookings.length; i++) skip("stop_list_unreadable");
      return result;
    }
    const off = ctx.messagesOff;
    if (!off) {
      for (let i = 0; i < bookings.length; i++) skip("messages_off_unreadable");
      return result;
    }
    const open: { b: SheetBooking; phoneKey: string }[] = [];
    for (const b of bookings) {
      if (b.cancelled) skip("cancelled");
      else if (!liveOnCal(cal, b)) skip("not_live_on_cal");
      else if (stop.has(b.phone10)) skip("opted_out");
      else if (off.has(b.phone10)) skip("messages_off");
      else if (b.slotAt - ctx.now < MIN_LEAD_MS) skip("too_close");
      else open.push({ b, phoneKey: await phoneKeyOf(b.phone10) });
    }
    if (!open.length) return result;

    const maps = db ? await readBookingMaps(db, open.map((o) => o.phoneKey)) : new Map<string, BookingMaps>();
    const unseen = open.filter((o) => !mapsFor(maps, o.phoneKey, o.b.slotAt).quiz);
    if (db && !ctx.dryRun && unseen.length) {
      await noteBookingsSeen(db, unseen.map((o) => ({ phoneKey: o.phoneKey, slotAt: o.b.slotAt })), ctx.now);
    }

    const covered = open.filter((o) => deps.covers(mode, { name: o.b.name, email: o.b.email, phone: o.b.phone10 }));
    for (let i = covered.length; i < open.length; i++) skip("mode");
    if (!covered.length) return result;
    // Outside sending hours nothing can go, so no report is read either.
    if (!isWithinSendingHoursIST(ctx.now)) {
      for (let i = 0; i < covered.length; i++) skip("outside_hours");
      return result;
    }

    // Quiz or report version: ONE read for every woman whose report map is
    // not taken yet. No database (a dry run off Cloudflare): no reports.
    const ask = covered.filter((o) => !reportTaken(mapsFor(maps, o.phoneKey, o.b.slotAt))).map((o) => o.phoneKey);
    const withReport = db && ask.length ? await deps.verifiedReports(db, ask) : new Set<string>();

    const due: Due[] = [];
    for (const o of covered) {
      const m = mapsFor(maps, o.phoneKey, o.b.slotAt);
      const verified = !reportTaken(m) && withReport.has(o.phoneKey);
      const d = decideMap({ now: ctx.now, slotAt: o.b.slotAt, seenAt: m.quiz?.createdAt ?? ctx.now, maps: m, verified });
      if ("skip" in d) skip(d.skip);
      else due.push({ ...o, version: d.send, updated: d.send === "report" && d.updated });
    }
    if (!due.length) return result;

    // Her window, from ONE read of the inbox for the whole run. Unreadable: shut.
    const inbox = await deps.messages().catch((err) => {
      console.error("[blocker-map] Messages read failed (windows treated as shut):", errText(err));
      return [] as InboxMessage[];
    });

    for (let i = 0; i < due.length; i++) {
      const { b, phoneKey, version, updated } = due[i];
      const channel: MapChannel | null = replyWindow(inbox, b.phone10, ctx.now).open
        ? "text"
        : flags.precall_map_template_approved
          ? "template"
          : null;
      if (!channel) {
        skip("window_closed");
        continue;
      }
      const what = version === "quiz" ? "quiz map" : updated ? "updated map" : "report map";
      if (ctx.dryRun) {
        result.items.push({ who: maskPhone(b.phone10), action: `send ${what}`, detail: `via ${channel}` });
        continue;
      }
      if (!db) break;
      if (ctx.hasRoom && !(await ctx.hasRoom({ phone: b.phone10, name: b.name, email: b.email, startMs: b.slotAt }))) {
        skip("message_limit");
        continue;
      }
      if (!ctx.takeSend()) {
        for (let j = i; j < due.length; j++) skip("budget");
        break;
      }

      const token = deps.newToken();
      const hash = await tokenHash(token);
      if (!(await claimMap(db, { phoneKey, slotAt: b.slotAt, version, tokenHash: hash, now: ctx.now }))) {
        skip("already_sent");
        continue;
      }

      const first = firstNameFor(b.name) || "there";
      const { day, time } = callWhen(b.slotAt);
      const url = mapUrl(token);
      const text =
        version === "quiz" ? MESSAGES.quiz(first, day, time, url)
        : updated ? MESSAGES.updated(first, url)
        : MESSAGES.report(first, day, time, url);

      let r: WhatsAppResult;
      try {
        r = channel === "text" ? await deps.sendText(b.phone10, text) : await deps.sendTemplate(b.phone10, first, token);
      } catch (err) {
        r = { sent: false, error: errText(err) };
      }

      if (r.sent) {
        await markMapSent(db, hash, channel, ctx.now);
        result.sent++;
        result.items.push({ who: maskPhone(b.phone10), action: `sent ${what}`, detail: `via ${channel}` });
        console.log(`[blocker-map] sent ${version} via=${channel} to=${maskPhone(b.phone10)}`);
        if (channel === "text") {
          await deps
            .logOut({ phone: `91${b.phone10}`, text, messageId: r.messageId ?? "", now: ctx.now })
            .catch((err) => console.error("[blocker-map] sent but not logged to the inbox:", errText(err)));
        }
        continue;
      }
      result.failed++;
      if (didNotGo(r)) await releaseMap(db, hash);
      console.warn(
        `[blocker-map] ${version} not sent via=${channel} to=${maskPhone(b.phone10)} ` +
          `${didNotGo(r) ? "(claim freed)" : "(outcome unknown, claim kept)"}: ${r.skipped ?? r.error ?? "no detail"}`,
      );
    }
  } catch (err) {
    result.error = errText(err);
  }
  return result;
}

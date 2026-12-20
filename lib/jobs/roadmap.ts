/**
 * lib/jobs/roadmap.ts — after a held call that has not been paid, one message
 * with the private link to her roadmap (/r/<token>): the 12-week plan and the
 * payment link for the price he said (lib/roadmap, lib/roadmap-copy).
 *
 * WHICH CALLS: rows of the Calls tab marked attended (the desk's "she joined"
 * tap and the Fathom webhook both write it before CallHeld goes to Meta), from
 * 30 minutes after the call's end (start + Duration Min, else 60 minutes) up
 * to 7 days after it. Older calls are left alone.
 *
 * Outside 9 am to 9 pm IST the job returns before it reads anything
 * (outside_hours). The STOP list is read once for every covered number, and
 * the recording consent once for every call that still needs a price.
 *
 * FOR EACH, IN THIS ORDER, and the first that applies decides:
 *   no Indian 10-digit number              skipped (no_phone)
 *   mode `roadmap` does not cover her      skipped, nothing written (mode)
 *   test data (his own number is allowed)  skipped (test_identity)
 *   she replied STOP                       skipped (opted_out)
 *   on his do-not-message list             skipped (messages_off)
 *   a programme payment on her Leads row   skipped (paid)
 *   a part of the fee paid (the token)     skipped (part_paid)
 *   too early                              skipped (not_yet)
 *   already sent                           skipped (already_sent)
 *   a claim from an earlier send is held   skipped (in_flight)
 *   he sends it himself                    skipped (by_hand), nothing written
 *   no price yet: lib/roadmap decideRoadmap reads her recording consent, the
 *     facts from the transcript and any price typed on the desk. Hold → the
 *     row waits for his price tap (Needs you: Confirm price). Send → the price
 *     is set. A price read from the call more than 48 hours after it ended is
 *     held too (late), so he decides.
 *   no payment link for that price         waits (no_link)
 *   her window open                        the free-form message with the link
 *   window shut, roadmap_ready_v1 approved the template, with her token on its button
 *   window shut, template not approved     waits (window_closed); the desk
 *                                          shows her link to send by hand
 * Before each send: ctx.takeSend(), then the D1 claim, so a retry or a second
 * run never sends twice. Meta said no (or her window had shut), or nothing
 * was attempted: the claim is dropped and the next poll tries again. Any
 * other failure (a timeout, a network error) keeps the claim: it may have
 * reached her, so it never goes again by itself and the desk lists it to
 * check by hand (lib/roadmap listRoadmapHolds, check_send). Once it went, a
 * failed sent mark keeps the claim the same way.
 *
 * A dry run reads but writes nothing and sends nothing; its items say what
 * would happen to each call.
 */
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";
import type { D1Database } from "../ledger.ts";
import type { Modes } from "../send-modes.ts";
import type { Flags } from "../automation-flags.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import { modeCovers } from "../send-modes.ts";
import { TOKEN_AMOUNT, payLinkFor, type PaymentLinks } from "../payment-links.ts";
import { PROGRAMME_MIN_AMOUNT, isTestIdentity, looksLikeTestData } from "../metrics.ts";
import { parseAmountCell } from "../payment-row.ts";
import { replyWindow } from "../summary.ts";
import { firstName } from "../draft-message.ts";
import { isWithinSendingHoursIST } from "../reminder-plan.ts";
import { sendDidNotGo } from "../show-up.ts";
import { ROADMAP_TEMPLATE, roadmapMessage, roadmapTemplateParams } from "../roadmap-copy.ts";
import {
  BY_HAND,
  callRecordingConsents,
  claimRoadmapSend,
  decideRoadmap,
  ensureRoadmap,
  holdRoadmap,
  markRoadmapSent,
  noteRoadmapWaiting,
  phoneKeyOf,
  readRoadmaps,
  readyRoadmap,
  releaseRoadmapClaim,
  roadmapFacts,
  roadmapUrl,
  type ConsentState,
  type RoadmapRow,
} from "../roadmap.ts";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Her call's length when the Calls tab has none (lib/next-action CALL_MINUTES). */
export const DEFAULT_CALL_MINUTES = 60;
/** How long after the call's end a payment still means "no roadmap needed". */
export const WAIT_AFTER_END_MS = 30 * MINUTE;
/** A price read from the call is used by itself only this long after the end. */
export const AUTO_MAX_AGE_MS = 48 * HOUR;
/** After this the call is left alone. */
export const LOOKBACK_MS = 7 * DAY;

/** The Calls tab fields this job reads (lib/crm-calls CallRow). */
export type CallLike = {
  bookingUid: string;
  occurredAt: string;
  name: string;
  email: string;
  phone: string;
  attended: string;
  durationMin: string;
  pricePitched: string;
  extractedBy: string;
};

export type RoadmapJobDeps = {
  calls: () => Promise<CallLike[]>;
  modes: (db: D1Database) => Promise<Modes>;
  flags: (db: D1Database) => Promise<Flags>;
  links: (db: D1Database) => Promise<PaymentLinks>;
  /** The Messages tab, for her 24-hour window. */
  messages: () => Promise<{ phone: string; direction: "in" | "out"; ts: string }[]>;
  sendText: (to: string, text: string) => Promise<WhatsAppResult>;
  /** roadmap_ready_v1: body values from roadmapTemplateParams, her token as the button's {{1}}. Logs itself to the inbox. */
  sendTemplate: (to: string, params: string[], token: string) => Promise<WhatsAppResult>;
  /** One outbound row in the Messages tab, for a free-form send. */
  logOut: (entry: { phone: string; text: string; messageId: string }) => Promise<void>;
};

function liveDeps(): RoadmapJobDeps {
  return {
    calls: async () => (await import("../crm-calls.ts")).readCalls(),
    modes: async (db) => (await import("../send-modes.ts")).readModes(db),
    flags: async (db) => (await import("../automation-flags.ts")).readFlags(db),
    links: async (db) => (await import("../payment-links.ts")).readPaymentLinks(db),
    messages: async () => (await import("../wa-messages.ts")).readMessages(),
    sendText: async (to, text) => (await import("../whatsapp.ts")).sendWhatsAppText(to, text),
    sendTemplate: async (to, params, token) => {
      const wa = await import("../whatsapp.ts");
      // Meta matches a template on name AND language, and "English" may be stored as en, en_US or en_GB.
      return wa.sendTryingLanguages((language) => wa.sendWhatsAppTemplate(to, ROADMAP_TEMPLATE, params, language, token));
    },
    logOut: async (e) =>
      (await import("../wa-messages.ts")).appendMessage({
        ts: new Date().toISOString(),
        phone: e.phone,
        direction: "out",
        text: e.text,
        messageId: e.messageId,
        name: "",
        read: true,
      }),
  };
}

// ── Pure helpers ─────────────────────────────────────────────────────────────

/**
 * Her last ten digits when the number is plainly Indian (10 digits, 91 + 10,
 * or 0 + 10), else "". A foreign number's last ten digits with 91 in front
 * would be a stranger.
 */
export function indianPhone10(raw: string | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith("91")) return d.slice(2);
  if (d.length === 11 && d.startsWith("0")) return d.slice(1);
  return "";
}

const YES = /^(y|yes|true|1)$/i;

export type HeldCall = CallLike & { startMs: number; endMs: number };

/** Attended calls with a booking uid and a readable time, one per booking uid. */
export function heldCalls(calls: readonly CallLike[]): HeldCall[] {
  const seen = new Set<string>();
  const out: HeldCall[] = [];
  for (const c of calls) {
    const uid = String(c.bookingUid ?? "").trim();
    if (!uid || seen.has(uid) || !YES.test(String(c.attended ?? "").trim())) continue;
    const startMs = Date.parse(String(c.occurredAt ?? "").trim());
    if (!Number.isFinite(startMs)) continue;
    const minutes = Number(String(c.durationMin ?? "").trim());
    const length = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_CALL_MINUTES;
    seen.add(uid);
    out.push({ ...c, bookingUid: uid, startMs, endMs: startMs + length * MINUTE });
  }
  return out;
}

/** A price he typed on the desk (the Calls tab's Price Pitched with no reader named), else null. */
export function typedPriceOf(c: Pick<CallLike, "pricePitched" | "extractedBy">): number | null {
  if (String(c.extractedBy ?? "").trim()) return null;
  const n = parseAmountCell(String(c.pricePitched ?? ""));
  return n != null && n > 0 ? n : null;
}

/** `partPaid`: a payment of TOKEN_AMOUNT or more, a part of the fee when she is not `paid`. */
export type LeadFacts = { leadIds: string[]; name: string; email: string; paid: boolean; partPaid: boolean };

/**
 * Her Leads rows by her last ten digits: every lead id (for the consent
 * lookup), a name and email, and whether any row shows a programme payment.
 * Columns are found by header name, the rightmost when a name repeats.
 */
export function leadsByPhone(sheet: { header: string[]; rows: string[][] }): Map<string, LeadFacts> {
  const hdr = sheet.header.map((h) => String(h ?? "").trim().toLowerCase());
  const col = (name: string) => hdr.lastIndexOf(name.toLowerCase());
  const C = {
    phone: col("Phone"),
    leadId: col("Lead ID"),
    name: col("Name"),
    email: col("Email"),
    paidAmount: col("Paid Amount"),
    closed: col("Closed ₹"),
    programmeValue: col("Programme Value"),
  };
  const cell = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");
  const amount = (r: string[], i: number) => parseAmountCell(cell(r, i)) ?? 0;
  const out = new Map<string, LeadFacts>();
  if (C.phone < 0) return out;
  for (const r of sheet.rows) {
    const phone10 = indianPhone10(cell(r, C.phone));
    if (!phone10) continue;
    const f = out.get(phone10) ?? { leadIds: [], name: "", email: "", paid: false, partPaid: false };
    const id = cell(r, C.leadId);
    if (id && !f.leadIds.includes(id)) f.leadIds.push(id);
    f.name = cell(r, C.name) || f.name;
    f.email = cell(r, C.email) || f.email;
    f.paid =
      f.paid || amount(r, C.closed) > 0 || amount(r, C.programmeValue) > 0 || amount(r, C.paidAmount) >= PROGRAMME_MIN_AMOUNT;
    f.partPaid = f.partPaid || amount(r, C.paidAmount) >= TOKEN_AMOUNT;
    out.set(phone10, f);
  }
  return out;
}

/** His own number is how he tries it; any other test identity never gets a message. */
function blockedAsTest(who: { name: string; email: string; phone: string }): boolean {
  if (!isTestIdentity(who)) return false;
  const ownerNumber = isTestIdentity({ phone: who.phone }) && !looksLikeTestData({ phone: who.phone });
  return !ownerNumber;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isWindowClosedError = (error: string | undefined) => /131047|reply window has closed/i.test(error ?? "");
/** Meta said no, her window had shut, or nothing was attempted: it did not reach her. */
const didNotGo = (r: WhatsAppResult) => sendDidNotGo(r) || isWindowClosedError(r.error);

/** Does the stored hold already say this? Then nothing is written. */
function sameHold(row: RoadmapRow | undefined, d: { reason: string; suggested: number | null }) {
  return !!row && row.status === "held" && row.hold_reason === d.reason && (row.suggested ?? null) === d.suggested;
}

// ── The job ──────────────────────────────────────────────────────────────────

export async function runRoadmapJobs(ctx: JobCtx, deps: Partial<RoadmapJobDeps> = {}): Promise<JobResult> {
  const out = emptyResult("roadmap");
  const skip = (reason: string) => {
    out.skipped[reason] = (out.skipped[reason] ?? 0) + 1;
  };
  try {
    const now = ctx.now;
    if (!isWithinSendingHoursIST(now)) {
      skip("outside_hours");
      return out;
    }
    const d: RoadmapJobDeps = { ...liveDeps(), ...deps };
    const db = await ctx.db();
    if (!db) {
      skip("no_database");
      return out;
    }
    const modes = await d.modes(db);
    if (modes.roadmap === "off") return out;

    const due = heldCalls(await d.calls()).filter((c) => now <= c.endMs + LOOKBACK_MS);
    if (!due.length) return out;

    const leads = leadsByPhone(ctx.sheet);
    const covered: { call: HeldCall; phone10: string; lead: LeadFacts | undefined; who: { name: string; email: string; phone: string } }[] = [];
    for (const call of due) {
      const phone10 = indianPhone10(call.phone);
      if (!phone10) {
        skip("no_phone");
        continue;
      }
      const lead = leads.get(phone10);
      const who = { name: call.name || lead?.name || "", email: call.email || lead?.email || "", phone: phone10 };
      if (!modeCovers(modes.roadmap, who)) {
        skip("mode");
        continue;
      }
      if (blockedAsTest(who)) {
        skip("test_identity");
        continue;
      }
      covered.push({ call, phone10, lead, who });
    }
    if (!covered.length) return out;

    const stop = await ctx.optedOut(covered.map((c) => c.phone10));
    if (!stop) {
      for (let i = 0; i < covered.length; i++) skip("stop_list_unreadable");
      return out;
    }
    const off = ctx.messagesOff;
    if (!off) {
      for (let i = 0; i < covered.length; i++) skip("messages_off_unreadable");
      return out;
    }
    const rows = await readRoadmaps(db, covered.map((c) => c.call.bookingUid));
    const todo: ((typeof covered)[number] & { row: RoadmapRow | undefined; phoneKey: string; consent: ConsentState })[] = [];
    for (const c of covered) {
      const row = rows.get(c.call.bookingUid);
      if (stop.has(c.phone10)) skip("opted_out");
      else if (off.has(c.phone10)) skip("messages_off");
      else if (c.lead?.paid) skip("paid");
      else if (c.lead?.partPaid) skip("part_paid");
      else if (now < c.call.endMs + WAIT_AFTER_END_MS) skip("not_yet");
      else if (row?.status === "sent") skip("already_sent");
      else if (row?.claimed_at != null) skip("in_flight");
      else if (row?.status === "ready" && row.hold_reason === BY_HAND) skip("by_hand");
      else todo.push({ ...c, row, phoneKey: await phoneKeyOf(c.phone10), consent: "unknown" });
    }
    // Her recording consent, read once for every call that still needs a price.
    const unpriced = todo.filter((t) => t.row?.status !== "ready" || t.row.price == null);
    const consents = await callRecordingConsents(
      db,
      unpriced.map((t) => ({ phoneKey: t.phoneKey, leadIds: t.lead?.leadIds ?? [] })),
    );
    unpriced.forEach((t, i) => (t.consent = consents[i]));

    let links: PaymentLinks | null = null;
    let flags: Flags | null = null;
    let messages: { phone: string; direction: "in" | "out"; ts: string }[] | null | undefined;
    const windowOpen = async (phone10: string): Promise<boolean> => {
      if (messages === undefined) {
        try {
          messages = await d.messages();
        } catch (err) {
          console.error("[roadmap] Messages read failed (windows treated as shut):", errText(err));
          messages = null;
        }
      }
      return messages ? replyWindow(messages, phone10, now).open : false;
    };

    for (const { call, phone10, who, phoneKey, consent, row: rowRead } of todo) {
      let row = rowRead;
      const tag = maskPhone(phone10);
      links ??= await d.links(db);

      // ── The price: set already (his tap, or an earlier run), or decided now.
      let price = row?.status === "ready" ? row.price : null;
      if (price == null) {
        const decision = decideRoadmap({
          consent,
          facts: row ? roadmapFacts(row) : null,
          links,
          typedPrice: typedPriceOf(call),
        });
        const late = decision.send && now > call.endMs + AUTO_MAX_AGE_MS;
        if (!decision.send || late) {
          const hold = decision.send
            ? { reason: "late" as const, suggested: decision.price, extras: decision.extras }
            : { reason: decision.reason, suggested: decision.suggested, extras: decision.extras };
          out.items.push({ who: tag, action: "hold: confirm price", detail: hold.reason });
          skip(`held_${hold.reason}`);
          if (!ctx.dryRun && !sameHold(row, hold)) {
            row ??= (await ensureRoadmap(db, { bookingUid: call.bookingUid, phoneKey, callAt: call.startMs, now })) ?? undefined;
            await holdRoadmap(db, call.bookingUid, hold);
          }
          continue;
        }
        price = decision.price;
        if (!ctx.dryRun) {
          row ??= (await ensureRoadmap(db, { bookingUid: call.bookingUid, phoneKey, callAt: call.startMs, now })) ?? undefined;
          if (!row || !(await readyRoadmap(db, call.bookingUid, { price, extras: decision.extras, by: "auto", now }))) {
            skip("in_flight");
            continue;
          }
        }
      }

      // ── The send, when everything allows it now.
      if (!payLinkFor(price, links)) {
        if (!ctx.dryRun) await noteRoadmapWaiting(db, call.bookingUid, "no_link");
        out.items.push({ who: tag, action: "wait: no payment link", detail: `₹${price}` });
        skip("no_link");
        continue;
      }
      const open = await windowOpen(phone10);
      flags ??= await d.flags(db);
      const approved = flags.roadmap_template_approved === true;
      if (!open && !approved) {
        if (!ctx.dryRun) await noteRoadmapWaiting(db, call.bookingUid, "window_closed");
        out.items.push({ who: tag, action: "wait: window shut, template not approved", detail: `₹${price}` });
        skip("window_closed");
        continue;
      }
      if (ctx.dryRun) {
        out.items.push({ who: tag, action: `would send roadmap (${open ? "free-form" : ROADMAP_TEMPLATE})`, detail: `₹${price}` });
        continue;
      }
      if (!ctx.takeSend()) {
        skip("budget");
        continue;
      }
      if (!(await claimRoadmapSend(db, call.bookingUid, now))) {
        skip("in_flight");
        continue;
      }
      const token = row?.token ?? "";
      const url = roadmapUrl(token);
      const first = firstName(who.name);
      const e164 = `91${phone10}`;

      let via: "session" | "template" | null = null;
      let problem = "";
      let shut = false;
      let unknown = false;
      try {
        if (open) {
          const text = roadmapMessage(first === "there" ? "" : first, url);
          const s = await d.sendText(e164, text);
          if (s.sent) {
            via = "session";
            try {
              await d.logOut({ phone: e164, text, messageId: s.messageId ?? "" });
            } catch (err) {
              console.error("[roadmap] sent but failed to log:", errText(err));
            }
          } else {
            shut = isWindowClosedError(s.error);
            unknown = !didNotGo(s);
            problem = s.error || s.skipped || "no reason given";
          }
        }
        if (!via && !unknown && (!open || (shut && approved))) {
          const t = await d.sendTemplate(e164, roadmapTemplateParams(first, call.startMs), token);
          if (t.sent) via = "template";
          else {
            unknown = !didNotGo(t);
            problem = t.error || t.skipped || "no reason given";
          }
        }
      } catch (err) {
        unknown = true;
        problem = errText(err);
      }

      const release = (reason: string) =>
        releaseRoadmapClaim(db, call.bookingUid, reason).catch((err) =>
          console.error("[roadmap] claim release failed (claim kept):", errText(err)),
        );
      if (via) {
        out.sent++;
        out.items.push({ who: tag, action: `sent roadmap (${via === "session" ? "free-form" : ROADMAP_TEMPLATE})`, detail: `₹${price}` });
        // It went: if the mark fails, the claim stays, so no later poll sends it again.
        await markRoadmapSent(db, call.bookingUid, { via, now }).catch((err) =>
          console.error("[roadmap] sent, but the sent mark failed (claim kept):", errText(err)),
        );
      } else if (unknown) {
        // It may have reached her: the claim stays and the desk lists it to check by hand.
        out.failed++;
        out.items.push({ who: tag, action: "send unsure: claim kept, check by hand", detail: problem.slice(0, 120) });
      } else if (shut && !approved) {
        // Her window had closed after all: she waits on the desk with her link.
        await release("window_closed");
        out.items.push({ who: tag, action: "wait: window shut, template not approved", detail: `₹${price}` });
        skip("window_closed");
      } else {
        await release("send_failed");
        out.failed++;
        out.items.push({ who: tag, action: "send failed", detail: problem.slice(0, 120) });
      }
    }
  } catch (err) {
    out.error = errText(err);
  }
  return out;
}

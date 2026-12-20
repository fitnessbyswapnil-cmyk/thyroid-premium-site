/**
 * lib/jobs/followups.ts — the day 1, 3 and 7 follow-ups after her roadmap,
 * sent by the five-minute poll instead of his tap. The rules and the words
 * are lib/followups; this file reads what they need and sends.
 *
 * ONE RUN
 *  1. Outside 9 am to 9 pm IST: nothing is read or sent.
 *  2. The Leads sheet (read once by the poll): every woman whose call began
 *     in the last 14 days. Paid in full or in part, STOP, a cancelled booking or another call
 *     ahead stop her here, before anything else is read.
 *  3. The switch followups_auto (lib/send-modes): "owner" reaches only his
 *     own test identities.
 *  4. The anchor. Once the lead connects lib/roadmap (roadmapSentAt,
 *     roadmapTier): when her roadmap went, and the tier it carried. Until
 *     then: her latest held, priced call on the Calls tab and the price said
 *     on it, which is what the desk counts its follow-ups from today.
 *  5. For the women with a follow-up due today, read once for all of them:
 *     their journey marks, the Messages tab, the template switch, the
 *     payment links and the #131049 hold. A Messages tab that cannot be read
 *     sends nothing this run: her "not interested" and his typed message
 *     cannot be checked.
 *  6. Each send: the run's budget (ctx.takeSend), the claim in D1, then
 *     WhatsApp. After it went: the send record, the desk's mark
 *     followup_<n>, and a session text is logged in her thread (a template
 *     logs itself). A send WhatsApp refused (lib/show-up sendDidNotGo, or her
 *     window shut) releases the claim for a later poll. Any other failure (a
 *     timeout, a network error, a throw) is an unknown outcome: the claim is
 *     kept and it is never tried again, so it can never go twice.
 *
 * A dry run reads the same things and lists who would get which follow-up
 * and how. It takes no budget, claims nothing, sends nothing, writes nothing.
 */
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";
import type { D1Database } from "../ledger.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import { hashKey } from "../journey-store.ts";
import { readMarks as readJourneyMarks, recordMark as recordJourneyMark, type MarkKind, type Marks } from "../journey-marks.ts";
import { modeCovers, readModes as readSendModes, type Modes } from "../send-modes.ts";
import { readFlags as readAutomationFlags, type Flags } from "../automation-flags.ts";
import { payLinkFor, readPaymentLinks as readLinks, type PaymentLinks } from "../payment-links.ts";
import { readCapHold as readHold } from "../wa-cap.ts";
import { isWithinSendingHoursIST } from "../reminder-plan.ts";
import { isWindowClosedError } from "../thank-you.ts";
import { sendDidNotGo } from "../show-up.ts";
import { latestSentByPhone, readSentRoadmaps, type SentRoadmap } from "../roadmap.ts";
import {
  callAnchorFor,
  claimFollowup,
  decideFollowup,
  dueFollowup,
  markFollowupSent,
  peopleFromSheet,
  releaseFollowup,
  standingStop,
  threadOf,
  type CallLike,
  type FollowupPerson,
  type FollowupSend,
  type MessageLike,
} from "../followups.ts";

export type FollowupJobDeps = {
  /** lib/roadmap's reader: when her roadmap went (ms), or null. Null in place of the reader: her held call is the anchor. */
  roadmapSentAt: ((phoneKey: string) => Promise<number | null>) | null;
  /** The tier (₹) her roadmap carried, or null. */
  roadmapTier: ((phoneKey: string) => Promise<number | null>) | null;
  readCalls: () => Promise<CallLike[]>;
  /** The Messages tab; null when it cannot be read. */
  readMessages: () => Promise<MessageLike[] | null>;
  readMarks: (phones: string[], db: D1Database | null) => Promise<Map<string, Marks>>;
  readModes: (db: D1Database | null) => Promise<Modes>;
  readFlags: (db: D1Database | null) => Promise<Flags>;
  readPaymentLinks: (db: D1Database | null) => Promise<PaymentLinks>;
  readCapHold: (phones: string[], db: D1Database | null, now: number) => Promise<Set<string>>;
  sendText: (to: string, text: string) => Promise<WhatsAppResult>;
  sendTemplate: (to: string, name: string, params: string[]) => Promise<WhatsAppResult>;
  /** One outbound row in the Messages tab, as /api/admin/messages writes it. */
  logOut: (e: { phone: string; text: string; messageId: string; at: number }) => Promise<void>;
  recordMark: (phone10: string, kind: MarkKind, db: D1Database | null) => Promise<void>;
  /** His test addresses for the "owner" mode. Undefined: lib/owner-filter's own list. */
  ownerEmails?: string[];
};

/** The roadmaps sent in the last ROADMAP_LOOKBACK_DAYS, read once per run (lib/roadmap). */
const ROADMAP_LOOKBACK_DAYS = 10;

function roadmapReaders(ctx: JobCtx): Pick<FollowupJobDeps, "roadmapSentAt" | "roadmapTier"> {
  let sent: Promise<Map<string, SentRoadmap>> | null = null;
  const latest = async (phoneKey: string) => {
    sent ??= ctx.db().then((db) => readSentRoadmaps(db, ctx.now - ROADMAP_LOOKBACK_DAYS * 86_400_000)).then(latestSentByPhone);
    return (await sent).get(phoneKey) ?? null;
  };
  return {
    roadmapSentAt: async (phoneKey) => (await latest(phoneKey))?.sentAt ?? null,
    roadmapTier: async (phoneKey) => (await latest(phoneKey))?.price ?? null,
  };
}

const LIVE: Omit<FollowupJobDeps, "roadmapSentAt" | "roadmapTier"> = {
  readCalls: async () => (await import("@/lib/crm-calls")).readCalls(),
  readMessages: async () => (await import("@/lib/wa-messages")).readMessagesOrNull(),
  readMarks: (phones, db) => readJourneyMarks(phones, { db: async () => db }),
  readModes: (db) => readSendModes(db),
  readFlags: (db) => readAutomationFlags(db),
  readPaymentLinks: (db) => readLinks(db),
  readCapHold: (phones, db, now) => readHold(phones, { db: async () => db, now: () => now }),
  sendText: async (to, text) => (await import("@/lib/whatsapp")).sendWhatsAppText(to, text),
  sendTemplate: async (to, name, params) => {
    const wa = await import("@/lib/whatsapp");
    // Meta matches a template on name AND language, and "English" may be stored as en, en_US or en_GB.
    return wa.sendTryingLanguages((language) => wa.sendWhatsAppTemplate(to, name, params, language));
  },
  logOut: async (e) =>
    (await import("@/lib/wa-messages")).appendMessage({
      ts: new Date(e.at).toISOString(),
      phone: e.phone,
      direction: "out",
      text: e.text,
      messageId: e.messageId,
      name: "",
      read: true,
    }),
  recordMark: (phone10, kind, db) => recordJourneyMark(phone10, kind, undefined, { db: async () => db }),
};

type Anchor = { at: number; amount: number | null };
/** refused: WhatsApp said no or nothing was attempted, so the claim may be freed. Otherwise the outcome is unknown. */
type Delivered = { sent: true; via: "session" | "template"; messageId: string } | { sent: false; refused: boolean; detail: string };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function runFollowupsJobs(ctx: JobCtx, deps: Partial<FollowupJobDeps> = {}): Promise<JobResult> {
  const d: FollowupJobDeps = { ...LIVE, ...roadmapReaders(ctx), ...deps };
  const res = emptyResult("followups");
  const skip = (reason: string) => {
    res.skipped[reason] = (res.skipped[reason] ?? 0) + 1;
  };
  try {
    if (!isWithinSendingHoursIST(ctx.now)) {
      skip("outside_hours");
      return res;
    }
    const people = peopleFromSheet(ctx.sheet, ctx.now);
    if (!people.length) return res;
    const db = await ctx.db();
    const modes = await d.readModes(db);

    const stopList = await ctx.optedOut(people.map((p) => p.phone10));
    if (!stopList) {
      skip("stop_list_unreadable");
      return res;
    }
    const off = ctx.messagesOff;
    if (!off) {
      skip("messages_off_unreadable");
      return res;
    }
    const open: FollowupPerson[] = [];
    for (const p of people) {
      if (off.has(p.phone10)) {
        skip("messages_off");
        continue;
      }
      const stop = standingStop({ ...p, optedOut: stopList.has(p.phone10) });
      if (stop) skip(stop);
      else if (!modeCovers(modes.followups_auto, { name: p.name, email: p.email, phone: p.phone10 }, d.ownerEmails)) skip(`mode_${modes.followups_auto}`);
      else open.push(p);
    }
    if (!open.length) return res;

    const keys = new Map(await Promise.all(open.map(async (p) => [p.phone10, await hashKey(`p:${p.phone10}`)] as const)));
    const anchors = await anchorsFor(open, keys, ctx.now, d);
    const due = open.filter((p) => {
      const a = anchors.get(p.phone10);
      const reason = !a ? "no_anchor" : !dueFollowup(a.at, ctx.now) ? "not_due" : "";
      if (reason) skip(reason);
      return !reason;
    });
    if (!due.length) return res;

    // The roadmap's tier, only for the women with a follow-up due today.
    if (d.roadmapSentAt) {
      await Promise.all(
        due.map(async (p) => {
          const a = anchors.get(p.phone10) as Anchor;
          a.amount = d.roadmapTier ? await d.roadmapTier(keys.get(p.phone10) as string) : null;
        }),
      );
    }

    const phones = due.map((p) => p.phone10);
    const [marks, messages, flags, links, held] = await Promise.all([
      d.readMarks(phones, db),
      d.readMessages(),
      d.readFlags(db),
      d.readPaymentLinks(db),
      d.readCapHold(phones, db, ctx.now),
    ]);
    if (!messages) {
      skip("messages_unreadable");
      return res;
    }

    let budgetLeft = true;
    for (const p of due) {
      const a = anchors.get(p.phone10) as Anchor;
      const decision = decideFollowup(
        {
          ...p,
          optedOut: stopList.has(p.phone10),
          anchorAt: a.at,
          link: a.amount ? payLinkFor(a.amount, links) : null,
          marks: marks.get(p.phone10) ?? {},
          thread: threadOf(messages, p.phone10, ctx.now),
          templateApproved: flags.followup_templates_approved,
          capped: held.has(p.phone10),
        },
        ctx.now,
      );
      if (!decision.send) {
        skip(decision.reason);
        continue;
      }
      const plan = decision.plan;
      const who = maskPhone(p.phone10);
      const what = `followup_day${plan.day}`;
      if (ctx.dryRun) {
        res.items.push({ who, action: `would send ${what}`, detail: plan.via });
        continue;
      }
      if (!db) {
        skip("no_ledger");
        continue;
      }
      if (!budgetLeft || !ctx.takeSend()) {
        budgetLeft = false;
        skip("budget");
        continue;
      }
      const key = keys.get(p.phone10) as string;
      if (!(await claimFollowup(db, { key, day: plan.day, anchorAt: a.at, now: ctx.now }))) {
        skip("claimed");
        continue;
      }

      let out: Delivered;
      try {
        out = await deliver(`91${p.phone10}`, plan, ctx, d);
      } catch (err) {
        // The outcome is unknown, so the claim is kept: it can never go twice.
        res.failed++;
        res.items.push({ who, action: `unknown ${what}`, detail: errText(err) });
        continue;
      }
      if (!out.sent) {
        res.failed++;
        if (!out.refused) {
          // A timeout or a network error: it may have reached her, so the claim is kept.
          res.items.push({ who, action: `unknown ${what}`, detail: out.detail });
          continue;
        }
        await releaseFollowup(db, key, plan.day).catch((err) => console.error("[followups] release failed:", errText(err)));
        res.items.push({ who, action: `failed ${what}`, detail: out.detail });
        continue;
      }

      res.sent++;
      res.items.push({ who, action: `sent ${what}`, detail: out.via });
      console.log(`[followups] sent day=${plan.day} via=${out.via} to=${who}`);
      // The claim already stops a second send; these records are for the desk and the inbox.
      await markFollowupSent(db, key, plan.day, { now: ctx.now, via: out.via }).catch((err) => console.error("[followups] sent, record failed:", errText(err)));
      await d.recordMark(p.phone10, `followup_${plan.n}`, db).catch((err) => console.error("[followups] sent, mark failed:", errText(err)));
      if (out.via === "session") {
        await d.logOut({ phone: `91${p.phone10}`, text: plan.text, messageId: out.messageId, at: ctx.now }).catch((err) => console.error("[followups] sent, log failed:", errText(err)));
      }
    }
  } catch (err) {
    res.error = errText(err);
  }
  return res;
}

/** Her roadmap's send time when the reader is connected; else her latest held, priced call. */
async function anchorsFor(people: FollowupPerson[], keys: Map<string, string>, now: number, d: FollowupJobDeps): Promise<Map<string, Anchor>> {
  const out = new Map<string, Anchor>();
  const roadmapSentAt = d.roadmapSentAt;
  if (roadmapSentAt) {
    const sent = await Promise.all(people.map((p) => roadmapSentAt(keys.get(p.phone10) as string)));
    people.forEach((p, i) => {
      const at = sent[i];
      if (at !== null && Number.isFinite(at)) out.set(p.phone10, { at, amount: null });
    });
    return out;
  }
  const calls = await d.readCalls();
  for (const p of people) {
    const c = callAnchorFor(calls, p.phone10, now);
    if (c) out.set(p.phone10, c);
  }
  return out;
}

/**
 * The session text, or the template. A session text Meta refuses with 131047
 * (her window shut after all) falls through to the template when it may go,
 * which is a second send and asks the budget again. The last attempt's answer
 * decides whether the claim may be freed.
 */
async function deliver(to: string, plan: FollowupSend, ctx: JobCtx, d: FollowupJobDeps): Promise<Delivered> {
  const failed = (r: WhatsAppResult): Delivered => ({
    sent: false,
    refused: sendDidNotGo(r) || isWindowClosedError(r.error),
    detail: r.error || r.skipped || "no reason given",
  });
  if (plan.via === "session") {
    const s = await d.sendText(to, plan.text);
    if (s.sent) return { sent: true, via: "session", messageId: s.messageId ?? "" };
    if (!isWindowClosedError(s.error) || !plan.template || !ctx.takeSend()) return failed(s);
  }
  if (!plan.template) return { sent: false, refused: true, detail: "no template" };
  const t = await d.sendTemplate(to, plan.template.name, plan.template.params);
  if (t.sent) return { sent: true, via: "template", messageId: t.messageId ?? "" };
  return failed(t);
}

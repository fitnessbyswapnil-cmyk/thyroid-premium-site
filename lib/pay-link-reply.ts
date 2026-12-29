/**
 * lib/pay-link-reply.ts: SERVER ONLY. A woman writes to the business WhatsApp
 * and asks for her payment link (lib/pay-link isPayLinkAsk): she gets one
 * free-form reply with it. Her own message opened the 24-hour window, so no
 * template is needed. Run by the WhatsApp webhook in after().
 *
 * WHOSE LINK, in this order:
 *   1. the lead id after "Ref:" in her message, when it has the shape of one
 *      and a row of the Leads tab holds it. She may write from another phone;
 *   2. the lead id on the newest row with the number she writes from;
 *   3. neither: the address of the quiz.
 * When the Leads tab cannot be read, her Ref is used as she wrote it: the page
 * asks the server about it anyway. The reply holds the link and fixed words,
 * never a name or anything else about that lead.
 *
 * WHEN: a delivery whose signature was verified, a message under
 * MAX_MESSAGE_AGE_HOURS old, a number that has not replied STOP and is not on
 * his do-not-message list (a list that cannot be read does not hold the
 * answer back), and once per message: D1 booking_claims, uid = her message id,
 * kind PAY_LINK_REPLY_KIND. With no database she is still answered.
 *
 * ONE MESSAGE, ONE REPLY. Only typed text is an ask, so a tap or a photo keeps
 * its own reply. The two paths that also answer typed text, the confirm reply
 * and the pre-call story, are not given an ask: the webhook leaves it out with
 * isPayLinkAskMessage.
 *
 * LOGS: the last four digits and the result.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import { MATCH_COLUMNS, SHEET_NAME, colLetter, type SheetsClient } from "./lead-sheet.ts";
import type { D1Database } from "./ledger.ts";
import { isPayLinkAsk, payLink, payLinkAskRef } from "./pay-link.ts";
import { MAX_MESSAGE_AGE_HOURS, MAX_PER_REQUEST, claimKind, releaseKind } from "./precall-story.ts";
import { phoneKey, type SendOutcome } from "./reminder-plan.ts";
import { sendDidNotGo } from "./show-up.ts";
import { optOutBlocks } from "./wa-optout.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";

/** booking_claims kind: this ask was answered (uid = her message id). */
export const PAY_LINK_REPLY_KIND = "pay_link_reply";

export const QUIZ_URL = "https://www.swapnilumbarkarfitness.in/decode/quiz";

// ── The words ────────────────────────────────────────────────────────────────

/** Her link. True before she has paid and after. */
export function payLinkReplyText(link: string): string {
  return (
    `Here is your link for the 60-minute call 👇\n${link}\n\n` +
    `It opens in any browser. You pick your time after you pay ${CALL_FEE_TEXT}. If you have already paid, it opens the calendar.`
  );
}

/** No lead id for her: the quiz comes first. */
export function noLeadText(): string {
  return (
    "I could not find your quiz under this number.\n\n" +
    `You can take the quiz first, here 👇\n${QUIZ_URL}\n\n` +
    "At the end you see your score and the next step."
  );
}

// ── Inbound ──────────────────────────────────────────────────────────────────

/** A typed message that asks for the payment link. A tap or a photo is never one. */
export function isPayLinkAskMessage(m: WaInbound | null | undefined): boolean {
  return !!m && !m.button && !m.interactive && m.type === "text" && isPayLinkAsk(m.text?.body);
}

export type PayLinkAsk = {
  /** Digits as Meta sent them (91XXXXXXXXXX), used to reply. */
  phone: string;
  /** The lead id in her message, or "". */
  ref: string;
  /** Her message id, the once-only key. */
  messageId: string;
  /** Meta's timestamp in SECONDS, or null when absent. */
  timestampS: number | null;
};

/** Every ask in one delivery, once per message id, in order. Never throws. */
export function payLinkAsksOf(body: WaWebhook | null | undefined): PayLinkAsk[] {
  const out: PayLinkAsk[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(body?.entry) ? body!.entry : []) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      for (const m of Array.isArray(c?.value?.messages) ? c.value!.messages : []) {
        if (!isPayLinkAskMessage(m)) continue;
        const phone = String(m.from ?? "").replace(/\D/g, "");
        const messageId = String(m.id ?? "").trim();
        if (!phoneKey(phone) || seen.has(messageId)) continue;
        if (messageId) seen.add(messageId);
        const ts = Number(m.timestamp);
        out.push({ phone, ref: payLinkAskRef(m.text?.body), messageId, timestampS: Number.isFinite(ts) && ts > 0 ? ts : null });
      }
    }
  }
  return out;
}

// ── The reply ────────────────────────────────────────────────────────────────

export type PayLinkReplyDeps = {
  isOptedOut: (phone: string) => Promise<boolean | null>;
  /** His do-not-message list (lib/messages-off): true gets nothing. */
  isMessagesOff: (phone: string) => Promise<boolean | null>;
  db: () => Promise<D1Database | null>;
  /** Is this lead id on a row of the Leads tab? May throw. */
  leadExists: (leadId: string) => Promise<boolean>;
  /** The lead id on her newest row, by number; "" when none. May throw. */
  leadIdFor: (phone: string) => Promise<string>;
  sendText: (to: string, text: string) => Promise<SendOutcome>;
  /** Shows what we sent in her thread (the Messages tab). */
  appendMessage: (m: { ts: string; phone: string; direction: "out"; text: string; messageId: string; name: string; read: boolean }) => Promise<unknown>;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type PayLinkReplyResult =
  | "sent_link"
  /** No lead id for her: she got the quiz address. */
  | "sent_quiz"
  | "send_failed"
  | "untrusted"
  | "window_closed"
  | "opted_out"
  | "messages_off"
  | "already_replied"
  | "over_cap";

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The lead id whose link she gets, or "". Never throws. */
async function leadIdOf(ask: PayLinkAsk, deps: PayLinkReplyDeps): Promise<string> {
  // An unreadable tab says nothing against the id she wrote.
  if (isLeadIdShape(ask.ref) && (await deps.leadExists(ask.ref).catch(() => true))) return ask.ref;
  return deps.leadIdFor(ask.phone).catch(() => "");
}

/** Each ask: check, claim once for her message, send, show it in her thread. Never throws. */
export async function runPayLinkReplies(
  asks: PayLinkAsk[],
  ctx: { trusted: boolean },
  deps: PayLinkReplyDeps,
): Promise<{ phone4: string; result: PayLinkReplyResult }[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const now = (deps.now ?? Date.now)();
  const out: { phone4: string; result: PayLinkReplyResult }[] = [];

  for (const [i, ask] of asks.entries()) {
    const phone4 = ask.phone.slice(-4);
    const note = (result: PayLinkReplyResult) => {
      out.push({ phone4, result });
      log(`[pay-link-reply] ***${phone4} ${result}`);
    };
    try {
      if (!ctx.trusted) {
        note("untrusted");
        continue;
      }
      if (i >= MAX_PER_REQUEST) {
        note("over_cap");
        continue;
      }
      if (ask.timestampS !== null && now - ask.timestampS * 1000 > MAX_MESSAGE_AGE_HOURS * 3600_000) {
        note("window_closed");
        continue;
      }
      if (optOutBlocks("booking") && (await deps.isOptedOut(ask.phone).catch(() => null)) === true) {
        note("opted_out");
        continue;
      }
      if ((await deps.isMessagesOff(ask.phone).catch(() => null)) === true) {
        note("messages_off");
        continue;
      }
      const db = await deps.db().catch(() => null);
      const claim = await claimKind(db, ask.messageId, PAY_LINK_REPLY_KIND, now);
      if (claim === "duplicate") {
        note("already_replied");
        continue;
      }

      const leadId = await leadIdOf(ask, deps);
      const text = leadId ? payLinkReplyText(payLink(leadId)) : noLeadText();
      const r = await deps.sendText(ask.phone, text).catch((e): SendOutcome => ({ sent: false, error: errText(e) }));
      if (!r.sent) {
        error(`[pay-link-reply] ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        // Refused: a redelivery of her message may try again. Unknown: it may have reached her.
        if (claim === "claimed" && sendDidNotGo(r)) await releaseKind(db, ask.messageId, PAY_LINK_REPLY_KIND);
        note("send_failed");
        continue;
      }
      note(leadId ? "sent_link" : "sent_quiz");
      try {
        await deps.appendMessage({
          ts: new Date(now).toISOString(),
          phone: ask.phone,
          direction: "out",
          text: `[pay link reply] ${text}`,
          messageId: r.messageId ?? "",
          name: "",
          read: true,
        });
      } catch (err) {
        error(`[pay-link-reply] ***${phone4} sent, but the Messages tab mirror failed: ${errText(err)}`);
      }
    } catch (err) {
      error(`[pay-link-reply] ***${phone4} threw (swallowed): ${errText(err)}`);
    }
  }
  return out;
}

// ── The Leads tab ────────────────────────────────────────────────────────────

/** Is this lead id on a data row of the Leads tab? Reads that one column. May throw. */
export async function leadIdOnSheet(
  open: () => Promise<{ sheets: SheetsClient; sheetId: string }>,
  leadId: string,
): Promise<boolean> {
  if (!isLeadIdShape(leadId)) return false;
  const { sheets, sheetId } = await open();
  const letter = colLetter(MATCH_COLUMNS.leadId);
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: [`${SHEET_NAME}!${letter}:${letter}`],
    majorDimension: "COLUMNS",
  });
  const ids = (res.data.valueRanges?.[0]?.values?.[0] as unknown[] | undefined) ?? [];
  return ids.slice(1).some((v) => String(v ?? "").trim() === leadId);
}

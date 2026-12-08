/**
 * lib/wa-webhook.ts — what /api/whatsapp-webhook does with a delivery from
 * Meta, with the I/O injected so every rule runs under node --test.
 *
 * The route (app/api/whatsapp-webhook/route.ts) reads the raw body, checks
 * Meta's signature (lib/wa-signature), parses it and hands it here with the
 * live stores. This file decides, per item:
 *
 *  - STATUSES: every one (sent / delivered / read / failed) goes to D1
 *    wa_status in one batch (lib/wa-status). A failed one is ALSO mirrored
 *    into the Messages tab as "[delivery failed] (#code) ...", so a dropped
 *    message is visible in her thread.
 *  - INBOUND: each message stands alone. One failed Sheets append used to
 *    abort the whole loop: every later message in the batch was lost, with
 *    its ReportReceived and Drive save, and the route still answered 200 so
 *    Meta never resent it. Now a failure is logged by message id (never her
 *    words) and the next message carries on, and the failed one still gets
 *    its after() work.
 *  - STOP: a message that is only a stop phrase (lib/wa-optout) puts her
 *    number on the opt-out list, only when the request is trusted: an
 *    unverified POST in report mode could otherwise silence any number's
 *    booking confirmation and call reminders. The STOP that FIRST puts her
 *    on the list gets one reply, STOP_REPLY_TEXT, in after() and mirrored
 *    into her thread; a repeat STOP, a failed store and an untrusted request
 *    get none. It is not a general auto-reply (that
 *    auto-reply is OFF). The message is still stored, so the thread shows
 *    what she said.
 *  - REPORTS: a photo or document fires ReportReceived to Meta (only when the
 *    request is trusted: signature valid, or no secret set yet) and saves the
 *    file to her Drive folder. Both in after(): a bare promise dies when the
 *    invocation freezes. Once the save says saved, deps.afterReportSaved
 *    (lib/confirm-reply runReportAck) may thank her, in the same after().
 *
 * LOGS: her name and her words never reach Workers Logs. A line names the last
 * four digits and the message type, nothing more.
 */
import { createHash } from "node:crypto";
import { buildUserData, type ActionSource, type EventData, type UserData } from "./server-tracking.ts";
import { isStopInbound, STOP_REPLY_TEXT, type OptOutRecord } from "./wa-optout.ts";
import { isAgreeInbound, queueTermsAgree, type RecordTermsAgree } from "./terms-agree-store.ts";
import { sendWhatsAppText } from "./whatsapp.ts";
import { istDayKey } from "./ist-day.ts";
import type { StatusInput } from "./wa-status.ts";

export type WaMedia = { id?: string; mime_type?: string; filename?: string; caption?: string };

export type WaInbound = {
  from?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  /** On a button tap: the id (wamid) of OUR message she tapped it on. */
  context?: { id?: string; from?: string };
  text?: { body?: string };
  button?: { payload?: string; text?: string };
  interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  // Media arrives as an id, never as bytes. Clients send their thyroid
  // reports this way, so the id is what makes them openable later.
  image?: WaMedia;
  document?: WaMedia;
  audio?: WaMedia;
  video?: WaMedia;
  sticker?: WaMedia;
};

export type WaStatusItem = {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

export type WaWebhook = {
  entry?: {
    changes?: {
      value?: {
        contacts?: { profile?: { name?: string }; wa_id?: string }[];
        messages?: WaInbound[];
        statuses?: WaStatusItem[];
      };
    }[];
  }[];
};

/** The media attachment on a message, if it carries one. */
export function mediaOf(m: WaInbound): { media: WaMedia; kind: string } | null {
  for (const kind of ["image", "document", "audio", "video", "sticker"] as const) {
    const media = m[kind];
    if (media?.id) return { media, kind };
  }
  return null;
}

/** Render non-text messages as something a human can act on, never as blank. */
export function describe(m: WaInbound): string {
  if (m.text?.body) return m.text.body;
  if (m.button?.text) return `[tapped: ${m.button.text}]`;
  if (m.interactive?.button_reply?.title) return `[tapped: ${m.interactive.button_reply.title}]`;
  if (m.interactive?.list_reply?.title) return `[chose: ${m.interactive.list_reply.title}]`;
  // A caption is her own words about the file she sent — always better than a
  // generic label. The attachment travels alongside on the media columns.
  const found = mediaOf(m);
  if (found) {
    const label = found.media.filename || `${found.kind} attachment`;
    return found.media.caption ? `${found.media.caption}` : `[${label}]`;
  }
  return `[${m.type || "unsupported"} message]`;
}

/** "[delivery failed] (#131049) title details", the line the Messages tab keeps. */
export function failureLine(s: WaStatusItem): string {
  const e = s.errors?.[0];
  const reason = [e?.code ? `(#${e.code})` : "", e?.title, e?.error_data?.details || e?.message]
    .filter(Boolean)
    .join(" ")
    .trim();
  return `[delivery failed] ${reason || "no reason given"}`;
}

// ── STOP reply ───────────────────────────────────────────────────────────────

/**
 * The one reply to a STOP that just put her on the list: STOP_REPLY_TEXT,
 * free-form (her own message opened the 24-hour window), sent in after() so
 * it outlives the response, then mirrored into her thread like every other
 * automated send. No retry: at most one reply per number, ever. Never throws.
 */
function queueStopReply(
  phone: string,
  deps: WebhookDeps,
  log: (line: string) => void,
  error: (line: string) => void,
): void {
  const send = deps.sendText ?? sendWhatsAppText;
  const phone4 = phone.slice(-4);
  deps.after(async () => {
    try {
      const r = await send(phone, STOP_REPLY_TEXT);
      if (!r.sent) {
        error(`[wa-webhook] STOP reply to ***${phone4} not sent: ${r.skipped ?? r.error ?? "unknown"}`);
        return;
      }
      log(`[wa-webhook] STOP reply sent to ***${phone4} id=${r.messageId ?? "(none)"}`);
      try {
        await deps.appendMessage({
          ts: new Date().toISOString(),
          phone,
          direction: "out",
          text: `[stop reply] ${STOP_REPLY_TEXT}`,
          messageId: r.messageId ?? "",
          name: "",
          read: true,
        });
      } catch (err) {
        error(`[wa-webhook] STOP reply to ***${phone4} sent, but the Messages tab mirror failed: ${errText(err)}`);
      }
    } catch (err) {
      error(`[wa-webhook] STOP reply threw (swallowed): ${errText(err)}`);
    }
  });
}

// ── ReportReceived ───────────────────────────────────────────────────────────

/**
 * Where ReportReceived says it happened. business_messaging needs
 * messaging_channel. If Meta's Test Events refuses it (for WhatsApp it can
 * expect a click-to-WhatsApp id these website leads do not have), the
 * fallback is "chat", which is already in the ActionSource union: change this
 * one constant.
 */
export const REPORT_RECEIVED_ACTION_SOURCE: ActionSource = "business_messaging";

/**
 * Hex digit 0-9 as a letter g-p (a-f stay). Same 16 symbols, same 64 bits,
 * no digits.
 */
const HEX_DIGIT_AS_LETTER = "ghijklmnop";

/**
 * report_<16 letters>_<IST yyyymmdd>: the first 16 hex of sha256("91" + last
 * 10 digits), with each digit 0-9 written as a letter g-p.
 *
 * The old id was report_<her last 10 digits>_<UTC day>: her phone number in
 * an unhashed field Meta stores, and a day that rolled over at 05:30 IST.
 * Because it held a number, lib/ledger kept it out of D1, so it had no
 * exactly-once guard and no retry. This id carries no number, so it is
 * ledgered: one event per woman per Indian day, and a failed send is resent.
 *
 * Why letters: plain hex has digits, and about 0.6% of 16-hex prefixes hold
 * a run lib/ledger's PHONE_IN_TEXT reads as a mobile number (10 digits from
 * 6-9), which would send those women's events unledgered. With no digit in
 * the hash, every id is ledgerable; the 8-digit day is too short to match.
 */
export function reportReceivedEventId(phone: string, nowMs: number): string {
  const last10 = String(phone ?? "").replace(/\D/g, "").slice(-10);
  const h = createHash("sha256")
    .update(`91${last10}`)
    .digest("hex")
    .slice(0, 16)
    .replace(/[0-9]/g, (d) => HEX_DIGIT_AS_LETTER[Number(d)]);
  return `report_${h}_${istDayKey(nowMs)}`;
}

export type ReportReceivedSend = {
  eventId: string;
  userData: UserData;
  customData: EventData;
  actionSource: ActionSource;
  messagingChannel?: "whatsapp";
};

/** Everything sendCAPIEvent needs for one ReportReceived. The webhook and /api/admin/capi-test share it. */
export function reportReceivedSend(phone: string, kind: string, nowMs: number): ReportReceivedSend {
  return {
    eventId: reportReceivedEventId(phone, nowMs),
    userData: buildUserData({ phone, country: "in" }),
    customData: { content_type: kind },
    actionSource: REPORT_RECEIVED_ACTION_SOURCE,
    ...(REPORT_RECEIVED_ACTION_SOURCE === "business_messaging" ? { messagingChannel: "whatsapp" as const } : {}),
  };
}

// ── Processing ───────────────────────────────────────────────────────────────

export type AppendInput = {
  ts: string;
  phone: string;
  direction: "in" | "out";
  text: string;
  messageId: string;
  name: string;
  mediaId?: string;
  mediaType?: string;
  mediaMime?: string;
  mediaName?: string;
  read?: boolean;
};

export type SaveReportInput = {
  mediaId: string;
  phone: string;
  name: string;
  messageId: string;
  mime: string;
  filename: string;
  kind: string;
  ts: string;
};

/** Her saved report, as afterReportSaved receives it. */
export type ReportSavedInput = {
  /** Digits as Meta sent them (91XXXXXXXXXX). */
  phone: string;
  /** Her WhatsApp profile name ("" when none). */
  name: string;
  messageId: string;
  kind: "image" | "document";
  /** Meta's timestamp in seconds, or null. */
  timestampS: number | null;
};

export type WebhookDeps = {
  appendMessage: (m: AppendInput) => Promise<void>;
  recordStatuses: (items: StatusInput[]) => Promise<number>;
  /** lib/wa-optout recordOptOut. Only "added" earns the STOP reply; a plain
   *  true (on the list, newness unknown) never does. */
  recordOptOut: (phone: string) => Promise<OptOutRecord | boolean>;
  /** Her "I AGREE" to the Terms (LEG-04). Defaults to lib/terms-agree-store recordTermsAgree. */
  recordTermsAgree?: RecordTermsAgree;
  /** Free-form text inside her window. Defaults to lib/whatsapp sendWhatsAppText. */
  sendText?: (to: string, text: string) => Promise<{ sent: boolean; messageId?: string; skipped?: string; error?: string }>;
  sendReportReceived: (phone: string, kind: string) => Promise<unknown>;
  saveReport: (r: SaveReportInput) => Promise<{ saved: boolean; created?: boolean; reason?: string }>;
  /**
   * After saveReport said saved: true for her photo or document, inside the
   * same after(): the "got it" reply (lib/confirm-reply runReportAck,
   * WA_TEMPLATES_V3). Omit and nothing happens.
   */
  afterReportSaved?: (r: ReportSavedInput) => Promise<unknown>;
  /** next/server after() in the route. */
  after: (work: () => Promise<void>) => void;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

export type WebhookResult = {
  statuses: number;
  inbound: number;
  stored: number;
  /** Message ids whose Sheets append failed. Never her words. */
  appendFailed: string[];
  optOuts: number;
  reportEvents: number;
};

const digitsOf = (s: string | undefined) => String(s ?? "").replace(/\D/g, "");
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isoOf = (t: string | undefined) => (t && Number(t) > 0 ? new Date(Number(t) * 1000).toISOString() : new Date().toISOString());

export async function processWebhook(
  body: WaWebhook,
  deps: WebhookDeps,
  ctx: { trusted: boolean },
): Promise<WebhookResult> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const result: WebhookResult = { statuses: 0, inbound: 0, stored: 0, appendFailed: [], optOuts: 0, reportEvents: 0 };
  const values = (Array.isArray(body?.entry) ? body.entry : [])
    .flatMap((e) => (Array.isArray(e?.changes) ? e.changes : []))
    .map((c) => c?.value)
    .filter((v): v is NonNullable<typeof v> => !!v && typeof v === "object");

  // ── Delivery outcomes ──
  // The send API returning a message id only means Meta ACCEPTED it. Every
  // outcome goes to D1 in one batch; failures also go into her thread.
  const statuses = values.flatMap((v) => (Array.isArray(v.statuses) ? v.statuses : []));
  if (statuses.length) {
    try {
      result.statuses = await deps.recordStatuses(
        statuses.map((s) => ({
          messageId: s.id ?? "",
          status: s.status ?? "",
          timestamp: s.timestamp,
          errorCode: s.errors?.[0]?.code,
          phone: s.recipient_id ?? "",
        })),
      );
    } catch (err) {
      error(`[wa-webhook] status store threw (swallowed): ${errText(err)}`);
    }
  }
  for (const s of statuses) {
    const phone = digitsOf(s.recipient_id);
    const state = s.status ?? "unknown";
    if (state !== "failed") {
      log(`[wa-webhook] status ${state} → ***${phone.slice(-4)} id=${s.id ?? "(none)"}`);
      continue;
    }
    const line = failureLine(s);
    error(`[wa-webhook] DELIVERY FAILED → ***${phone.slice(-4)} id=${s.id ?? "(none)"}: ${line.replace("[delivery failed] ", "")}`);
    if (!phone) continue;
    try {
      await deps.appendMessage({ ts: isoOf(s.timestamp), phone, direction: "out", text: line, messageId: s.id ?? "", name: "" });
    } catch (err) {
      error(`[wa-webhook] could not record failure id=${s.id ?? "(none)"}: ${errText(err)}`);
    }
  }

  // ── Inbound messages ──
  for (const value of values) {
    const messages = Array.isArray(value.messages) ? value.messages : [];
    for (const m of messages) {
      const phone = digitsOf(m?.from);
      if (!phone) continue;
      result.inbound++;
      const id = m.id ?? "";
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const contact = contacts.find((c) => digitsOf(c?.wa_id) === phone) ?? contacts[0];
      const name = contact?.profile?.name ?? "";

      // PR #170 (ThyroWell coaching taps) adds its skip here, BEFORE the STOP
      // check. isStopInbound already ignores coaching payloads on its own.

      // Trusted only, like ReportReceived: a forged STOP must never put a
      // number on the list. While no secret is set, every request is trusted.
      // Only the STOP that put her on the list just now ("added", once per
      // number) is answered; a repeat, a Meta resend or a failed store is not.
      if (isStopInbound(m)) {
        if (!ctx.trusted) {
          log(`[wa-webhook] opt-out not recorded for ***${phone.slice(-4)} id=${id || "(none)"}: signature not verified`);
        } else {
          try {
            const kept = await deps.recordOptOut(phone);
            result.optOuts++;
            log(`[wa-webhook] opt-out from ***${phone.slice(-4)} id=${id || "(none)"} recorded=${kept}`);
            if (kept === "added") queueStopReply(phone, deps, log, error);
          } catch (err) {
            error(`[wa-webhook] opt-out store threw id=${id || "(none)"}: ${errText(err)}`);
          }
        }
      }

      // ── "I AGREE" to the Terms, before her payment link (LEG-04) ──
      // Trusted only, exactly like the STOP branch above: an unverified POST
      // must never put an acceptance on someone's number. One row in D1
      // (lib/terms-agree-store), written in after(), never as a bare promise.
      // No reply is sent and nothing goes to Meta. Her message is still
      // stored below, so the thread shows what she said.
      if (isAgreeInbound(m)) {
        if (!ctx.trusted) {
          log(`[wa-webhook] terms agree not recorded for ***${phone.slice(-4)} id=${id || "(none)"}: signature not verified`);
        } else {
          queueTermsAgree({ phone, messageId: id, timestampS: m.timestamp }, { after: deps.after, record: deps.recordTermsAgree, log, error });
        }
      }

      const ts = isoOf(m.timestamp);
      const found = mediaOf(m);
      try {
        await deps.appendMessage({
          ts, phone, direction: "in", text: describe(m), messageId: id, name,
          mediaId: found?.media.id ?? "",
          mediaType: found?.kind ?? "",
          mediaMime: found?.media.mime_type ?? "",
          mediaName: found?.media.filename ?? "",
        });
        result.stored++;
      } catch (err) {
        // Logged by id: a dropped inbound message is a lost customer, and the
        // id is what finds it again in WhatsApp Manager. Never her words.
        result.appendFailed.push(id);
        error(`[wa-webhook] could not store inbound id=${id || "(none)"} from ***${phone.slice(-4)}: ${errText(err)}`);
      }
      log(`[wa-webhook] inbound from ***${phone.slice(-4)} type=${found?.kind ?? m.type ?? "unknown"}`);

      if (!found || (found.kind !== "image" && found.kind !== "document")) continue;

      // ReportReceived → Meta. A woman who sends her report before the call is
      // materially more likely to close. Only from a request that is trusted:
      // a forged POST must never put a conversion on someone's number.
      if (ctx.trusted) {
        result.reportEvents++;
        deps.after(async () => {
          try {
            const r = await deps.sendReportReceived(phone, found.kind);
            log(`[wa-webhook] ReportReceived → Meta ***${phone.slice(-4)} result=${JSON.stringify(r).slice(0, 160)}`);
          } catch (e) {
            error(`[wa-webhook] ReportReceived failed (swallowed): ${errText(e)}`);
          }
        });
      } else {
        log(`[wa-webhook] ReportReceived not sent for ***${phone.slice(-4)}: request signature not verified`);
      }
      // Her report into her Drive folder while Meta still has it (the id stops
      // resolving after ~30 days). Funnel leads only. Its own after(), so a
      // slow Drive never holds up the Meta event.
      deps.after(async () => {
        try {
          const r = await deps.saveReport({
            mediaId: found.media.id ?? "", phone, name, messageId: id,
            mime: found.media.mime_type ?? "", filename: found.media.filename ?? "",
            kind: found.kind, ts,
          });
          log(`[wa-webhook] report → Drive ***${phone.slice(-4)}: ${r.saved ? (r.created ? "saved" : "already there") : r.reason}`);
          // Saved (or already there from an earlier delivery): her "got it"
          // reply. Its own once-a-day claim keeps a redelivery quiet.
          if (r.saved && deps.afterReportSaved) {
            const tsS = Number(m.timestamp);
            await deps
              .afterReportSaved({
                phone, name, messageId: id,
                kind: found.kind as "image" | "document",
                timestampS: Number.isFinite(tsS) && tsS > 0 ? tsS : null,
              })
              .catch((e: unknown) => error(`[wa-webhook] report reply threw (swallowed): ${errText(e)}`));
          }
        } catch (e) {
          error(`[wa-webhook] report save threw (swallowed): ${errText(e)}`);
        }
      });
    }
  }
  return result;
}

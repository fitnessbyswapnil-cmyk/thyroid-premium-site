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
 *    its Drive save, and the route still answered 200 so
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
 *  - REPORTS: a photo or document is saved to her Drive folder, in after():
 *    a bare promise dies when the invocation freezes. Once the save says
 *    saved, deps.afterReportSaved (lib/confirm-reply runReportAck) may thank
<<<<<<< HEAD
 *    her, in the same after(). Nothing about her report goes to Meta: the
 *    ReportReceived event was switched off (WA-06) and then removed (TRK-06),
 *    and this file holds no Meta sender. Never send one to make up for the
 *    past.
=======
 *    her, in the same after(). ReportReceived to Meta is switched OFF
 *    (REPORT_RECEIVED_TO_META, WA-06): nothing about her report goes to Meta.
 *    With the switch on it fires only when the request is trusted (signature
 *    valid, or no secret set yet), also in after().
 *  - TEMPLATE CATEGORY NOTICES (WA-10): a change under the field
 *    `template_category_update` (lib/wa-template-category) carries no message
 *    and no status. On a trusted delivery each one is handed to
 *    deps.onTemplateCategory in after() (lib/wa-template-moves: one settings
 *    row, one alert to the owner's own number). Untrusted: nothing. Nothing
 *    is stored in the Messages tab either way.
>>>>>>> 45460b1 (Meta's template category notice reaches the owner and Today (WA-10))
 *
 * LOGS: her name and her words never reach Workers Logs. A line names the last
 * four digits and the message type, nothing more.
 */
import { isStopInbound, STOP_REPLY_TEXT, type OptOutRecord } from "./wa-optout.ts";
import { sendWhatsAppText } from "./whatsapp.ts";
import type { StatusInput } from "./wa-status.ts";
import { categoryUpdatesOf, type TemplateCategoryUpdate } from "./wa-template-category.ts";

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
  /** Free-form text inside her window. Defaults to lib/whatsapp sendWhatsAppText. */
  sendText?: (to: string, text: string) => Promise<{ sent: boolean; messageId?: string; skipped?: string; error?: string }>;
  saveReport: (r: SaveReportInput) => Promise<{ saved: boolean; created?: boolean; reason?: string }>;
  /**
   * After saveReport said saved: true for her photo or document, inside the
   * same after(): the "got it" reply (lib/confirm-reply runReportAck,
   * WA_TEMPLATES_V3). Omit and nothing happens.
   */
  afterReportSaved?: (r: ReportSavedInput) => Promise<unknown>;
  /**
   * Meta changed a template's category (lib/wa-template-moves
   * recordTemplateMove). Called in after(), for a trusted delivery only.
   * Omit and a notice is ignored.
   */
  onTemplateCategory?: (u: TemplateCategoryUpdate) => Promise<unknown>;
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
<<<<<<< HEAD
=======
  reportEvents: number;
  /** Template category notices handed on (trusted deliveries only). */
  templateNotices: number;
>>>>>>> 45460b1 (Meta's template category notice reaches the owner and Today (WA-10))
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
<<<<<<< HEAD
  const result: WebhookResult = { statuses: 0, inbound: 0, stored: 0, appendFailed: [], optOuts: 0 };
=======
  const result: WebhookResult = { statuses: 0, inbound: 0, stored: 0, appendFailed: [], optOuts: 0, reportEvents: 0, templateNotices: 0 };
>>>>>>> 45460b1 (Meta's template category notice reaches the owner and Today (WA-10))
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

  // ── Template category notices (WA-10) ──
  // Trusted only, like STOP: a forged notice must never reach his phone or the
  // Today screen. Each one runs in after(), so it outlives the response.
  const onTemplateCategory = deps.onTemplateCategory;
  if (onTemplateCategory) {
    const notices = categoryUpdatesOf(body);
    if (notices.seen && !ctx.trusted) {
      log(`[wa-webhook] ${notices.seen} template category notice(s) ignored: signature not verified`);
    } else if (notices.seen) {
      for (const keys of notices.unreadableKeys) {
        error(`[wa-webhook] template category notice not readable, keys: ${keys.join(", ") || "(none)"}`);
      }
      for (const u of notices.updates) {
        result.templateNotices++;
        deps.after(async () => {
          try {
            await onTemplateCategory(u);
          } catch (err) {
            error(`[wa-webhook] template category notice threw (swallowed): ${errText(err)}`);
          }
        });
      }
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

      // Trusted only: a forged STOP must never put a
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

      // Her report into her Drive folder while Meta still has it (the id stops
      // resolving after ~30 days). Funnel leads only, in its own after().
      // Nothing about her report is sent to Meta: this file has no Meta sender.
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

/**
 * lib/desk-mcp/tools-inbox.ts — the desk connection's WhatsApp tools: reply,
 * send a template, mark read, tags, open and save an attachment, thank her,
 * "she has not joined", and a step of her journey recorded by his tap.
 *
 * Each tool builds the body its route reads (app/api/admin/<route>/route.ts).
 * The limits here are the routes' own, so a text too long or an eleventh
 * parameter is refused with a reason instead of being cut short on the way.
 * The routes keep their own rules: STOP, the 24-hour hold, once per booking.
 */
import { toWhatsAppNumber } from "../whatsapp.ts";
import type { Args, DeskTool, Refusal, Schema } from "./types.ts";

const phone: Schema = { type: "string", description: "Her number: 10 digits, or +91…", pattern: "^\\+?[0-9][0-9 ()-]{8,18}[0-9]$" };
const bookingUid: Schema = { type: "string", description: "The booking's uid in Cal.com", minLength: 1, maxLength: 100 };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const phoneOf = (a: Args) => str(a.phone);
const refuse = (error: string, hint: string): Refusal => ({ ok: false, error, hint });

/** The arguments named, without the ones that were not given. */
const pick = (a: Args, ...names: string[]): Args =>
  Object.fromEntries(names.filter((n) => a[n] !== undefined).map((n) => [n, a[n]]));

/** The Done and Skip buttons of a card; the only marks that can be undone (journey-mark DESK_KINDS). */
const CARD_KINDS = ["desk_done", "desk_skip"] as const;
/** The steps his own click stands for (journey-mark BY_HIS_CLICK). */
const STEP_KINDS = ["onboarded", "followup_1", "followup_2", "followup_3", "thank_you_sent", "summary_sent"] as const;

export const INBOX_TOOLS: readonly DeskTool[] = [
  {
    name: "send_message",
    title: "Send a WhatsApp reply",
    description:
      "Sends one WhatsApp text from the business number. It reaches her only within 24 hours of her last message; after that use send_template. A number on the do-not-message list is refused unless byHand is true: he typed these exact words, saw them, and pressed Send himself. STOP and the hourly limit still apply. Never repeat a send whose result is unknown. Only when he asks for this himself.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone,
        text: { type: "string", description: "The whole message", minLength: 1, maxLength: 4000 },
        byHand: { type: "boolean", description: "true only when he typed this text and pressed Send on it himself; never for an automatic or suggested send" },
      },
      required: ["phone", "text"],
    },
    writes: true,
    reaches: phoneOf,
    to: (a) =>
      str(a.text)
        ? { route: "messages", method: "POST", body: { phone: phoneOf(a), text: str(a.text) } }
        : refuse("empty_message", "Write the message first."),
  },
  {
    name: "send_template",
    title: "Send a WhatsApp template",
    description:
      "Sends one approved WhatsApp template from the business number, for when her 24-hour window is shut. params fill {{1}}, {{2}}… in order. Pass bookingUid with confirm_reminder_v1 and noshow_rebook_v1, so each goes once per booking. Only when he asks for this himself.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone,
        template: { type: "string", description: "The template's name in WhatsApp Manager", pattern: "^[a-z0-9_]{3,60}$" },
        params: { type: "array", items: { type: "string", maxLength: 200 }, maxItems: 10 },
        language: { type: "string", description: "Such as en or en_US", pattern: "^[a-z]{2}(_[A-Z]{2})?$" },
        bookingUid,
      },
      required: ["phone", "template"],
    },
    writes: true,
    reaches: phoneOf,
    to: (a) => ({ route: "send-template", method: "POST", body: pick(a, "phone", "template", "params", "language", "bookingUid") }),
  },
  {
    name: "mark_read",
    title: "Mark a chat read",
    description: "Marks her messages as read on the desk. Sends nothing.",
    input: { type: "object", additionalProperties: false, properties: { phone }, required: ["phone"] },
    writes: true,
    to: (a) => ({ route: "messages", method: "POST", body: { phone: phoneOf(a), markRead: true } }),
  },
  {
    name: "get_tags",
    title: "Read the tags",
    description: "Every contact's tags as { tags: { number: [tags] }, suggested }. The numbers are digits with the country code, 91 first.",
    input: { type: "object", additionalProperties: false, properties: {} },
    writes: false,
    to: () => ({ route: "tags", method: "GET" }),
    // The route answers 200 with no tags and an `error` when the sheet could not be read.
    shape: (data) => {
      if ((data as { error?: unknown }).error) throw new Error("tags not read");
      return data;
    },
  },
  {
    name: "set_tags",
    title: "Set her tags",
    description: "Replaces all of her tags with this list: send the full list, or [] to clear it. Sends nothing to her.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone,
        tags: { type: "array", items: { type: "string", pattern: "^[^,]+$", maxLength: 24 }, maxItems: 8 },
      },
      required: ["phone", "tags"],
    },
    writes: true,
    // The Tags tab holds one row per number with its country code, as the chats do.
    to: (a) => ({ route: "tags", method: "POST", body: { phone: toWhatsAppNumber(phoneOf(a)), tags: a.tags } }),
  },
  {
    name: "media_pass",
    title: "Open attachments",
    description: "A short-lived pass { exp, sig, ttl } that an attachment's address carries, so a photo or report opens.",
    input: { type: "object", additionalProperties: false, properties: {} },
    writes: false,
    to: () => ({ route: "media-pass", method: "POST" }),
  },
  {
    name: "save_report",
    title: "Save her report to Drive",
    description: "Copies one WhatsApp attachment into her own folder in his Drive. Says where it is; never what it says.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        mediaId: { type: "string", pattern: "^[0-9]{5,}$", maxLength: 64 },
        phone,
        name: { type: "string", maxLength: 120 },
        messageId: { type: "string", maxLength: 200 },
        mime: { type: "string", maxLength: 100 },
        filename: { type: "string", maxLength: 200 },
        kind: { type: "string", description: "image or document", maxLength: 20 },
        ts: { type: "string", description: "When it arrived, as an ISO time", maxLength: 40 },
      },
      required: ["mediaId", "phone", "name"],
    },
    writes: true,
    to: (a) => ({
      route: "save-report",
      method: "POST",
      body: pick(a, "mediaId", "phone", "name", "messageId", "mime", "filename", "kind", "ts"),
    }),
  },
  {
    name: "send_thank_you",
    title: "Thank her for the call",
    description: "Sends the thank-you WhatsApp for one call, once per call. `when` is the call's start. Only when he asks for this himself.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", maxLength: 120 },
        phone,
        email: { type: "string", maxLength: 200 },
        bookingUid,
        when: { type: "string", description: "The call's start, as an ISO time", minLength: 10, maxLength: 40 },
      },
      required: ["name", "phone", "bookingUid", "when"],
    },
    writes: true,
    reaches: phoneOf,
    // The route reads an unreadable time as no time, and then any earlier thank-you counts as this call's.
    to: (a) =>
      Number.isFinite(Date.parse(str(a.when)))
        ? { route: "thank-you", method: "POST", body: pick(a, "name", "phone", "email", "bookingUid", "when") }
        : refuse("bad_time", "The call's start time could not be read, so nothing was sent."),
  },
  {
    name: "send_waiting_nudge",
    title: "She has not joined",
    description:
      "While he waits on a call: one WhatsApp with the Meet link, to the number on the booking. Only in the first 30 minutes of the slot, once per booking. `phone` is that same number. Only when he asks for this himself.",
    input: { type: "object", additionalProperties: false, properties: { bookingUid, phone }, required: ["bookingUid", "phone"] },
    writes: true,
    reaches: phoneOf,
    to: (a) => ({ route: "waiting-nudge", method: "POST", body: { bookingUid: str(a.bookingUid), phone: phoneOf(a) } }),
  },
  {
    name: "journey_mark",
    title: "Record a step",
    description:
      "Records a step he did himself, so the desk moves on. desk_done and desk_skip need `item`, the card's key, and can be undone; the other steps cannot. Sends nothing.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone,
        kind: { type: "string", enum: [...CARD_KINDS, ...STEP_KINDS] },
        undo: { type: "boolean" },
        item: { type: "string", description: "The card's key: action@time", pattern: "^[a-z_]+@[0-9A-Za-z:.-]*$", maxLength: 120 },
        url: { type: "string", description: "A Google Drive or Docs link to keep with the step", maxLength: 500 },
      },
      required: ["phone", "kind"],
    },
    writes: true,
    to: (a) => {
      const card = (CARD_KINDS as readonly unknown[]).includes(a.kind);
      if (a.undo === true && !card) return refuse("cannot_undo", "Only Done and Skip can be undone.");
      if (card && a.undo !== true && !str(a.item)) return refuse("need_item", "Say which card was dealt with.");
      return { route: "journey-mark", method: "POST", body: pick(a, "phone", "kind", "undo", "item", "url") };
    },
  },
];

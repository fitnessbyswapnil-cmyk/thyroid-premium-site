/**
 * lib/desk-mcp/tools-system.ts — the desk connection's settings and reports:
 * the automation switches, the payment links, the Numbers tab, and the checks
 * on WhatsApp, Meta and Drive.
 *
 * The reports answer in counts. `shape` leaves out what the desk does not
 * draw: the retention report's list of women, and the WhatsApp check's setup
 * details.
 */
import { COMING_LATER, FLAG_KEYS } from "../automation-flags.ts";
import { PRICE_TIERS, TOKEN_AMOUNT } from "../payment-links.ts";
import { MODE_KEYS, SEND_MODES } from "../send-modes.ts";
import type { Args, DeskTool, Refusal } from "./types.ts";

/** Ads shown per window. The route lists the ones that brought clients first. */
export const CREATIVES_MAX = 25;

const NO_INPUT = { type: "object", additionalProperties: false, properties: {} } as const;

const refuse = (error: string, hint: string): Refusal => ({ ok: false, error, hint });
const obj = (v: unknown): Args => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Args) : {});

/** The fields of `v` named, without the ones it does not have. */
const pick = (v: unknown, ...names: string[]): Args => {
  const o = obj(v);
  return Object.fromEntries(names.filter((n) => o[n] !== undefined).map((n) => [n, o[n]]));
};

export const SYSTEM_TOOLS: readonly DeskTool[] = [
  {
    name: "automation_get",
    title: "Read the switches",
    description: "The automation switches (flags, on or off), the modes (off, owner = only his own test bookings, on), and jobsOn: whether the timed jobs run.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "automation", method: "GET" }),
  },
  {
    name: "automation_set",
    title: "Change a switch",
    description:
      "Changes one switch: { key, on }, or one mode: { mode, value }. A mode set to on lets that message go to real women by itself, call_nudge_templates_approved set to on lets the two booking reminders go to real women by themselves, and fee_received_template_approved set to on lets the call fee message go to a woman who paid and picked no time. books_offer set to on shows the 4 books with the call fee on the payment page, and sends nothing. Answers with every switch as saved. Only when he asks for this himself.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: {
        key: { type: "string", enum: FLAG_KEYS.filter((k) => !COMING_LATER.has(k)) },
        on: { type: "boolean" },
        mode: { type: "string", enum: MODE_KEYS },
        value: { type: "string", enum: SEND_MODES },
      },
    },
    writes: true,
    to: (a) => {
      const given = Object.keys(a).filter((k) => a[k] !== undefined).sort().join();
      if (given === "key,on") return { route: "automation", method: "POST", body: { key: a.key, on: a.on } };
      if (given === "mode,value") return { route: "automation", method: "POST", body: { mode: a.mode, value: a.value } };
      return refuse("one_change", "Change one switch at a time: a key with on, or a mode with its value.");
    },
  },
  {
    name: "payment_links_get",
    title: "Read the payment links",
    description: "His Cashfree link for each programme price, and the one for the ₹2,000 token: { links, tiers, token: { amount, url }, stored }. The token is not a price, so it is never in links or tiers.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "payment-links", method: "GET" }),
  },
  {
    name: "payment_links_set",
    title: "Save a payment link",
    description: "Saves his Cashfree link for one programme price, or for the ₹2,000 token (amount 2000). A form that is not there, or that charges another amount, is refused. An empty url removes that link. Charges nobody. Only when he asks for this himself.",
    input: {
      type: "object",
      additionalProperties: false,
      properties: { amount: { type: "integer", enum: [...PRICE_TIERS, TOKEN_AMOUNT] }, url: { type: "string", maxLength: 500 } },
      required: ["amount", "url"],
    },
    writes: true,
    to: (a) => ({ route: "payment-links", method: "POST", body: { amount: a.amount, url: a.url } }),
  },
  {
    name: "numbers",
    title: "Read the numbers",
    description:
      "The last 7 and 30 days: leads to paid, ad cost per booked call and per client, which ads brought clients, who pays, the lead score check, whether the system is healthy, and the counts of fit women and unmarked calls, also since the date he set. Counts only.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "numbers", method: "GET" }),
    shape: (data) => {
      const d = obj(data);
      const windows = Array.isArray(d.windows) ? d.windows : [];
      return {
        ...d,
        windows: windows.map((w) => {
          const { creatives } = obj(w);
          const all = Array.isArray(creatives) ? creatives : [];
          return { ...obj(w), creatives: all.slice(0, CREATIVES_MAX), moreCreatives: Math.max(0, all.length - CREATIVES_MAX) };
        }),
      };
    },
  },
  {
    name: "retention",
    title: "Read the retention report",
    description: "How many old message rows and report folders belong to women who are not clients. Counts only; clears nothing.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "retention", method: "GET" }),
    shape: (data) => ({
      ...pick(data, "checkedAt"),
      ...pick(obj(data).report, "line", "messageRows", "folders", "people", "perRun", "kept", "limits"),
    }),
  },
  {
    name: "send_health",
    title: "Check what reached Meta",
    description: "The last 24 hours: events sent to Meta, waiting and given up, and booked calls against the ones Meta was told about. Counts only.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "health", method: "GET" }),
    shape: (data) => pick(data, "generatedAt", "windowHours", "meta", "schedule", "lines"),
  },
  {
    name: "whatsapp_status",
    title: "Check WhatsApp",
    description:
      "Whether WhatsApp sends and receives, and for each template how many were delivered, read and failed in 7 and 30 days. Counts only. templates: each one's status and category at Meta now, or null when Meta could not be asked.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "whatsapp-status", method: "GET" }),
    shape: (data) => {
      const { actions, templates } = obj(data);
      return {
        ...pick(data, "sending", "receiving", "optedOut", "delivery", "inbox", "automations"),
        templates: Array.isArray(templates) ? templates.map((t) => pick(t, "name", "language", "status", "category")) : null,
        // The route adds the sheet's own error text to this one line.
        actions: (Array.isArray(actions) ? actions.map(String) : []).map((line) =>
          line.startsWith("Inbox unreadable") ? "The messages could not be read just now. Try again in a minute." : line,
        ),
      };
    },
  },
  {
    name: "drive_status",
    title: "Check Google Drive",
    description: "Whether Google Drive is connected, so notes, reports and PDFs can be saved.",
    input: NO_INPUT,
    writes: false,
    to: () => ({ route: "drive-setup", method: "GET" }),
  },
];

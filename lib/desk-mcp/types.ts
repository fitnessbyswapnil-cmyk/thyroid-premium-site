/**
 * lib/desk-mcp/types.ts — PURE. The shape of one tool of the desk connection
 * (/api/desk-mcp): what it is called, what it takes, and which existing desk
 * route answers it.
 *
 * A tool never does the work itself. `to` turns its arguments into a call of a
 * route under app/api/admin, which keeps its own checks; app/api/desk-mcp
 * makes that call in-process. Relative imports only, so `node --test` can load
 * every tool.
 */

/** The desk routes a tool may call, by their path under app/api/admin. */
export const ROUTES = [
  "messages", "send-template", "tags", "media-pass", "save-report", "thank-you", "waiting-nudge", "journey-mark",
  "call-outcome", "mark", "confirm-sale", "record-sale", "roadmap/confirm", "roadmap/sent", "today", "crm", "crm/timeline", "lead",
  "call-notes", "client-folder", "precall", "summary", "report-markers", "call-fee",
  "onboarding/prefill", "onboarding/cashfree", "onboarding/pdf", "onboarding/send", "thyrowell-invite",
  "automation", "payment-links", "numbers", "retention", "health", "whatsapp-status", "drive-setup",
] as const;
export type RouteName = (typeof ROUTES)[number];

export type Args = Record<string, unknown>;

/** The part of JSON Schema the connection checks (lib/desk-mcp/validate.ts). */
export type Schema = {
  type: "object" | "string" | "number" | "integer" | "boolean" | "array";
  description?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: Schema;
  enum?: readonly (string | number)[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
};

export type RouteCall = {
  route: RouteName;
  method: "GET" | "POST" | "DELETE";
  query?: Record<string, string | number | undefined>;
  body?: unknown;
};

/** Said instead of calling a route when the arguments do not make sense together. */
export type Refusal = { ok: false; error: string; hint: string };

export type DeskTool = {
  name: string;
  title: string;
  description: string;
  input: Schema & { type: "object"; additionalProperties: false };
  /** False for a tool that only reads. */
  writes: boolean;
  /**
   * The phone of the woman this tool reaches (a WhatsApp, an email, an
   * invite). Present on every tool that contacts someone: the connection
   * refuses a number on the no-message list before the route is called.
   */
  reaches?: (args: Args) => string;
  to: (args: Args) => RouteCall | Refusal;
  /** Cuts a route's answer down to what the desk needs. Given only a good answer. */
  shape?: (data: unknown, args: Args) => unknown;
  /**
   * The plain words for its route's errors, by code. They win over the
   * route's own hint. `no_answer` is said when it is not known whether the
   * tool did its work.
   */
  hints?: Readonly<Record<string, string>>;
};

/** What every tool answers, as one JSON text block. */
export type ToolAnswer = { ok: true; data: unknown } | { ok: false; status: number; error: string; hint: string; data?: unknown };

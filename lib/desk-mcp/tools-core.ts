/**
 * lib/desk-mcp/tools-core.ts — the tools the connection answers itself, with
 * no desk route behind them: is it there, and the no-message list
 * (lib/desk-mcp/guard.ts).
 */
import { readLastIn } from "../inbox-last-in.ts";
import type { D1Database } from "../ledger.ts";
import { listKey, readNoMessage, setNoMessage, syncNoMessage } from "./guard.ts";
import type { Args, DeskTool, ToolAnswer } from "./types.ts";

/** Raised by hand when a tool's name, arguments or answer change. */
export const DESK_VERSION = "1.3.0";

export type CoreTool = Pick<DeskTool, "name" | "title" | "description" | "input" | "writes"> & {
  /** May throw when the database fails: the caller turns that into an answer. */
  run: (args: Args, db: D1Database, now: number) => Promise<ToolAnswer>;
};

const PHONE = { type: "string", description: "10 digits, or with the country code.", minLength: 10, maxLength: 24 } as const;
const badPhone = (hint: string): ToolAnswer => ({ ok: false, status: 400, error: "bad_phone", hint });

export const CORE_TOOLS: readonly CoreTool[] = [
  {
    name: "desk_status",
    title: "Is the desk connected?",
    description:
      "Says the connection works, its version, whether the do-not-message list is saved, how many numbers are on it, that the website's automatic WhatsApp messages keep to it too (automatic), and when a WhatsApp message last came in (lastMessageAt, 0 when never).",
    input: { type: "object", properties: {}, additionalProperties: false },
    writes: false,
    run: async (_args, db) => {
      const { listSet, phones } = await readNoMessage(db);
      const lastMessageAt = await readLastIn(db);
      return { ok: true, data: { version: DESK_VERSION, listSet, blocked: phones.length, automatic: true, lastMessageAt } };
    },
  },
  {
    name: "no_message_list",
    title: "Do-not-message list",
    description: "The numbers the desk may never contact (last 10 digits).",
    input: { type: "object", properties: {}, additionalProperties: false },
    writes: false,
    run: async (_args, db) => ({ ok: true, data: await readNoMessage(db) }),
  },
  {
    name: "set_no_message",
    title: "Block or unblock one number",
    description: "on: true puts one number on the do-not-message list, on: false takes it off. Only when he asks for this himself.",
    input: {
      type: "object",
      properties: { phone: PHONE, on: { type: "boolean", description: "true = never contact this number." } },
      required: ["phone", "on"],
      additionalProperties: false,
    },
    writes: true,
    run: async (args, db, now) => {
      const key = listKey(args.phone);
      if (!key) return badPhone("This is not a full phone number, so the list did not change.");
      await setNoMessage(db, key, args.on === true, now);
      const { listSet, phones } = await readNoMessage(db);
      return { ok: true, data: { listSet, phones } };
    },
  },
  {
    name: "sync_no_message",
    title: "Save the do-not-message list",
    description: "Adds these numbers to the do-not-message list and marks the list as saved. Never removes a number.",
    input: {
      type: "object",
      properties: { phones: { type: "array", items: PHONE, maxItems: 500 } },
      required: ["phones"],
      additionalProperties: false,
    },
    writes: true,
    run: async (args, db, now) => {
      const keys = (args.phones as unknown[]).map(listKey);
      if (!keys.length) return badPhone("There are no numbers to save, so the list did not change.");
      // One unreadable number stops the whole save: the list must not look complete without it.
      if (keys.includes("")) return badPhone("One of these is not a full phone number, so nothing was saved. Correct it and save again.");
      await syncNoMessage(db, [...new Set(keys)], now);
      const { listSet, phones } = await readNoMessage(db);
      return { ok: true, data: { listSet, phones } };
    },
  },
];

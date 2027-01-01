/**
 * lib/books-access.ts: SERVER ONLY. Whether the offer with the 4 books shows,
 * who may open a book, and the book itself out of the deployed static files.
 *
 * WHERE THE FILES GO: public/<BOOKS_FOLDER>/, under the names in BOOK_FILES,
 * each under 3 MB and sealed (lib/book-seal). Only this worker holds the key,
 * in its secret BOOKS_KEY. The offer shows once all four are deployed, the key
 * is there and the switch books_offer is on (lib/automation-flags).
 *
 * No page, answer or log holds the folder's name.
 */
import { readFlags } from "./automation-flags.ts";
import { openSealed } from "./book-seal.ts";
import { BOOKS, feeOpensBooks, type BookKey } from "./books.ts";
import { DAY_MS, parseFeeOrderId, type FeeRow } from "./call-fee.ts";
import { feePhoneKey, readFees, settlePaid } from "./call-fee-store.ts";
import { feeLeadFrom } from "./fee-lead.ts";
import type { FeeStateDeps } from "./fee-state.ts";
import { isLeadIdShape } from "./lead-lookup.ts";

const BOOKS_FOLDER = "95c5827f82acaaef6a2841fb4cfef5de";
const BOOK_FILES: Record<BookKey, string> = {
  little: "little.bin",
  back: "back.bin",
  mondays: "mondays.bin",
  normal: "normal.bin",
};

// ── The files ────────────────────────────────────────────────────────────────

/** The worker's static files. */
export type Assets = { fetch(url: string, init?: { method: string }): Promise<Response> };

/** The files and the key. null off Cloudflare (next dev, node --test) and without the key, where the offer stays hidden. */
async function getLibrary(): Promise<{ assets: Assets; key: string } | null> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = getCloudflareContext().env as unknown as { ASSETS?: Assets; BOOKS_KEY?: string };
    return env.BOOKS_KEY && typeof env.ASSETS?.fetch === "function" ? { assets: env.ASSETS, key: env.BOOKS_KEY } : null;
  } catch {
    return null;
  }
}

/** One file, or null when it is not deployed or could not be read. The host is not looked at. */
async function bookFile(assets: Assets, key: BookKey, method: "GET" | "HEAD"): Promise<Response | null> {
  try {
    const res = await assets.fetch(`https://assets.local/${BOOKS_FOLDER}/${BOOK_FILES[key]}`, { method });
    return res.status === 200 && !/^text\//i.test(res.headers.get("content-type") ?? "") ? res : null;
  } catch {
    return null;
  }
}

/** How long one look at the files is used again. */
export const FILES_LOOK_MS = 60_000;
let look: { at: number; all: boolean } | null = null;

async function allFilesThere(assets: Assets, now: number): Promise<boolean> {
  // Only the answer is kept: a promise may not be shared between two requests.
  if (look && now - look.at >= 0 && now - look.at < FILES_LOOK_MS) return look.all;
  const files = await Promise.all(BOOKS.map((b) => bookFile(assets, b.key, "HEAD")));
  look = { at: now, all: files.every(Boolean) };
  return look.all;
}

/** Whether the offer with the books shows: the switch is on and all four files are there. */
export async function booksOffered(now: number): Promise<boolean> {
  if (!(await readFlags()).books_offer) return false;
  const library = await getLibrary();
  return library !== null && (await allFilesThere(library.assets, now));
}

/** The PDF, or null. */
export async function readBook(key: BookKey): Promise<ArrayBuffer | null> {
  const library = await getLibrary();
  const file = library && (await bookFile(library.assets, key, "GET"));
  return file ? openSealed(await file.arrayBuffer(), library.key) : null;
}

// ── Who may open them ────────────────────────────────────────────────────────

export type BooksDeps = Pick<FeeStateDeps, "db" | "readSheet" | "readOrder" | "now">;
/** "wait": it could not be read, or her payment is still on its way. */
export type BooksAccess = "open" | "pay" | "wait";

/**
 * Her fees by lead id, then by phone when she took the quiz again, as
 * lib/fee-state finds them. A call-fee order id is enough: it holds her lead
 * id. A payment Cashfree confirms is written on the spot by settlePaid.
 *
 * The switch is not asked. Turned off, no page shows the books or a button to
 * open them (GET /api/books), and the address of a book still answers her.
 */
export async function booksAccess(ids: { leadId?: string; orderId?: string }, deps: BooksDeps): Promise<BooksAccess> {
  const leadId = (ids.leadId ?? "").trim() || parseFeeOrderId(ids.orderId)?.leadId || "";
  if (!isLeadIdShape(leadId)) return "pay";
  const now = deps.now();
  let waiting = false;
  const asked = new Set<string>();

  try {
    const db = await deps.db();
    if (!db) throw new Error("no database");
    const opened = async (fees: FeeRow[]): Promise<boolean> => {
      if (fees.some((f) => feeOpensBooks(f.status))) return true;
      for (const f of fees.filter((o) => now - o.created_at < DAY_MS && !asked.has(o.order_id)).slice(0, 2)) {
        asked.add(f.order_id);
        const order = await deps.readOrder(f.order_id);
        if (order.status === "pending" || order.status === "unknown") waiting = true;
        if (order.status !== "paid") continue;
        const settled = await settlePaid(db, { orderId: f.order_id, amount: order.amount, paidAt: now, now, phoneKey: f.phone_key });
        if (settled !== "wrong_amount" && settled !== "not_a_fee") return true;
      }
      return false;
    };

    const own = await readFees(db, { leadId, phoneKey: "" });
    if (await opened(own)) return "open";

    let phoneKey = own.find((f) => f.phone_key)?.phone_key ?? "";
    if (!phoneKey) {
      try {
        phoneKey = await feePhoneKey(feeLeadFrom(await deps.readSheet(), leadId, now)?.phone);
      } catch (err) {
        waiting = true;
        console.error("[books] Leads not read:", err instanceof Error ? err.message : String(err));
      }
    }
    if (phoneKey && (await opened(await readFees(db, { leadId, phoneKey })))) return "open";
    return waiting ? "wait" : "pay";
  } catch (err) {
    console.error("[books] fees not read:", err instanceof Error ? err.message : String(err));
    return "wait";
  }
}

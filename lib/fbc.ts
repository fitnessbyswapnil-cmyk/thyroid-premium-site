/**
 * lib/fbc.ts — the ONE place an fbc value is made (TRK-07).
 *
 * WHAT fbc IS. Meta ties an event to the ad she clicked through the `fbc`
 * field: "fb.<index>.<time the click id was first seen, ms>.<click id>", at
 * times with one more short part that Meta's pixel script adds. The
 * click id is the `fbclid` on the address she landed with. Two things make the
 * value true: the click id is the one she arrived with, character for
 * character, and the time is when it was first seen, not when an event
 * happened to be sent.
 *
 * WHY ONE PLACE. The value used to be built in several places (the middleware,
 * the browser, three lines of /api/quiz-lead, the sale sender), most of them
 * stamping the clock at the moment of sending, so one woman's events could
 * carry several different values for one click. Now every one of them asks
 * here, and the rules are the same everywhere:
 *
 *   1. A value that already exists (her `_fbc` cookie, the "FBC" cell, the D1
 *      hint) is used AS IT IS. Nothing about it is rebuilt.
 *   2. Only when there is none is one built, from the click id and the time it
 *      was FIRST SEEN, which the caller must supply. The click id goes in byte
 *      for byte: no case change, no decoding, no cutting.
 *   3. Anything else gives nothing. A click id that is too long or holds a
 *      character Meta's format does not allow is dropped whole, never
 *      shortened or repaired. No first-seen time means no value.
 *
 * NOTHING HERE READS THE CLOCK. Every function takes its time from the caller.
 * A test stubs Date.now to throw and runs them all.
 *
 * WHAT "VALID" MEANS is lib/booking-hints cleanFbc and nothing else: Meta's
 * cookie format, at most 256 characters. That is this file's only import, and
 * booking-hints itself imports nothing at run time (one type), so this file is
 * safe in the browser bundle and in the middleware as well as on the server.
 *
 * These are identifiers, not health data. They still never go into a URL or a
 * log line.
 */
import { cleanFbc } from "./booking-hints.ts";

/**
 * The longest raw click id kept at all (the "FBclid" cell). Above it the id is
 * dropped whole. Far above anything cleanFbc lets through to Meta, on purpose:
 * the cell is a record of what arrived, and a record cut short is a different
 * click id.
 */
export const MAX_CLICK_ID_LENGTH = 1000;

/**
 * The click id as it arrived, whole or not at all. Spaces around it are not
 * part of it and are dropped; nothing inside it is touched. "" for a value
 * that is not text, is empty, or is longer than MAX_CLICK_ID_LENGTH.
 */
export function wholeClickId(v: unknown): string {
  if (typeof v !== "string") return "";
  const id = v.trim();
  return id.length > 0 && id.length <= MAX_CLICK_ID_LENGTH ? id : "";
}

/** The click-id part of a real fbc value, "" for anything else. */
export function fbcClickId(fbc: string | null | undefined): string {
  const clean = cleanFbc(fbc);
  // The format allows no dot inside the click id, so it is the fourth part.
  // A fifth, when there is one, was added by Meta's pixel script.
  return clean ? clean.split(".")[3] : "";
}

/**
 * The fbc to send, or null for none. Rules 1 to 3 in the header:
 *  - `storedFbc` that is a real Meta cookie value comes back unchanged;
 *  - else `fbclid` and `firstSeenMs` give "fb.1.<firstSeenMs>.<fbclid>", when
 *    that is a real value (so a click id that is too long, or holds a
 *    character outside Meta's set, gives null);
 *  - else null.
 * The same input always gives the same output: it never reads the clock.
 */
export function fbcForSend(input: {
  storedFbc?: string | null;
  fbclid?: string | null;
  firstSeenMs?: number | null;
}): string | null {
  const stored = cleanFbc(input.storedFbc);
  if (stored) return stored;
  const id = wholeClickId(input.fbclid);
  const at = input.firstSeenMs;
  // A dot would end the click id early: Meta's own extra part is never made here.
  if (!id || id.includes(".") || typeof at !== "number" || !Number.isFinite(at) || at <= 0) return null;
  return cleanFbc(`fb.1.${Math.floor(at)}.${id}`);
}

/**
 * The server's first sight of her click, at the quiz (/api/quiz-lead). In
 * order: the `_fbc` cookie on her request, the value her page read, then one
 * built from the click id her page sent and the time of THIS request, which is
 * the first time the server sees that click. The route calls this once and
 * uses the one answer for the booking hint, QuizComplete, Lead and the "FBC"
 * cell, so all four carry the same string.
 */
export function fbcFirstSeen(input: {
  cookieFbc?: string | null;
  pageFbc?: string | null;
  fbclid?: string | null;
  firstSeenMs: number;
}): string | null {
  return (
    cleanFbc(input.cookieFbc) ??
    fbcForSend({ storedFbc: input.pageFbc, fbclid: input.fbclid, firstSeenMs: input.firstSeenMs })
  );
}

/** What the middleware does with the `_fbc` cookie on a request that carries a click id. */
export type FbcCookieStep = { action: "keep" } | { action: "set"; value: string } | { action: "clear" };

/**
 * The middleware's decision for a request whose address carries `fbclid`:
 *  - the cookie already holds this click id: KEEP it, with the time it was
 *    first seen. A reload, a shared link or a second tap on the same ad must
 *    not restamp it;
 *  - a different click id, or no usable cookie: SET a new one, stamped
 *    `nowMs` (the first time this click is seen);
 *  - a different click id that cannot be made into a real value: CLEAR the old
 *    cookie, which belongs to an earlier click, rather than let this visit's
 *    events carry it. With no usable cookie there is nothing to clear: keep.
 */
export function fbcCookieStep(input: {
  existing?: string | null;
  fbclid?: string | null;
  nowMs: number;
}): FbcCookieStep {
  const id = wholeClickId(input.fbclid);
  if (!id) return { action: "keep" };
  const had = fbcClickId(input.existing);
  if (had && had === id) return { action: "keep" };
  const value = fbcForSend({ fbclid: id, firstSeenMs: input.nowMs });
  if (value) return { action: "set", value };
  return had ? { action: "clear" } : { action: "keep" };
}

/** How the browser reaches its cookie, its address and its per-tab cache. */
export type BrowserFbcIo = {
  /** The `_fbc` cookie as this page can read it. */
  cookie: () => string | null | undefined;
  /** `fbclid` on this page's address. */
  urlFbclid: () => string | null | undefined;
  /** The value this tab cached earlier, whole. */
  readCache: () => string | null | undefined;
  /** Cache a newly built value, whole, with its time. */
  writeCache: (fbc: string) => void;
  /** The browser's clock. Called only when a value is built. */
  nowMs: () => number;
};

/**
 * The browser's fbc (app/lib/analytics getFbc). The `_fbc` cookie first: it is
 * the value the server reads too. Only without one is a value built, ONCE per
 * click id, from the address, and cached whole with its time; every later call
 * in the tab returns that same string. "" when there is nothing true to give.
 *
 * `writeCache` may throw (storage refused): the caller then gives "", because
 * a value that cannot be kept would be stamped again on the next call.
 */
export function browserFbc(io: BrowserFbcIo): string {
  const cookie = cleanFbc(io.cookie());
  if (cookie) return cookie;
  const cached = cleanFbc(io.readCache());
  const id = wholeClickId(io.urlFbclid());
  if (id && !(cached && fbcClickId(cached) === id)) {
    const built = fbcForSend({ fbclid: id, firstSeenMs: io.nowMs() });
    if (built) {
      io.writeCache(built);
      return built;
    }
  }
  return cached ?? "";
}

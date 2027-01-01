/**
 * lib/booking-handoff.ts. How a confirmed booking travels from the calendar
 * page (/session-booked) to the booked page (/booking-confirmed) (TRK-02).
 *
 * The calendar page writes the booking (its Cal.com uid, her name, the date
 * and the time) to this tab's sessionStorage and opens /booking-confirmed with
 * a bare address. The booked page reads it back. Nothing about the booking is
 * in a page address.
 *
 * The booked page shows her name and slot, and fires the browser `schedule`
 * push, only for a hand-off it can read:
 *  - the uid looks like a booking uid, and
 *  - it was written less than 30 minutes ago, in this tab.
 * Anything else reads as "no hand-off": the page shows its plain heading and
 * pushes nothing. The server Schedule from /api/cal-webhook is unaffected, and
 * carries the same id, so the booking is still counted once.
 *
 * The browser `schedule` push also waits for the server's answer: only a
 * booking whose Schedule the server sends gets one here (scheduleIsDue).
 *
 * The event id is unchanged: `schedule_<uid>`, the id /api/cal-webhook sends.
 *
 * Pure functions, no imports, so `node --test` can load this file directly.
 */

export const BOOKING_HANDOFF_KEY = "booking_handoff";

/** A hand-off older than this is ignored. The redirect takes about a second. */
export const BOOKING_HANDOFF_MAX_AGE_MS = 30 * 60 * 1000;

/** What a Cal.com booking uid looks like. Anything else is not a booking. */
const UID_SHAPE = /^[A-Za-z0-9_-]{6,64}$/;
export const isBookingUid = (uid: string): boolean => UID_SHAPE.test(uid);

/** Longest name, date or time kept from a hand-off; anything longer is cut. */
const TEXT_MAX = 120;

export type BookingHandoff = { uid: string; name: string; date: string; time: string };

type HandoffStore = Pick<Storage, "getItem" | "setItem">;

/** This tab's sessionStorage, or null where the browser refuses it. */
export function handoffStore(): (HandoffStore & Pick<Storage, "removeItem">) | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const text = (v: unknown): string => (typeof v === "string" ? v.slice(0, TEXT_MAX) : "");

/**
 * Stores the booking for the booked page. Returns whether it was stored. Never
 * throws: a browser that blocks storage simply has no hand-off.
 */
export function writeHandoff(
  storage: HandoffStore | null | undefined,
  booking: Partial<BookingHandoff>,
  nowMs: number,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      BOOKING_HANDOFF_KEY,
      JSON.stringify({
        uid: text(booking.uid),
        name: text(booking.name),
        date: text(booking.date),
        time: text(booking.time),
        at: nowMs,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The booking the calendar page handed over, or null when there is none, it is
 * unreadable, its uid is not a booking uid, or it is 30 minutes old or more.
 * Never throws.
 */
export function readHandoff(storage: HandoffStore | null | undefined, nowMs: number): BookingHandoff | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(BOOKING_HANDOFF_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { uid?: unknown; name?: unknown; date?: unknown; time?: unknown; at?: unknown } | null;
    if (!v || typeof v !== "object") return null;
    if (typeof v.uid !== "string" || !UID_SHAPE.test(v.uid)) return null;
    if (typeof v.at !== "number" || !Number.isFinite(v.at)) return null;
    const age = nowMs - v.at;
    if (!(age >= 0 && age < BOOKING_HANDOFF_MAX_AGE_MS)) return null;
    return { uid: v.uid, name: text(v.name), date: text(v.date), time: text(v.time) };
  } catch {
    return null;
  }
}

/** How often the booked page asks about its Schedule, and for how long. */
const ASK_EVERY_MS = 2_500;
const ASK_FOR_MS = 45_000;

/**
 * Asks the server whether this booking's Schedule is due. It says "later"
 * until Cal.com has told it about the booking, so the question is asked again
 * for up to 45 seconds. An error counts as "later". Never throws.
 */
export async function scheduleIsDue(
  uid: string,
  clock: { now: () => number; wait: (ms: number) => Promise<unknown> } = {
    now: Date.now,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
): Promise<boolean> {
  const until = clock.now() + ASK_FOR_MS;
  for (;;) {
    let schedule: unknown;
    try {
      const res = await fetch(`/api/call-fee/schedule?uid=${encodeURIComponent(uid)}`, { cache: "no-store" });
      schedule = res.ok ? ((await res.json()) as { schedule?: unknown }).schedule : "later";
    } catch { /* asked again below */ }
    if (schedule === "send") return true;
    if (schedule === "no" || clock.now() + ASK_EVERY_MS > until) return false;
    await clock.wait(ASK_EVERY_MS);
  }
}

export type ScheduleDecision =
  | { fire: true; eventId: string }
  | { fire: false; reason: "no_handoff" | "already_claimed" };

/**
 * Whether the booked page pushes `schedule`, and with which id.
 *  - a hand-off, and this booking not yet claimed in this browser → fire, with
 *    `schedule_<uid>`;
 *  - no hand-off → do not fire;
 *  - already claimed → do not fire.
 */
export function scheduleDecision(input: {
  handoff: Pick<BookingHandoff, "uid"> | null | undefined;
  alreadyClaimed: boolean;
}): ScheduleDecision {
  const uid = input.handoff?.uid ?? "";
  if (!uid || !UID_SHAPE.test(uid)) return { fire: false, reason: "no_handoff" };
  if (input.alreadyClaimed) return { fire: false, reason: "already_claimed" };
  return { fire: true, eventId: `schedule_${uid}` };
}

// ── Book the picked time without a payment ───────────────────────────────────

/** Her lead id, kept in this tab when she tapped the pay button with a time picked and her fee was already open. */
const BOOK_NOW_KEY = "book_pick_now";

/** Tells /session-booked to book the time she picked: she has just asked for it. */
export function askToBookNow(store: HandoffStore | null, leadId: string): void {
  try { store?.setItem(BOOK_NOW_KEY, leadId); } catch { /* she confirms the time on the calendar */ }
}

/** The lead id askToBookNow kept, or "". */
export function askedToBookNow(store: HandoffStore | null): string {
  try { return store?.getItem(BOOK_NOW_KEY) ?? ""; } catch { return ""; }
}

/** Once asked, never again: a later visit opens the calendar. */
export function forgetBookNow(store: Pick<Storage, "removeItem"> | null): void {
  try { store?.removeItem(BOOK_NOW_KEY); } catch { /* nothing was kept */ }
}

/**
 * lib/ad-verdict.ts: SCALE, KILL, WATCH or LEARNING for one ad. PURE, and it
 * imports nothing, so the desk screen and `node --test` both load it.
 *
 * An ad used to be judged on bookings alone. A booking is not a call: about
 * four in ten booked calls were held when this was written. So an ad is judged
 * on HELD calls, once enough of its past calls have an outcome marked on
 * Today to trust that number. Until then it is judged on bookings as before,
 * and the verdict says so (DATA-02).
 *
 * The numbers an ad is judged against are the constants below and nowhere
 * else. Nothing here reads a sheet, D1 or Meta, and nothing here is sent
 * anywhere: the verdict is a line on the owner's own Analytics screen.
 */

/** Under this much spend an ad is still learning, whatever it has produced. */
export const LEARNING_SPEND = 500;

/** Judged on bookings: SCALE at or under this many rupees per booking. */
export const BOOKING_BAR = 1200;
/** Judged on bookings: KILL above this spend with no booking at all. */
export const BOOKING_KILL_SPEND = 1500;

/**
 * OWNER DECISION, and the one number to change. Judged on held calls: SCALE at
 * or under this many rupees per held call, KILL above this spend with no held
 * call. A starting value only: the booking bar (1,200) at the measured show-up
 * of about 41% is roughly 3,000 per held call.
 */
export const HELD_CALL_BAR = 3000;

/** The share of an ad's past calls that must have an outcome before held calls judge it. */
export const COVERAGE_MIN = 0.8;

/** Delivery signals that keep an ad on WATCH. Unchanged from the screen's old rule. */
export const WEAK_CTR_PERCENT = 0.8;
export const HIGH_FREQUENCY = 3;

/** Added to a verdict that had to be judged on bookings because outcomes are not marked. */
export const JUDGED_ON_BOOKINGS = "judged on bookings: mark call outcomes to judge on held calls";

export type AdVerdictLabel = "LEARNING" | "SCALE" | "KILL" | "WATCH";

export type AdVerdictInput = {
  /** Rupees spent on the ad in the window. */
  spend: number;
  /** Calls booked in the window by the women the ad brought. */
  booked: number;
  /** Of her calls in the window, the ones the Calls sheet says she joined. */
  held: number;
  /**
   * Of this ad's calls whose time has passed, the share with an outcome marked,
   * 0 to 1. null when it has no past call yet: there is nothing to mark and no
   * held-call number to trust, so bookings judge it and nothing is asked of him.
   */
  coverage: number | null;
  /** Link click-through rate in percent. Left out: the CTR rule is skipped. */
  ctr?: number | null;
  /** Average times one person saw the ad. Left out: the frequency rule is skipped. */
  frequency?: number | null;
};

export type AdVerdict = {
  label: AdVerdictLabel;
  /** The reason, in the words the screen shows. */
  why: string;
  /** What decided it. "bookings_unmarked" is the low-coverage case and carries the suffix. */
  judgedOn: "spend" | "held_calls" | "bookings" | "bookings_unmarked";
};

const rupees = (n: number) => Math.round(n).toLocaleString("en-IN");

/** WATCH, for an ad that is neither scaled nor killed: the first delivery signal that explains why. */
function watch(i: AdVerdictInput, needs: "bookings" | "held calls"): { label: "WATCH"; why: string } {
  if (typeof i.ctr === "number" && i.ctr < WEAK_CTR_PERCENT) {
    return { label: "WATCH", why: `weak CTR ${i.ctr.toFixed(2)}% - creative not hooking` };
  }
  if (typeof i.frequency === "number" && i.frequency > HIGH_FREQUENCY) {
    return { label: "WATCH", why: `frequency ${i.frequency.toFixed(1)} - fatigue, rotate creative` };
  }
  return { label: "WATCH", why: `delivering - needs ${needs} to earn SCALE` };
}

export function adVerdict(i: AdVerdictInput): AdVerdict {
  if (i.spend < LEARNING_SPEND) {
    return { label: "LEARNING", why: `under Rs${LEARNING_SPEND} spent - too early to judge`, judgedOn: "spend" };
  }

  // Enough of its past calls are marked: held calls judge it.
  if (i.coverage !== null && i.coverage >= COVERAGE_MIN) {
    if (i.held > 0 && i.spend / i.held <= HELD_CALL_BAR) {
      return { label: "SCALE", why: `held calls at ₹${rupees(i.spend / i.held)} each. Raise budget 20 to 30%.`, judgedOn: "held_calls" };
    }
    if (i.held === 0 && i.spend > HELD_CALL_BAR) {
      return { label: "KILL", why: `₹${rupees(i.spend)} spent, no held call.`, judgedOn: "held_calls" };
    }
    return { ...watch(i, "held calls"), judgedOn: "held_calls" };
  }

  // Otherwise the rule the screen has always used, on bookings.
  const costPerBooking = i.booked > 0 ? i.spend / i.booked : null;
  let v: { label: AdVerdictLabel; why: string };
  if (costPerBooking !== null && costPerBooking <= BOOKING_BAR) {
    v = { label: "SCALE", why: `booking calls at Rs${Math.round(costPerBooking)} - raise budget 20-30%` };
  } else if (i.booked === 0 && i.spend > BOOKING_KILL_SPEND) {
    v = { label: "KILL", why: `Rs${Math.round(i.spend)} spent, zero bookings` };
  } else {
    v = watch(i, "bookings");
  }
  // No past call at all: nothing is waiting to be marked, so nothing is asked.
  if (i.coverage === null) return { ...v, judgedOn: "bookings" };
  return { label: v.label, why: `${v.why} (${JUDGED_ON_BOOKINGS})`, judgedOn: "bookings_unmarked" };
}

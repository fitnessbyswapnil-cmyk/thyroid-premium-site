/**
 * lib/replay-plan.ts — PURE. Where /api/admin/replay-schedule's one Schedule
 * goes, decided before anything is sent.
 *
 * The replay re-sends a booking's Schedule under the id it always had,
 * schedule_<uid>. It used to send every booking it was given as a real one.
 * It now asks the same question every other server sender asks
 * (lib/owner-filter metaRoutingFor), with the booker's name, email and phone
 * from the Cal.com booking:
 *
 *  - anyone else: a real send, never with a test code, whatever
 *    META_TEST_EVENT_CODE holds. This is what the route exists for.
 *  - the owner's own booking, with a valid test code: sent under that code, so
 *    it shows in Test Events and counts nowhere else.
 *  - the owner's own booking, with no test code: not sent.
 *
 * Exactly how /api/cal-webhook treats the same booking. The id is the same in
 * all three.
 */
import { metaRoutingFor } from "./owner-filter.ts";

export type ScheduleReplayPlan =
  | { action: "send"; eventId: string; testCode?: string }
  | { action: "skip"; eventId: string; reason: "owner_test" };

export function planScheduleReplay(
  uid: string,
  booker: { name?: string; email?: string; phone?: string },
  /** Injected in tests. Left out, metaRoutingFor reads META_TEST_EVENT_CODE itself. */
  code?: string,
): ScheduleReplayPlan {
  const eventId = `schedule_${uid}`;
  const routing = metaRoutingFor(booker, code);
  if (!routing.send) return { action: "skip", eventId, reason: routing.reason };
  return routing.testCode ? { action: "send", eventId, testCode: routing.testCode } : { action: "send", eventId };
}

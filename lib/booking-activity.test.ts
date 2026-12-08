/**
 * The homepage's "booked this week" count (BK-02): real women only, and 0
 * rather than a guess. Made-up people and numbers throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { countRealBookings } from "./booking-activity.ts";
import { BUILT_IN_OWNER_PHONES } from "./owner-filter.ts";

/** A Cal.com v2 booking row, as the list endpoint returns it. */
const v2 = (o: { uid: string; status?: string; name?: string; email?: string; phone?: string; fieldPhone?: string }) => ({
  uid: o.uid,
  status: o.status ?? "accepted",
  start: "2026-12-10T12:30:00.000Z",
  eventType: { slug: "60min" },
  attendees: [{ name: o.name ?? "Asha Example", email: o.email ?? "asha@inbox.invalid", ...(o.phone ? { phoneNumber: o.phone } : {}) }],
  ...(o.fieldPhone ? { bookingFieldsResponses: { attendeePhoneNumber: o.fieldPhone } } : {}),
});

test("real bookings are counted; cancelled and rejected ones are not", () => {
  const rows = [
    v2({ uid: "a", phone: "+919000000061" }),
    v2({ uid: "b", name: "Kavya Example", email: "kavya@inbox.invalid", phone: "+919000000062" }),
    v2({ uid: "c", status: "cancelled", phone: "+919000000063" }),
    v2({ uid: "d", status: "REJECTED", phone: "+919000000064" }),
  ];
  assert.equal(countRealBookings(rows), 2);
  assert.equal(countRealBookings([]), 0, "an empty week is a real answer");
});

test("a test booking is never counted, whichever rule catches it", () => {
  const real = v2({ uid: "real", phone: "+919000000061" });
  const tests = [
    v2({ uid: "t1", name: "Test User", phone: "+919000000065" }),
    v2({ uid: "t2", email: "someone@example.com", phone: "+919000000066" }),
    v2({ uid: "t3", phone: "+919999999999" }),
    v2({ uid: "t4", phone: `+91${BUILT_IN_OWNER_PHONES[0]}` }),
    // His phone given only in the booking form's own field, not on the attendee.
    v2({ uid: "t5", fieldPhone: `+91${BUILT_IN_OWNER_PHONES[0]}` }),
    v2({ uid: "t6", name: "swapnil", phone: "+919000000067" }),
  ];
  assert.equal(countRealBookings([real, ...tests]), 1);
  for (const t of tests) assert.equal(countRealBookings([t]), 0, t.uid);
});

test("the looser word rule lets a real woman count: four letters inside a name or an email are not a test", () => {
  const rows = [
    v2({ uid: "a", name: "Contessa Rao", email: "contessa@inbox.invalid", phone: "+919000000068" }),
    v2({ uid: "b", name: "Meena Example", email: "latest.meena@inbox.invalid", phone: "+919000000069" }),
  ];
  assert.equal(countRealBookings(rows), 2);
});

test("any doubt about the shape is null, which the route turns into 0", () => {
  assert.equal(countRealBookings(undefined), null);
  assert.equal(countRealBookings({ bookings: [] }), null, "not a list");
  assert.equal(countRealBookings([v2({ uid: "a" }), null]), null, "a row that is not a booking");
  assert.equal(countRealBookings([v2({ uid: "a" }), "x"]), null);
  assert.equal(countRealBookings([{ status: "accepted", attendees: [{ name: "Asha Example" }] }]), null, "no booking uid");
  assert.equal(countRealBookings([{ uid: "a", status: "accepted" }]), null, "a live booking with nobody on it");
  // A cancelled row is dropped before anyone needs to be read off it.
  assert.equal(countRealBookings([{ uid: "a", status: "cancelled" }]), 0);
});

test("the route counts through this rule only, and still answers 0 on doubt", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app/api/booking-activity/route.ts"), "utf8");
  assert.match(src, /import \{ countRealBookings \} from '@\/lib\/booking-activity'/);
  assert.match(src, /const count = countRealBookings\(body\?\.data\)\s+if \(count === null\) \{[^}]*NextResponse\.json\(\{ count: 0 \}\)/);
  assert.ok(!/\.filter\(/.test(src), "no second counting rule in the route");
  assert.ok(!/\brevalidate\b\s*=/.test(src), "no ISR on Workers");
});

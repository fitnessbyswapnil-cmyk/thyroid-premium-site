/** lib/payment-owner whoPaid: whose payment is this, and on which row is her sale marked. Made-up people only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACEHOLDER_EMAIL } from "./metrics.ts";
import { whoPaid, type LeadColumns } from "./payment-owner.ts";

type Row = { id?: string; phone?: string; email?: string; status?: string };
const columns = (...rows: Row[]): LeadColumns => ({
  leadIds: ["Lead ID", ...rows.map((r) => r.id ?? "")],
  phones: ["Phone", ...rows.map((r) => r.phone ?? "")],
  emails: ["Email", ...rows.map((r) => r.email ?? "")],
  statuses: ["Status", ...rows.map((r) => r.status ?? "booked")],
});
const pays = (o: { leadId?: string; phone?: string; email?: string }) => ({ leadId: "", phone: "", email: "", ...o });

const ASHA: Row = { id: "dq_asha", phone: "9811100001", email: "asha@mail.in" };
const BINA: Row = { id: "dq_bina", phone: "9811100002", email: "bina@mail.in" };

test("lead id first, then phone, then email: the first that any row holds decides", () => {
  const cols = columns(ASHA, BINA);
  assert.equal(whoPaid(cols, pays({ leadId: "dq_bina", phone: ASHA.phone, email: ASHA.email })).leadId, "dq_bina");
  assert.equal(whoPaid(cols, pays({ leadId: "dq_unknown", phone: "+91 98111 00001", email: BINA.email })).leadId, "dq_asha");
  assert.equal(whoPaid(cols, pays({ phone: "9811199999", email: "BINA@mail.in " })).leadId, "dq_bina");
});

test("nobody matches: no woman, no row", () => {
  const nobody = { women: 0, rows: [], own: [], saleRow: null, leadId: "" };
  assert.deepEqual(whoPaid(columns(ASHA), pays({ phone: "9811199999", email: "x@mail.in" })), nobody);
  assert.deepEqual(whoPaid(columns(ASHA, { id: "dq_blank" }), pays({})), nobody, "an empty payment never matches an empty cell");
  assert.deepEqual(whoPaid(columns({ ...ASHA, email: PLACEHOLDER_EMAIL }), pays({ email: PLACEHOLDER_EMAIL })), nobody, "the shared placeholder is nobody's");
});

test("an email two women share is no match; their phones tell them apart", () => {
  const cols = columns({ ...ASHA, email: "home@mail.in" }, { ...BINA, email: "home@mail.in" });
  assert.deepEqual(whoPaid(cols, pays({ email: "home@mail.in" })), { women: 2, rows: [2, 3], own: [2, 3], saleRow: null, leadId: "" });
  // Her phone settles it. The other row is still looked at for an earlier sale.
  assert.deepEqual(whoPaid(cols, pays({ phone: ASHA.phone, email: "home@mail.in" })), { women: 1, rows: [2, 3], own: [2], saleRow: 2, leadId: "dq_asha" });
});

test("the same phone twice is one woman: the paid row when it has a quiz, else her newest", () => {
  const cols = columns(ASHA, BINA, { ...ASHA, id: "dq_asha2", phone: "919811100001.0" });
  assert.deepEqual(whoPaid(cols, pays({ phone: ASHA.phone })), { women: 1, rows: [2, 4], own: [2, 4], saleRow: 4, leadId: "dq_asha2" });
  assert.equal(whoPaid(cols, pays({ phone: ASHA.phone }), 2).saleRow, 2);
});

test("a row with no quiz behind it is never the sale row", () => {
  const cal = columns({ ...ASHA, id: "cal_uid_1" });
  assert.deepEqual(whoPaid(cal, pays({ phone: ASHA.phone }), 2), { women: 1, rows: [2], own: [2], saleRow: null, leadId: "cal_uid_1" });
  const orphan = columns(ASHA, { ...ASHA, id: "order_1", status: "payment_received|20000INR|orphan" });
  assert.deepEqual(whoPaid(orphan, pays({ phone: ASHA.phone }), 3), { women: 1, rows: [2, 3], own: [2, 3], saleRow: 2, leadId: "dq_asha" });
});

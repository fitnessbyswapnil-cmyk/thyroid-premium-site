/**
 * lib/book-on-fee.ts: SERVER ONLY. Books the time she picked on the fee that is
 * open, or says how far that booking is. Three callers: her own page
 * (POST /api/call-fee/book), and, for a woman who pays and does not come back
 * to the page, Cashfree's message (/api/cashfree-webhook) and the five-minute
 * job when that message was missed (lib/jobs/call-fee).
 *
 * All three may come at the same moment: lib/call-pick.ts asks Cal.com once for
 * each pick, whoever comes first. With no pick on her order nothing is booked.
 */
import { bookPick, type PickAnswer } from "./call-pick.ts";
import { feeLeadFrom } from "./fee-lead.ts";
import { feeToBookOn } from "./fee-state.ts";
import { feeStateDeps } from "./fee-state-live.ts";

const NOT_ON_SHEET = { name: "", phone: "" };

/** Never rejects. */
export async function bookOnFee(leadId: string, orderId = ""): Promise<PickAnswer> {
  const deps = feeStateDeps();
  const on = await feeToBookOn({ leadId, orderId }, deps);
  if (!on) return { state: "none" };
  if (on === "unreadable") return { state: "wait" };
  const now = deps.now();
  return bookPick(on.db, { ...on.question, open: on.open }, now, () =>
    deps.readSheet().then((read) => feeLeadFrom(read, leadId, now) ?? NOT_ON_SHEET, () => NOT_ON_SHEET));
}

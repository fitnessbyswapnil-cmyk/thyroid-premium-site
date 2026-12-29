/**
 * GET /api/admin/today — the feed for the Today screen.
 *
 * Four blocks, in the order the coach reads them between calls:
 *   1. acquisition  — cost per booked call AND cost per programme client
 *   2. queue        — one merged action list, sorted by money at risk
 *   3. health       — did every automated message actually get DELIVERED
 *   4. capacity     — closes this month against the 7-client ceiling
 *   5. cards        — one journey card per woman on the screen (lib/next-action):
 *                     her steps and the ONE button for the next thing to do,
 *                     the tiles that are counts of those cards, and this
 *                     week's drop-off funnel. Every list above still goes out
 *                     unchanged; its rows also carry her card.
 *   6. Aaj          — what only the Aaj tab reads (app/admin/aaj-model, shaped
 *                     by lib/aaj-feed): its status line, the last 7 days'
 *                     leads, the "Needs you" items only the server can decide
 *                     (a roadmap's price, a priced roadmap to send by hand, a
 *                     report to check), the calls to ask
 *                     about now while Fathom is down, the calls not marked in
 *                     the last 7 days, and each card's map.
 *   7. call fee     — what needs him about the call fee, and the fee behind
 *                     each call (lib/fee-desk). It is in no figure above.
 *
 * WHY THE SECOND COST NUMBER EXISTS
 * The consultation is free (D1, 28-Nov-2026), and a booked call is what the ads
 * optimise for (Schedule). A booked call is a step, not the product: cheap
 * bookings that never buy the programme are not a win, so cost per programme
 * client sits beside it.
 *
 * WHY DELIVERY, NOT SENDS
 * A capped WhatsApp template returns a message id and then never arrives. Every
 * dashboard that counts sends reads healthy while nothing lands — which is how
 * the welcome message went 18 days unnoticed. This counts failures.
 *
 * Everything degrades rather than throws: an empty ad cache costs the spend
 * figures, not the page. Spend comes from D1 (lib/ads-cache), filled hourly.
 *
 * Auth: x-admin-key.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { readMessages } from "@/lib/wa-messages";
import { deliveryFromMessages, type TemplateDelivery } from "@/lib/wa-delivery";
import { summarize, windowFor, checklistSummary, isTestIdentity, personKey, identityKeys, callsWithoutOutcome, callsToMark, markWindow, attendanceByRow } from "@/lib/metrics";
import { loadJourneys } from "@/lib/journey-source";
import { readCalls } from "@/lib/crm-calls";
import { draftMessage, draftWaLink } from "@/lib/draft-message";
import { GATE_OUTCOME_HEADER } from "@/lib/decode-gate";
import { decisionBadge, findColumn } from "@/lib/decision-maker";
import { dmPresenceRate, type PresenceRecord } from "@/lib/dm-presence";
import { cachedSpend, readAdsCache } from "@/lib/ads-cache";
import { savedReportsForPhones, unsavedReportsForPhones } from "@/lib/report-save";
import { readMarks } from "@/lib/journey-marks";
import { doneTodayOf } from "@/lib/desk-done";
import {
  buildCard, cardCounts, dropOffFunnel, dropStepOf, factsOf, inboxStats, inDropBar, sameIstDay, sortCards,
  type Badge, type ClientCard, type InboxEvent, type PaidAsk,
} from "@/lib/next-action";
import type { Journey } from "@/lib/journey";
import { readFlags } from "@/lib/automation-flags";
import { liveBridgeConfig } from "@/lib/bridge-settings";
import { DRIVE_BRIDGE_VERSION } from "@/lib/drive-bridge-source";
import { payLinkFor, readPaymentLinks } from "@/lib/payment-links";
import { IDEAL_CLIENT_AT_HEADER, IDEAL_CLIENT_HEADER, idealRowsOf, isFreshIdeal, laterIso } from "@/lib/ideal-client-stamp";
import { getLedgerDb } from "@/lib/ledger";
import { pollStatus, readPollHeartbeat } from "@/lib/poll-health";
import { headerIndex } from "@/lib/leads-columns";
import { IDENTITY_TITLES, META_SENT_HEADER, saleStatusColumn } from "@/lib/leads-mark";
import { payAsks, saleLeads, salesNotInMeta, soldLeads, type PayAsk, type PayAsksDebug, type PayColumns } from "@/lib/pay-asks";
import { readTemplateMoves } from "@/lib/wa-template-moves";
import { templateMoveLines } from "@/lib/wa-template-category";
import { UTILITY_TEMPLATES, optedOutSet } from "@/lib/wa-optout";
import { messagesOffSet } from "@/lib/messages-off";
import { saleCardsForOwner } from "@/lib/jobs/sale-auto";
import { readStatuses } from "@/lib/wa-status";
import { fathomHealth } from "@/lib/fathom-health";
import { healthDot, istYesterday, readHealthAlertInputs, waFailureRateOf } from "@/lib/health-alerts";
import { phoneKeyOf, readMapChips, type MapChip } from "@/lib/blocker-map";
import { listRoadmapHolds } from "@/lib/roadmap";
import { reportsNeedingCheck } from "@/lib/report-markers";
import { callOutcomesFrom, noShowCasesForOwner } from "@/lib/show-up";
import { PRICE_TIERS } from "@/lib/payment-links";
import { bandCutoffsFrom, bandOf } from "@/lib/lead-score-100";
import { FEES_NOT_READ, feeDesk, readDeskFees, withCallFee } from "@/lib/fee-desk";
import { aajHealthOf, aajLeadOf, mapMarksOf, phonesOf, planMayGo, priceAskOf, reportAsksOf, sendAskOf, showUpBookingsOf } from "@/lib/aaj-feed";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CEILING = 7; // clients a month, one coach, no team

const col = (h: string[], t: string) => h.lastIndexOf(t);
const cell = (r: string[], i: number) => (i >= 0 ? String(r?.[i] ?? "").trim() : "");
const digits10 = (s: string) => s.replace(/\D/g, "").slice(-10);

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // 0 = all time, shared with the other tabs through the range picker.
  const rawDays = Number(req.nextUrl.searchParams.get("days") ?? 14);
  const days = rawDays === 0 ? 0 : Math.min(3650, Math.max(1, Number.isFinite(rawDays) ? rawDays : 14));
  const now = Date.now();
  const since = days === 0 ? 0 : now - days * 86400000;

  // Her thread with its words: the health block counts template sends and
  // failures from it, and the journey cards read who last wrote, and whether
  // the last message to her failed. One read for both, started first so it
  // runs while the sheet loads.
  const messagesP = readMessages().catch((e) => {
    console.error("[today] messages read failed (swallowed):", e instanceof Error ? e.message : String(e));
    return null;
  });

  // Aaj's status line: yesterday's ad spend (India's day) and the health dot,
  // built the way GET /api/admin/numbers builds its dot (lib/health-alerts).
  // D1 only, started now so it runs while the sheet loads. Fathom's verdict is
  // also what the no-show list below reads. Unreadable: null, no figures.
  const fathomP = fathomHealth(now);
  const aajStatusP = (async () => {
    const db = await getLedgerDb();
    const inputs = await readHealthAlertInputs({
      db,
      now,
      ads: await readAdsCache(istYesterday(now)),
      fathomHealth: () => fathomP,
      waFailureRate: async (t) => waFailureRateOf(await readStatuses(t - 86400000, { db: async () => db }), t),
    });
    return { adSpendYesterday: inputs.yesterdaySpend, health: aajHealthOf(healthDot(inputs, now)) };
  })().catch((e) => {
    console.error("[today] status read failed (swallowed):", e instanceof Error ? e.message : String(e));
    return null;
  });

  const { sheets, sheetId } = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    // A1:DZ, not A1:BZ: the Leads sheet is ~93 columns wide, and a narrower
    // range silently drops every column past BZ.
    range: `${SHEET_NAME}!A1:DZ`,
  });
  const all = (res.data.values as string[][]) ?? [];
  const header = (all[0] ?? []).map((h) => String(h ?? "").trim());
  const rows = all.slice(1);

  const C = {
    ts: 0, leadId: 1, name: 2, phone: 3,
    paid: col(header, "Paid"),
    paidAt: col(header, "Paid At"),
    paidAmount: col(header, "Paid Amount"),
    bookingStatus: col(header, "Booking Status"),
    sessionDate: col(header, "Session Date"),
    score: col(header, "Lead Score (/100)"),
    email: col(header, "Email"),
    programmeValue: col(header, "Programme Value"),
    programmeCollected: col(header, "Programme Collected"),
    programmeClosedAt: col(header, "Programme Closed At"),
    goal: col(header, "Main Goal"),
    thyroidScore: col(header, "Thyroid Score"),
    blockers: col(header, "Blockers"),
    struggles: col(header, "Weight Struggles"),
    challenge: col(header, "Biggest Challenge"),
    diagnosis: col(header, "Diagnosis"),
    medication: col(header, "On Medication"),
    duration: col(header, "Struggle Duration"),
    tried: col(header, "Tried Before"),
    city: col(header, "City"),
    budget: col(header, "Investment Ability"),
    // Who signs off, and whether that person will be on the call. Both are
    // resolved case-insensitively and both are allowed to be absent: "Decision
    // Maker" is missing on leads older than the question, and "Partner On
    // Call" is missing on every row written before the column existed. A -1
    // reads as an empty cell, which reads as "no badge".
    decisionMaker: findColumn(header, "Decision Maker"),
    partnerOnCall: findColumn(header, "Partner On Call"),
    // What the /decode gate decided. -1 reads as blank, which may book.
    gateOutcome: col(header, GATE_OUTCOME_HEADER),
    // Marked by hand on this screen after the call. Absent until the first one
    // is marked, which is why every reader of it tolerates -1. Resolved with
    // the plain exact-match helper, not the tolerant one above: this column is
    // written by /api/admin/mark under a fixed title, never typed by hand.
    dmPresent: col(header, "DM Present"),
    // Written by /api/cal-webhook when a booking is an ideal client
    // (lib/ideal-client-stamp). Absent until the first one: -1 reads as none.
    idealClient: col(header, IDEAL_CLIENT_HEADER),
    idealClientAt: col(header, IDEAL_CLIENT_AT_HEADER),
  };

  // ── Acquisition ───────────────────────────────────────────────────────────
  // Every count and sum here comes from lib/metrics — the same definitions,
  // the same dataset and the same window as Pipeline and Analytics. This block
  // used to call any payment of ₹5,000+ a programme close and count every
  // Paid = Y row as a consult payer, a third definition beside the other two
  // tabs' two. The owner's rules now: a win is ₹15,000+ or a sale marked here,
  // revenue is programme money collected, payments of ₹299 or less (old
  // consult fees, tests) are their own line. Cost per booked call divides by
  // lib/metrics' `booked`, the same count as the Booked tile.
  const J = await loadJourneys();
  const metricsData = J.loaded.data;
  const m = summarize(metricsData, windowFor(days, now), now);
  const monthStart = new Date();
  monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const month = summarize(metricsData, { from: monthStart.getTime(), to: now + 1 }, now);
  const bookedCalls = m.booked;
  const programmeCloses = m.won;
  const contracted = m.contracted;
  const collected = m.revenue;
  const monthCloses = month.won;
  const heuristicUsed = false;
  const checklist = checklistSummary(metricsData.calls);

  // ── Calls to mark ─────────────────────────────────────────────────────────
  // Every call from the last 14 days whose slot has passed and that has no
  // recorded outcome. Recordings stopped arriving after 30 Aug, and the old
  // "Did she pay?" list only filled from recordings, so nothing was ever
  // marked. Marking here writes the Calls sheet — attendance plus the
  // checklist — which is exactly what show-up rate and "what you fail most"
  // read. It sends nothing to Meta; a payment still goes through /mark.
  const leadRowByPerson = new Map<string, number>();
  for (const l of metricsData.leads) {
    if (isTestIdentity(l)) continue;
    const k = personKey(l);
    if (k) leadRowByPerson.set(k, l.row); // newest row wins: append-ordered
  }
  // The list is a slice of lib/metrics' callsWithoutOutcome, and the line
  // "Calls without an outcome" is its length: one count, never two. The
  // catch-up view (?markDays=90, capped at 120) drops the 20-row cut so the
  // older calls can be finished in one sitting.
  const unmarked = callsWithoutOutcome(metricsData, now);
  // Of those, the calls that started within the last 7 days.
  const WEEK_MS = 7 * 86_400_000;
  const unmarkedWeek = unmarked.filter((b) => now - Date.parse(b.startAt) <= WEEK_MS).length;
  // And the ones Aaj counts as "not marked" and asks about: started 2 hours to
  // 7 days ago, newest first, from the same list.
  const unmarkedUids = unmarked
    .filter((b) => {
      const since = now - Date.parse(b.startAt);
      return since >= 2 * 3_600_000 && since <= WEEK_MS;
    })
    .map((b) => b.uid);
  const markView = markWindow(req.nextUrl.searchParams.get("markDays"));
  const toMark = callsToMark(unmarked, markView, now)
    .map((b) => ({
      bookingUid: b.uid,
      name: b.name,
      phone: b.phone.replace(/\D/g, "").slice(-10),
      email: b.email,
      startAt: b.startAt,
      leadRow: leadRowByPerson.get(personKey(b)) ?? null,
    }));

  // From the D1 cache the hourly refresh keeps — never a live Windsor call.
  const { spend, asOf: spendAsOf } = await cachedSpend(since, now);
  const cpb = spend !== null && bookedCalls > 0 ? Math.round(spend / bookedCalls) : null;
  const cppc = spend !== null && programmeCloses > 0 ? Math.round(spend / programmeCloses) : null;

  // ── Needs me now ─────────────────────────────────────────────────────────
  // The ONE needs-action list (lib/journey): the same items and the same count
  // Pipeline and Analytics show, oldest wait first, overdue past 6 hours. This
  // screen used to build its own queue from sheet rows, sorted by money at risk,
  // so the three tabs gave three different counts. Here it only adds the
  // WhatsApp draft, written from her own answers.
  const rowAt = (sheetRow: number | null) => (sheetRow !== null && sheetRow >= 2 ? rows[sheetRow - 2] : undefined);
  // The draft itself, split out from the link: the dashboard can now SEND it
  // from the business number instead of only opening wa.me, and both paths read
  // this one function — a link and a send that said different things would be
  // worse than having only the link.
  const draftFor = (sheetRow: number | null, phoneRaw: string): string => {
    const phone = digits10(phoneRaw);
    const r = rowAt(sheetRow);
    if (!r || phone.length !== 10) return "";
    return draftMessage({
      name: cell(r, C.name), leadId: cell(r, C.leadId),
      gate: cell(r, C.gateOutcome),
      score: (Number(cell(r, C.thyroidScore)) || null)
        ?? (Number(cell(r, C.struggles).match(/Pattern score:\s*(\d{1,3})/i)?.[1]) || null),
      markers: (Number(cell(r, C.blockers)) || null)
        ?? (Number(cell(r, C.struggles).match(/\((\d)\s*\/\s*7\)/)?.[1]) || null),
      goal: cell(r, C.goal),
      challenge: cell(r, C.challenge),
      diagnosis: cell(r, C.diagnosis),
      medication: cell(r, C.medication),
      duration: cell(r, C.duration),
      tried: cell(r, C.tried),
    });
  };
  const waFor = (sheetRow: number | null, phoneRaw: string) => {
    const phone = digits10(phoneRaw);
    if (phone.length !== 10) return "";
    const text = draftFor(sheetRow, phoneRaw);
    return (text ? draftWaLink(phone, text) : "") || `https://wa.me/91${phone}`;
  };
  const queue = J.needsAction.items.map((item) => ({
    name: item.name,
    phone: digits10(item.phone),
    kind: item.kind,
    reason: item.label,
    since: item.since,
    waitMin: item.waitMin,
    overdue: item.overdue,
    tone: item.tone,
    bookingUid: item.bookingUid,
    leadId: cell(rowAt(item.leadRow) ?? [], C.leadId),
    wa: item.kind === "mark_call" ? "" : waFor(item.leadRow, item.phone),
    // Same words the wa.me link carries, in plain text, so one tap can send
    // them from the business number she already knows.
    text: item.kind === "mark_call" ? "" : draftFor(item.leadRow, item.phone),
  }));

  // ── Calls in the next 24 hours ────────────────────────────────────────────
  // Not action items — the calendar has them — but this is where the pre-call
  // reminders and the decision-maker badge live.
  const callsToday = J.journeys
    .filter((j) => j.state === "booked" && j.booking && Date.parse(j.booking.startAt) >= now - 90 * 60_000 && Date.parse(j.booking.startAt) <= now + 86400000)
    .sort((a, b) => Date.parse(a.booking!.startAt) - Date.parse(b.booking!.startAt))
    .map((j) => {
      const r = rowAt(j.leadRow);
      const badge = r ? decisionBadge(cell(r, C.decisionMaker), cell(r, C.partnerOnCall)) : null;
      return {
        personId: j.id,
        name: j.name,
        phone: digits10(j.phone),
        when: j.booking!.startAt,
        bookingUid: j.booking!.uid,
        wa: waFor(j.leadRow, j.phone),
        ...(badge ? { badge } : {}),
      };
    });

  // ── Decision-maker presence ───────────────────────────────────────────────
  // The scoreboard for the badges above. Of the consultations actually held in
  // the last fortnight, how many had the person who shares the decision on
  // them. A third today; the number worth reaching is seventy.
  // "Held" is the Calls sheet's answer for her (lib/metrics attendanceByRow),
  // the one attendance record. `rows` starts at sheet row 2.
  const joinedByRow = attendanceByRow(metricsData);
  const presence = dmPresenceRate(
    rows.map((r, i): PresenceRecord => ({
      sessionDate: cell(r, C.sessionDate),
      showed: joinedByRow.get(i + 2) ?? "",
      dmPresent: cell(r, C.dmPresent),
    })),
    now,
  );

  // ── Automation health ─────────────────────────────────────────────────────
  // Delivery failures are mirrored into the thread as an outbound line starting
  // "[delivery failed]", so a family is unhealthy when failures follow sends.
  const dayAgo = new Date(now - 86400000).toISOString();
  let sent24 = 0, failed24 = 0;
  const byTemplate = new Map<string, { sent: number; failed: number; last: string }>();
  // Per template over 30 days, failures joined to their send by message id,
  // with Meta's marketing cap (#131049) counted on its own: "sent 4, capped 3"
  // is a template that mostly never arrived (lib/wa-delivery).
  let templates30d: TemplateDelivery[] = [];
  try {
    const msgs = (await messagesP) ?? [];
    templates30d = deliveryFromMessages(msgs, new Date(now - 30 * 86400000).toISOString());
    for (const m of msgs) {
      if (m.direction !== "out" || m.ts < dayAgo) continue;
      const failed = /^\[delivery failed\]/i.test(m.text);
      const tpl = m.text.match(/^\[([a-z0-9_]+)\]/i)?.[1];
      if (failed) { failed24++; continue; }
      if (!tpl) continue;
      sent24++;
      const e = byTemplate.get(tpl) ?? { sent: 0, failed: 0, last: "" };
      e.sent++; if (m.ts > e.last) e.last = m.ts;
      byTemplate.set(tpl, e);
    }
  } catch { /* health degrades, page does not */ }

  // ── Decide ────────────────────────────────────────────────────────────────
  // The ONE thing no webhook can know: whether the programme money arrived.
  // It comes by UPI or bank transfer after the call, outside Cashfree, so
  // nothing fires. Everything else about the call — attendance, the price he
  // said, the real objection — Fathom already extracted, so this list carries
  // those forward and asks for the single missing fact.
  //
  // Marking it stamps the programme columns AND sends the Purchase to Meta,
  // which is what teaches the algorithm who an actual buyer looks like. A close
  // left unmarked is a lookalike seed thrown away.
  //
  // Who is asked is lib/pay-asks (DATA-01, OPS-02): every booking whose slot
  // has ended in the "Calls to mark" window, whether or not the call has been
  // marked, and every call marked "joined". The bookings are the ones already
  // loaded for the tabs' numbers; the Calls sheet is read here as it was.
  let decide: PayAsk[] = [];
  // Counts at each hop, returned as decideDebug. A join that silently produces
  // nothing is indistinguishable from "nothing to do", and this one already
  // failed twice that way.
  let dbg: PayAsksDebug & { error: string } = {
    calls: 0, attended: 0, bookings: 0, uidHit: 0, leadHit: 0, settled: 0, ownerTest: 0, unmarked: 0, noRow: 0, didNotJoin: 0, error: "",
  };
  const closedCol = col(header, "Closed \u20b9");
  // The two columns /api/admin/mark compares, found the way it finds them.
  const identityAt = { leadId: headerIndex(header, IDENTITY_TITLES.leadId), phone: headerIndex(header, IDENTITY_TITLES.phone) };
  const payColumns: PayColumns = {
    name: C.name, phone: C.phone, email: C.email,
    closed: closedCol, programmeValue: C.programmeValue, dmPresent: C.dmPresent,
    identity: identityAt,
    // "Status", found the way /api/admin/mark finds it: with the Lead ID it
    // says whether her row has a quiz behind it (lib/sale-place).
    status: saleStatusColumn(header),
    metaSent: headerIndex(header, META_SENT_HEADER),
    closedAt: headerIndex(header, "Programme Closed At"),
  };
  try {
    // The Calls tab carries a bookingUid and no contact details, so the join
    // runs uid -> Cal.com booking -> attendee email/phone -> lead row. Matching
    // on name instead would be one collision away from recording a Rs 25,000
    // payment against the wrong woman.
    const listed = payAsks({
      calls: await readCalls(), bookings: metricsData.bookings, leadRows: rows, columns: payColumns, now, days: markView.days,
    });
    decide = listed.asks;
    dbg = { ...listed.debug, error: String(J.loaded.sources.bookingsError ?? "").slice(0, 120) };
  } catch (e) {
    dbg.error = e instanceof Error ? e.message : String(e);
    console.error("[today] decide list failed (swallowed):", dbg.error);
  }

  // ── Journey cards ─────────────────────────────────────────────────────────
  // One card per woman on this screen (lib/next-action): where she is in the
  // journey, and the ONE button for the next thing to do. The lists above stay
  // in the reply, unchanged; each of their rows now also carries her card, and
  // the screen renders the cards instead of four lists she could sit on at once.
  //
  // Who gets a card: everyone on the one action list, every call in the next
  // 24 hours or on today's date, every call still to mark or to settle; and,
  // only when a step of theirs is due, women whose call was in the last
  // fortnight (summary, thank-you, follow-ups), the newly won (onboarding) and
  // the booked (pre-call PDF, reminder).
  const DAY_MS = 86_400_000;
  const byId = new Map(J.journeys.map((j) => [j.id, j]));
  const byKey = new Map<string, Journey>();
  const byUid = new Map<string, Journey>();
  for (const j of J.journeys) {
    for (const k of j.keys) byKey.set(k, j);
    for (const b of j.person.bookings) byUid.set(b.uid, j);
  }
  // Ideal clients (lib/ideal-client-stamp): every row the webhook marked,
  // joined to her journey by phone or email, newest verdict kept. One pass
  // over rows already in memory; no extra read.
  const idealAt = new Map<string, string>();
  for (const r of idealRowsOf(rows, { ideal: C.idealClient, at: C.idealClientAt, phone: C.phone, email: C.email })) {
    const j = identityKeys({ phone: r.phone, email: r.email }).map((k) => byKey.get(k)).find(Boolean);
    if (j) idealAt.set(j.id, laterIso(idealAt.get(j.id), r.at));
  }
  const shown = new Set<string>();
  const maybe = new Set<string>();
  const callTomorrow = new Set<string>();
  const queueAt = new Map(J.needsAction.items.map((item, index) => [item.personId, { item, index }]));
  for (const id of queueAt.keys()) shown.add(id);
  for (const c of callsToday) shown.add(c.personId);
  // A NEW ideal booking always gets a card, whatever else she has pending:
  // she is the one to reach within minutes. Cancelled bookings are left out.
  for (const [id, at] of idealAt) {
    const j = byId.get(id);
    if (j && !j.booking?.cancelled && isFreshIdeal(at, now)) shown.add(id);
  }
  // Catch-up view only: a call older than the action list still gets the
  // "Did she join?" button, when her card is about that same booking.
  const markAsk = new Set<string>();
  for (const t of toMark) {
    const j = byUid.get(t.bookingUid);
    if (!j) continue;
    shown.add(j.id);
    if (markView.catchUp && j.booking?.uid === t.bookingUid) markAsk.add(j.id);
  }
  const paidAsk = new Map<string, PaidAsk>();
  const decideKey = new Map<PayAsk, string>();
  for (const p of decide) {
    const j = (p.bookingUid ? byUid.get(p.bookingUid) : undefined)
      ?? identityKeys({ phone: p.phone, email: p.email }).map((k) => byKey.get(k)).find(Boolean);
    if (!j) continue;
    // A call nobody has marked is asked about on the card of that same booking
    // only, the rule "Did she join?" follows above: never on a card about a
    // newer booking of hers.
    if (p.unmarked && j.booking?.uid !== p.bookingUid) continue;
    shown.add(j.id);
    decideKey.set(p, j.id);
    if (!paidAsk.has(j.id)) paidAsk.set(j.id, { row: p.row, leadId: p.leadId, phoneLast4: p.phoneLast4, pitched: p.pitched, objection: p.objection, daysSince: p.daysSince, dmPresent: p.dmPresent, ...(p.unmarked ? { unmarked: true } : {}), ...(p.noQuizRow ? { noQuizRow: true } : {}) });
  }
  for (const j of J.journeys) {
    const start = Date.parse(j.booking?.startAt ?? "");
    const wonAt = Date.parse(j.reached.won?.at ?? "");
    if (!Number.isFinite(start)) {
      if (j.won && Number.isFinite(wonAt) && now - wonAt <= 14 * DAY_MS) maybe.add(j.id);
      continue;
    }
    if (!j.booking!.cancelled && sameIstDay(start, now)) shown.add(j.id);
    else if (j.call?.attended === true && now - start <= 14 * DAY_MS) maybe.add(j.id);
    else if (j.state === "booked" && start > now && start - now <= 7 * DAY_MS) maybe.add(j.id);
    else if (j.won && Number.isFinite(wonAt) && now - wonAt <= 14 * DAY_MS) maybe.add(j.id);
    // Aaj lists tomorrow's calls (IST date) as well: each gets a card, and its badge below.
    if (j.state === "booked" && !j.booking!.cancelled && sameIstDay(start, now + DAY_MS)) {
      shown.add(j.id);
      callTomorrow.add(j.id);
    }
  }
  // "This week: where clients drop off": lib/journey's cohort, first sheet row in the last 7 days.
  const week = windowFor(7, now);
  const cohort = J.journeys.filter((j) => inDropBar({ drop: "lead", firstLeadAt: j.firstLeadAt }, "lead", week));

  // ONE marks read and ONE saved-reports read for every woman on this screen,
  // never one per row. A failure costs the steps they feed, not the page.
  const cardIds = new Set([...shown, ...maybe]);
  const phones = [
    ...new Set([...cardIds, ...cohort.map((j) => j.id)].map((id) => digits10(byId.get(id)?.phone ?? "")).filter((p) => p.length === 10)),
  ];
  // Aaj's report checks are for women with a live booking from the last
  // fortnight on: every saved photo is queued for the reader, so anyone else's
  // would only be noise. Their phone keys and the screen's are hashed once.
  const booked = J.journeys.filter((j) => j.booking && !j.booking.cancelled && Date.parse(j.booking.startAt) >= now - 14 * DAY_MS);
  const keyOfPhone = new Map(
    await Promise.all(
      [...new Set([...phones, ...booked.map((j) => digits10(j.phone))])].filter((p) => p.length === 10).map(async (p) => [p, await phoneKeyOf(p)] as const),
    ),
  );
  const [marks, reports, unsavedReports, flags, links, confirmSales, notInMeta, mapChips, roadmapHolds, reportChecks, feeRows] = await Promise.all([
    readMarks(phones),
    savedReportsForPhones(phones).catch((e) => {
      console.error("[today] saved reports lookup failed (swallowed):", e instanceof Error ? e.message : String(e));
      return new Map<string, { url: string; savedAt: number; count: number }>();
    }),
    // Reports she sent that are not in Drive yet: the desk opens them from WhatsApp.
    unsavedReportsForPhones(phones).catch(() => new Map<string, { mediaId: string; count: number }>()),
    // Every way of not knowing a flag reads as off: the one-click send then
    // falls back to "Send from your phone", never to an unapproved template.
    readFlags().catch(() => null),
    readPaymentLinks().catch(() => ({})),
    // "Confirm this sale" (lib/pay-asks): Cashfree payments of a programme
    // amount that he has not answered, less those the sale job records itself
    // (lib/jobs/sale-auto). D1 only, no sheet read: the Leads rows are the ones
    // already in memory, and they are only walked when a payment is waiting.
    // Null (no database, or no answer) shows no card.
    getLedgerDb()
      .then((db) => saleCardsForOwner(db, () => saleLeads(rows, payColumns), now))
      .catch(() => null),
    // Recorded sales 2 to 7 days old that Meta does not have (lib/pay-asks): one red line each.
    getLedgerDb()
      .then((db) => salesNotInMeta(db, soldLeads(rows, payColumns), now))
      .catch(() => []),
    // Her Blocker Map, sent and opened (lib/blocker-map), for every phone on
    // this screen at once. Unreadable: no map chips.
    getLedgerDb()
      .then((db) => (db ? readMapChips(db, phones.map((p) => keyOfPhone.get(p) ?? "").filter(Boolean), now) : new Map<string, MapChip>()))
      .catch(() => new Map<string, MapChip>()),
    // Roadmaps waiting for his price (lib/roadmap): one D1 read, [] when unreadable.
    getLedgerDb().then((db) => listRoadmapHolds(db, now)).catch(() => []),
    // Reports the reader would not pass (lib/report-markers): one D1 read, [] when unreadable.
    reportsNeedingCheck({ limit: 50 }).catch(() => []),
    // The call fees (lib/fee-desk): three D1 reads. Null when unreadable: one line says so, and nothing else changes.
    getLedgerDb().then((db) => readDeskFees(db, now)).catch(() => null),
  ]);
  const msgRows = await messagesP;
  const inbox = inboxStats(
    msgRows
      ? msgRows.map((m): InboxEvent => ({
          phone: m.phone,
          at: m.ts,
          dir: m.direction,
          manual: m.direction === "out" && !/^\[/.test(m.text ?? ""),
          failed: /^\[delivery failed\]/i.test(m.text ?? ""),
          template: (m.text ?? "").match(/^\[([a-z0-9_]+)\]/i)?.[1],
        }))
      : (metricsData.messages ?? []).map((m): InboxEvent => ({ phone: m.phone, at: m.at, dir: m.dir, manual: m.manual })),
  );
  const drafts = new Map<string, { text: string; wa: string }>();
  J.needsAction.items.forEach((item, i) => {
    const q = queue[i];
    if (q && (q.text || q.wa)) drafts.set(item.personId, { text: q.text, wa: q.wa });
  });
  const badges = new Map<string, Badge>();
  for (const c of callsToday) if (c.badge) badges.set(c.personId, c.badge);
  // Tomorrow's calls past the next 24 hours: the same badge, from her row.
  for (const id of callTomorrow) {
    const r = badges.has(id) ? undefined : rowAt(byId.get(id)?.leadRow ?? null);
    const badge = r ? decisionBadge(cell(r, C.decisionMaker), cell(r, C.partnerOnCall)) : null;
    if (badge) badges.set(id, badge);
  }
  const ctx = {
    now,
    marks,
    reports,
    unsavedReports,
    inbox,
    queue: queueAt,
    drafts,
    paidAsk,
    markAsk,
    badges,
    ideal: idealAt,
    payLink: (amount: number) => payLinkFor(amount, links),
    templates: { followups: !!flags?.followup_templates_approved, reminder: !!flags?.confirm_reminder_template_approved },
  };
  const built: ClientCard[] = [];
  // Every card built here by journey id, with or without something to do.
  const cardById = new Map<string, ClientCard>();
  for (const id of cardIds) {
    const j = byId.get(id);
    if (!j) continue;
    const card = buildCard(factsOf(j, ctx), now);
    cardById.set(id, card);
    if (shown.has(id) || card.primary || card.secondary.length) built.push(card);
  }
  // Each card also carries her Blocker Map's times (Aaj's Map chip).
  const mapOf = (phone: string) => mapMarksOf(mapChips.get(keyOfPhone.get(digits10(phone)) ?? ""));
  // Hot, Warm and Cool are read against the scores of the women who booked on
  // this screen and in the 7-day cohort (lib/lead-score-100 bandCutoffsFrom):
  // the top 30% are Hot. Until there are 20 such scores the fixed cutoffs stand.
  const cohortCards = cohort.map((j) => cardById.get(j.id) ?? buildCard(factsOf(j, ctx), now));
  const bookedScores = new Map<string, number>();
  for (const c of [...built, ...cohortCards]) if (c.bookingUid && c.score !== null) bookedScores.set(c.key, c.score);
  const bandCutoffs = bandCutoffsFrom([...bookedScores.values()]);
  const reband = (c: ClientCard): ClientCard =>
    c.lead && c.score !== null ? { ...c, lead: { ...c.lead, band: bandOf(c.score, c.answers, bandCutoffs) } } : c;
  // The call fee (lib/fee-desk): what needs him, and the fee behind each call.
  // Names come from the Leads rows already in memory, else from her booking.
  const fees = feeRows
    ? await feeDesk(feeRows, {
        rows: () => [
          ...J.journeys.map((j) => ({ leadId: "", name: j.name, phone: j.phone })),
          ...rows.map((r) => ({ leadId: cell(r, C.leadId), name: cell(r, C.name), phone: cell(r, C.phone) })),
        ],
        keyOf: async (phone) => keyOfPhone.get(phone) ?? "",
        now,
      })
    : null;
  const feeByUid = new Map((fees?.calls ?? []).map((c) => [c.bookingUid, c]));
  const cards = sortCards(built.map(reband)).map((c) =>
    withCallFee(
      { ...c, map: mapOf(c.phone) },
      { calls: feeByUid, since: feeRows?.since ?? 0, bookedAt: byUid.get(c.bookingUid)?.booking?.createdAt ?? "" },
    ),
  );
  const cardOf = new Map(cards.map((c) => [c.key, c]));
  const dropBars = dropOffFunnel(cohort.map((j) => ({ drop: dropStepOf(factsOf(j, ctx)), firstLeadAt: j.firstLeadAt })), week);
  // Aaj's "Leads, last 7 days": the same cohort, each as a short row. A woman
  // with no card on this screen gets hers built here, never shown as a card.
  const leads7d = cohort.map((j, i) => aajLeadOf(cardOf.get(j.id) ?? reband(cohortCards[i]), mapOf(j.phone)));
  // Aaj's "Needs you" items only the server can decide: a roadmap waiting for
  // his price or to be sent by hand (named and numbered from her booking), and
  // a report to check, for the women with a live booking. Questions she asked
  // are not listed yet. A plan to send leaves the list once she paid, said
  // STOP or is on his do-not-message list (lib/aaj-feed planMayGo).
  const nameOfKey = new Map(booked.map((j) => [keyOfPhone.get(digits10(j.phone)) ?? "", j.name] as const).filter(([k]) => k));
  const planPhones = roadmapHolds.flatMap((h) => phonesOf(byUid.get(h.bookingUid)?.keys ?? []));
  const [planStops, planMuted] = planPhones.length ? await Promise.all([optedOutSet(planPhones), messagesOffSet()]) : [new Set<string>(), new Set<string>()];
  const asks = [
    ...roadmapHolds.flatMap((h) => {
      const j = byUid.get(h.bookingUid);
      const price = priceAskOf(h, j?.name ?? "", PRICE_TIERS);
      if (price) return price;
      if (j && !planMayGo(j, planStops, planMuted)) return [];
      return sendAskOf(h, j?.name ?? "", j?.phone ?? "") ?? [];
    }),
    ...reportAsksOf(reportChecks, nameOfKey),
  ];
  // Calls 2 to 24 hours old that no recording or tap has settled while Fathom
  // is not healthy (lib/show-up): Aaj asks "Did she join?" now, not after a day.
  const noShowUids = noShowCasesForOwner({
    bookings: showUpBookingsOf(metricsData.bookings),
    outcomes: callOutcomesFrom(metricsData.calls.map((c) => ({ bookingUid: c.bookingUid, attended: c.attended === null ? "" : c.attended ? "Y" : "N" }))),
    healthy: (await fathomP).healthy,
    now,
  }).map((c) => c.uid);
  const aajStatus = await aajStatusP;
  // Paid this week: lib/metrics' wins over the same seven days.
  const weekSummary = summarize(metricsData, week, now);

  const health = [...byTemplate.entries()]
    .map(([name, v]) => ({ name, sent: v.sent, last: v.last }))
    .sort((a, b) => (a.last < b.last ? 1 : -1));

  const reportOf = (phone: string) => {
    const r = reports.get(phone);
    return r ? { url: r.url, count: r.count } : null;
  };

  // Drive status rides in this feed so Today makes one request on load, not
  // two (each extra request can cost a cold isolate ~1.5 s of CPU). Config
  // only, never a call to the script: same as GET /api/admin/drive-setup.
  const bridge = await liveBridgeConfig().catch(() => null);
  const drive = bridge
    ? { connected: bridge.source !== "none", source: bridge.source, folderConfigured: Boolean(bridge.folderId), version: DRIVE_BRIDGE_VERSION }
    : null;

  // When the five-minute job last reported a finished run (lib/poll-health):
  // one D1 read. Stale past 20 minutes, or when no run has ever reported. A
  // read that failed is "unknown" and sends null, so the screen stays quiet
  // rather than claim the job stopped.
  // Started first so it runs alongside: the templates Meta moved to another
  // category (WA-10, lib/wa-template-moves), one more D1 read. A line stays
  // while the code's Utility list still disagrees with Meta. Unreadable, or
  // none stored: no line. readTemplateMoves never throws.
  const templateMovesP = getLedgerDb().then(readTemplateMoves);
  const beat = await readPollHeartbeat(await getLedgerDb());
  const poll = beat === undefined ? null : pollStatus(beat?.at ?? null, Date.now());
  const templateNotices = templateMoveLines(await templateMovesP, (name) => UTILITY_TEMPLATES.has(name), Date.now());
  // What was done today, from the marks already read: Today's Done today list.
  const nameByPhone = new Map(J.journeys.map((j) => [digits10(j.phone), j.name]));
  const doneToday = doneTodayOf(marks, (phone) => nameByPhone.get(phone) ?? "", now);

  return NextResponse.json({
    generatedAt: new Date(now).toISOString(),
    // The Hot / Warm cutoffs the bands on this screen were read against.
    bandCutoffs,
    window: { days, since: new Date(since).toISOString() },
    // The headline numbers and the call checklist, from lib/metrics — the same
    // objects /api/admin/metrics returns to the other tabs.
    metrics: m,
    checklist,
    toMark: toMark.map((t) => ({ ...t, cardKey: byUid.get(t.bookingUid)?.id ?? "" })),
    // All time, test identities left out (lib/metrics). The list above is a slice of it.
    callsWithoutOutcome: unmarked.length,
    // Of those, the calls in the last 7 days: Today's red line.
    callsWithoutOutcomeWeek: unmarkedWeek,
    doneToday,
    markView: { days: markView.days, catchUp: markView.catchUp },
    acquisition: {
      spend, bookedCalls, programmeCloses, contracted, collected,
      costPerBookedCall: cpb, costPerProgrammeClient: cppc,
      spendAvailable: spend !== null,
      spendAsOf,
    },
    // The shared action list, whole — its count is the count on every tab.
    drive,
    poll,
    templateNotices,
    queue: queue.map((q, i) => ({ ...q, report: reportOf(q.phone), card: cardOf.get(J.needsAction.items[i]?.personId ?? "") ?? null })),
    needsAction: { count: J.needsAction.count, overdue: J.needsAction.overdue },
    callsToday: callsToday.map((c) => ({ ...c, report: reportOf(c.phone), card: cardOf.get(c.personId) ?? null })),
    dmPresence: presence,
    decide: decide.slice(0, 20).map((p) => ({ ...p, cardKey: decideKey.get(p) ?? "" })),
    decideDebug: dbg,
    // One "Confirm this sale" card per waiting payment, newest first.
    confirmSales: confirmSales ?? [],
    salesNotInMeta: notInMeta,
    health: { sent24, failed24, byTemplate: health, templates30d },
    capacity: { closed: monthCloses, ceiling: CEILING },
    // The journey view (lib/next-action): one card per woman, sorted by
    // urgency, the tiles that are counts of those cards, the drop-off funnel
    // for the last seven days, and lib/metrics' wins over the same days.
    cards,
    cardCounts: cardCounts(cards, now),
    dropFunnel: { days: 7, bars: dropBars },
    week: { won: weekSummary.won, revenue: weekSummary.revenue },
    // The Aaj tab (app/admin/aaj-model): its status line, its leads list, the
    // "Needs you" items only the server can decide, and the calls to ask about now.
    status: {
      adSpendYesterday: aajStatus?.adSpendYesterday ?? null,
      collectedThisMonth: month.revenue,
      health: aajStatus?.health ?? null,
    },
    leads7d,
    asks,
    noShowUids,
    unmarkedUids,
    // The call fee (lib/fee-desk): one card for each case that needs him, and the line for when the fees cannot be read.
    feeCards: fees?.cards ?? [],
    feeNotice: fees ? "" : FEES_NOT_READ,
    caveats: [
      spend === null ? "No ad spend cached yet (the hourly refresh fills it), so no cost-per figures." : null,
      heuristicUsed
        ? "Some older rows have no Programme Value, so a payment of Rs 5,000 or more was read as a programme close for those."
        : null,
    ].filter(Boolean),
  });
}

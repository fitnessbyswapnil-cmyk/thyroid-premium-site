/**
 * SERVER ONLY. Loads the one dataset lib/metrics computes from.
 *
 * Three sources, read the same way for every tab:
 *  - the Leads sheet, through the one reader (lib/leads-read.ts readLeads):
 *    A1:DZ, every column by its title, rightmost when a title appears twice.
 *    The records are built in lib/metrics-leads.ts;
 *  - EVERY Cal.com booking (fetchAllBookings), not a 50- or 100-row slice;
 *  - the Calls sheet (Fathom ingest + hand-ticked checklists);
 *  - the WhatsApp log, reduced to who was messaged when (lib/journey's action
 *    list and nurture rule read it).
 *
 * The raw dataset is cached per worker for a minute: each tab asks on load, and
 * the Cal.com pages are the slow part. Summaries are cheap and computed fresh.
 */
import { getSheetsClient, SHEET_NAME } from "@/app/api/admin/_lib";
import { fetchAllBookings } from "@/lib/cal-bookings";
import { readCalls } from "@/lib/crm-calls";
import { readMessages } from "@/lib/wa-messages";
import type { CallRecord, Dataset, LeadRecord, MessageEvent } from "./metrics.ts";
import { readLeads } from "./leads-read.ts";
import { amountOf as num, leadRecordsFrom } from "./metrics-leads.ts";

export type LoadedDataset = {
  data: Dataset;
  sources: {
    leadRows: number;
    bookings: number;
    calls: number;
    messages: number;
    bookingsError: string;
    ownerTestBookingsDroppedAtSource: number;
    loadedAt: string;
  };
};

const TTL_MS = 60_000;
let cache: { at: number; value: LoadedDataset } | null = null;

function parseScorecard(raw: string): Record<string, boolean> | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, { passed?: unknown } | boolean>;
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "boolean") out[k] = v;
      else if (v && typeof v === "object" && typeof v.passed === "boolean") out[k] = v.passed;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

async function loadLeads(): Promise<LeadRecord[]> {
  const { sheets, sheetId } = await getSheetsClient();
  // One read of the tab, every column by its title (lib/leads-read.ts).
  return leadRecordsFrom(await readLeads({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME }));
}

export async function loadMetricsDataset(force = false): Promise<LoadedDataset> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.value;

  const [leads, bookingsRes, callRows, messageRows] = await Promise.all([
    loadLeads(),
    fetchAllBookings(),
    readCalls(),
    // The log degrades to empty, which only makes the action list more cautious.
    readMessages().catch(() => []),
  ]);

  const messages: MessageEvent[] = messageRows
    .map((m) => ({
      phone: String(m.phone ?? "").replace(/\D/g, "").slice(-10),
      at: m.ts,
      dir: m.direction,
      // Templates are logged as "[template_name] …" and failures as
      // "[delivery failed] …"; anything else was typed by a person.
      manual: m.direction === "out" && !/^\[/.test(m.text ?? ""),
      mediaType: m.mediaType ?? "",
    }))
    .filter((m) => m.phone.length === 10);

  const calls: CallRecord[] = callRows
    .filter((c) => c.bookingUid)
    .map((c) => ({
      bookingUid: c.bookingUid,
      occurredAt: c.occurredAt,
      attended: /^y/i.test(c.attended) ? true : /^n/i.test(c.attended) ? false : null,
      scorecard: parseScorecard(c.scorecard),
      pricePitched: num(c.pricePitched),
      discountOffered: /^y/i.test(c.discountOffered),
      moneyMovedOnCall: /^y/i.test(c.moneyMovedOnCall),
      detail: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, String(v ?? "")])),
    }));

  const value: LoadedDataset = {
    data: {
      leads,
      bookings: bookingsRes.bookings.map((b) => ({
        uid: b.uid,
        createdAt: b.createdAt,
        startAt: b.startIso,
        cancelled: b.cancelled,
        name: b.name,
        email: b.email,
        phone: b.phone,
        answers: b.answers,
      })),
      calls,
      messages,
    },
    sources: {
      leadRows: leads.length,
      bookings: bookingsRes.bookings.length,
      calls: calls.length,
      messages: messages.length,
      bookingsError: bookingsRes.error,
      ownerTestBookingsDroppedAtSource: bookingsRes.ownerTestsRemoved,
      loadedAt: new Date().toISOString(),
    },
  };
  cache = { at: Date.now(), value };
  return value;
}

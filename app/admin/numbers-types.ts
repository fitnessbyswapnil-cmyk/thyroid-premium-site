/**
 * app/admin/numbers-types.ts — the shape the Numbers tab reads from
 * GET /api/admin/numbers (lib/numbers), and where it fetches the paying
 * clients' CSV. Types, two addresses and the file name only, safe for the
 * browser and for a test.
 *
 * The tab reads every field with care for it being absent, so a reply that
 * lacks a block costs that block, not the tab.
 */

export const NUMBERS_URL = "/api/admin/numbers";

/** The paying clients for a Custom Audience as CSV: phone, email and value only. Owner key only. */
export const CLIENTS_EXPORT_URL = "/api/admin/numbers?export=clients";

/** The saved file's name: neutral, the year only. */
export const clientsFileName = (now: Date) => `Clients ${now.getFullYear()}.csv`;

/** Leads → Booked → Confirmed → Showed → Paid, for the women whose first quiz row is in the window. */
export type FunnelCounts = { leads: number; booked: number; confirmed: number; showed: number; paid: number };

export type WindowNumbers = {
  funnel: FunnelCounts;
  /** Ad spend in the window, ₹; null when nothing is cached. */
  spend: number | null;
  costPerBookedCall: number | null;
  costPerClient: number | null;
  /** Ad creatives in the window, ranked by programme clients (not by leads). */
  creatives: { name: string; clients: number; leads: number; spend: number | null }[];
};

/** How many paying clients gave each answer, largest first. */
export type Share = { label: string; count: number };

export type NumbersReply = {
  generatedAt: string;
  windows: { d7: WindowNumbers; d30: WindowNumbers };
  /** Every programme client since `since` (ISO, null = all time). */
  whoPays: {
    clients: number;
    since: string | null;
    city: Share[];
    ageBand: Share[];
    profession: Share[];
    /** "Alone" or "With family", from the quiz's decision answer. */
    decides: Share[];
    /** Whole days from her first lead row to her payment. */
    daysToPay: { median: number | null; min: number | null; max: number | null };
  };
  health: {
    whatsapp: { hours: number; delivered: number; capped: number; failed: number };
    meta: { days: number; sent: number; failed: number };
    /** The last Fathom recording that came in. */
    fathom: { lastIngestAt: string | null };
    /** The five-minute job's last finished run. */
    cron: { lastRunAt: string | null; stale: boolean };
  };
};

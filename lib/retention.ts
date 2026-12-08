/**
 * lib/retention.ts — PURE. Decides which old WhatsApp message rows and report
 * folders belong to women who never became clients (WA-06).
 *
 * REPORT ONLY. This file decides and counts. Nothing in it, and nothing that
 * calls it, clears a cell, moves a folder or changes a row. It has no IO, no
 * network and no Date.now(): the caller passes everything in.
 *
 * WHO IS KEPT, ALWAYS (checked in this order)
 *   client            a programme sale on any of her rows (lib/metrics isWonRow),
 *                     or any programme money collected
 *   part_payment      a payment above the consult fee that is not yet a
 *                     programme sale (KEEP_PART_PAYERS)
 *   upcoming_booking  a call on the calendar that has not happened yet
 *   delete_request    she has asked for her data to be removed; that request
 *                     is handled on its own, never by this plan
 *   unreadable_date   a date on one of her messages, rows or bookings could
 *                     not be read, so her age cannot be proved
 *   recent            her newest message (either direction), lead row or
 *                     booking is not older than the limit
 * Everyone else is "would remove".
 *
 * ONE WOMAN, NOT ONE NUMBER
 * She is often several sheet rows and bookings, with her phone on one and her
 * email on another. Anything that shares a phone or an email is one woman
 * (lib/metrics identityKeys, the rule every tab uses), and one keep reason
 * keeps every number she has.
 *
 * TWO LIMITS (owner decisions; these are the defaults)
 *   NON_CLIENT_KEEP_DAYS         message rows, and the report folder of a
 *                                woman who is on the Leads sheet or has booked
 *   UNMATCHED_FOLDER_KEEP_DAYS   the report folder of a number that is on
 *                                neither
 * "Older than" is strict: at exactly the limit she is still kept.
 *
 * A row number is the sheet's own (row 1 is the header). The plan never names
 * row 1, and never a row already marked `cleared`.
 */
import { CONSULT_MAX_AMOUNT, identityKeys, isWonRow, phoneKey } from "./metrics.ts";

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// ── The owner's decisions, in one place ─────────────────────────────────────

/** Days a non-client's messages (and a lead's report folder) are kept after her last activity. */
export const NON_CLIENT_KEEP_DAYS = 90;
/** Days the report folder of a number that is not a lead and never booked is kept. */
export const UNMATCHED_FOLDER_KEEP_DAYS = 14;
/** A woman who paid more than the consult fee, but less than a programme, is kept like a client. */
export const KEEP_PART_PAYERS = true;
/** The most message rows one run would take. */
export const MAX_MESSAGE_ROWS_PER_RUN = 500;
/** The most report folders one run would take. */
export const MAX_FOLDERS_PER_RUN = 20;
/** The most people the list behind the tap shows. */
export const REPORT_LIST_MAX = 300;

export type RetentionRules = {
  nonClientDays: number;
  unmatchedFolderDays: number;
  keepPartPayers: boolean;
  maxMessageRowsPerRun: number;
  maxFoldersPerRun: number;
};

export const DEFAULT_RETENTION_RULES: RetentionRules = {
  nonClientDays: NON_CLIENT_KEEP_DAYS,
  unmatchedFolderDays: UNMATCHED_FOLDER_KEEP_DAYS,
  keepPartPayers: KEEP_PART_PAYERS,
  maxMessageRowsPerRun: MAX_MESSAGE_ROWS_PER_RUN,
  maxFoldersPerRun: MAX_FOLDERS_PER_RUN,
};

// ── Inputs ──────────────────────────────────────────────────────────────────

/** One row of the Messages tab, reduced to where it is, whose it is and when. Never its text. */
export type RetentionMessage = {
  /** The sheet's row number. Row 1 is the header and is never planned. */
  row: number;
  phone: string;
  /** ISO time of the message. */
  at: string;
  /** True when the row's text, name and media cells are already blank. */
  cleared?: boolean;
};

/** One row of the Leads sheet, reduced to who she is and whether money moved. */
export type RetentionLead = {
  phone: string;
  email?: string;
  name?: string;
  /** The row's Timestamp. Blank says nothing; anything else must be a date. */
  createdAt: string;
  paidAmount: number | null;
  closedAmt: number | null;
  programmeValue: number | null;
  programmeCollected?: number | null;
};

export type RetentionBooking = {
  phone: string;
  email?: string;
  name?: string;
  /** When the call is. */
  startAt: string;
  /** When the booking was made. */
  createdAt: string;
  cancelled: boolean;
};

/** Her folder as D1 knows it: the hashed number, and when its newest report was saved. */
export type RetentionDriveFolder = {
  /** SHA-256 of "p:" + her last 10 digits (lib/journey-store hashKey). */
  phoneKey: string;
  /** Epoch ms of the newest saved report. */
  newestAt: number;
};

export type KeepReason = "client" | "part_payment" | "upcoming_booking" | "delete_request" | "unreadable_date" | "recent";
export type FolderKind = "non_client" | "unmatched";

/** The reasons that hold whatever her age. `recent` is the only one a limit can end. */
const ALWAYS: readonly KeepReason[] = ["client", "part_payment", "upcoming_booking", "delete_request", "unreadable_date"];
export const KEEP_REASONS: readonly KeepReason[] = [...ALWAYS, "recent"];

// ── Deciding ────────────────────────────────────────────────────────────────

/** One woman: every number she has, and why she is kept (null = would remove). */
export type RetentionPerson = {
  phones: string[];
  name: string;
  kept: KeepReason | null;
  /** Newest message, lead row or booking, epoch ms. null when she has none with a date. */
  lastActivityAt: number | null;
  /** On neither the Leads sheet nor any booking. */
  unmatched: boolean;
  /** Her message rows that still hold something, ascending. */
  messageRows: number[];
};

export type RetentionDecision = {
  people: RetentionPerson[];
  /** Every row the plan would clear, ascending. Never row 1. */
  messageRowsToClear: number[];
};

type Group = {
  phones: Set<string>;
  name: string;
  client: boolean;
  partPayer: boolean;
  upcoming: boolean;
  deleteRequest: boolean;
  unreadable: boolean;
  onLeads: boolean;
  booked: boolean;
  last: number | null;
  rows: number[];
};

const newGroup = (): Group => ({
  phones: new Set(), name: "", client: false, partPayer: false, upcoming: false, deleteRequest: false,
  unreadable: false, onLeads: false, booked: false, last: null, rows: [],
});

/** A date cell: blank says nothing (null), a readable one is its epoch ms, anything else is NaN. */
function when(raw: string | undefined): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  return Date.parse(s);
}

function keepReason(g: Group, now: number, rules: RetentionRules): KeepReason | null {
  if (g.client) return "client";
  if (g.partPayer && rules.keepPartPayers) return "part_payment";
  if (g.upcoming) return "upcoming_booking";
  if (g.deleteRequest) return "delete_request";
  if (g.unreadable) return "unreadable_date";
  if (g.last !== null && now - g.last <= rules.nonClientDays * DAY_MS) return "recent";
  return null;
}

export type DecideInput = {
  messages: readonly RetentionMessage[];
  leads: readonly RetentionLead[];
  bookings: readonly RetentionBooking[];
  /** Numbers with an open "delete my data" request. */
  deleteRequests?: readonly string[];
  now: number;
  rules?: RetentionRules;
};

/** PURE. Everyone the three sources know, each with her verdict. */
export function decideRetention(input: DecideInput): RetentionDecision {
  const rules = input.rules ?? DEFAULT_RETENTION_RULES;
  const now = input.now;

  // Union-find over identity keys: "p:<10 digits>" and "e:<email>".
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let at = k;
    while (parent.get(at) !== root) {
      const next = parent.get(at)!;
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  const add = (k: string) => { if (!parent.has(k)) parent.set(k, k); };
  const join = (keys: string[]) => {
    keys.forEach(add);
    for (let i = 1; i < keys.length; i++) {
      const a = find(keys[0]);
      const b = find(keys[i]);
      if (a !== b) parent.set(b, a);
    }
  };
  /** A number that is not ten digits still stands for itself, so its rows are never dropped from the picture. */
  const phoneId = (raw: string): string => {
    const p = phoneKey(raw);
    return p ? `p:${p}` : "";
  };
  const keysOf = (who: { phone?: string; email?: string }): string[] => {
    const keys = identityKeys(who);
    const p = phoneId(who.phone ?? "");
    if (p && !keys.includes(p)) keys.push(p);
    return keys;
  };

  // Pass 1: who is who.
  for (const l of input.leads) join(keysOf(l));
  for (const b of input.bookings) join(keysOf(b));
  for (const m of input.messages) join(keysOf({ phone: m.phone }));
  for (const d of input.deleteRequests ?? []) join(keysOf({ phone: d }));

  // Pass 2: what is known about each woman.
  const groups = new Map<string, Group>();
  const groupOf = (keys: string[]): Group | null => {
    if (!keys.length) return null;
    const root = find(keys[0]);
    let g = groups.get(root);
    if (!g) {
      g = newGroup();
      groups.set(root, g);
    }
    for (const k of keys) if (k.startsWith("p:")) g.phones.add(k.slice(2));
    return g;
  };
  const seen = (g: Group, at: number | null) => {
    if (at === null) return;
    if (!Number.isFinite(at)) g.unreadable = true;
    else if (g.last === null || at > g.last) g.last = at;
  };

  for (const l of input.leads) {
    const g = groupOf(keysOf(l));
    if (!g) continue;
    g.onLeads = true;
    const name = String(l.name ?? "").trim();
    if (name) g.name = name; // rows are oldest first: the newest name wins, as lib/metrics
    if (isWonRow(l) || (l.programmeCollected ?? 0) > 0) g.client = true;
    if ((l.paidAmount ?? 0) > CONSULT_MAX_AMOUNT) g.partPayer = true;
    seen(g, when(l.createdAt));
  }
  for (const b of input.bookings) {
    const g = groupOf(keysOf(b));
    if (!g) continue;
    g.booked = true;
    if (!g.name) g.name = String(b.name ?? "").trim();
    seen(g, when(b.createdAt));
    if (b.cancelled) continue;
    const start = when(b.startAt);
    // A live booking with no readable time may still be ahead of her.
    if (start === null || !Number.isFinite(start)) g.unreadable = true;
    else if (start > now) g.upcoming = true;
    else seen(g, start);
  }
  for (const m of input.messages) {
    const g = groupOf(keysOf({ phone: m.phone }));
    if (!g) continue;
    const at = when(m.at);
    // A message with no time at all cannot be aged either.
    if (at === null) g.unreadable = true;
    seen(g, at);
    if (Number.isInteger(m.row) && m.row >= 2 && !m.cleared) g.rows.push(m.row);
  }
  for (const d of input.deleteRequests ?? []) {
    const g = groupOf(keysOf({ phone: d }));
    if (g) g.deleteRequest = true;
  }

  const people: RetentionPerson[] = [];
  const toClear = new Set<number>();
  for (const g of groups.values()) {
    const kept = keepReason(g, now, rules);
    const rows = [...new Set(g.rows)].sort((a, b) => a - b);
    if (kept === null) rows.forEach((r) => toClear.add(r));
    people.push({
      phones: [...g.phones].sort(),
      name: g.name,
      kept,
      lastActivityAt: g.last,
      unmatched: !g.onLeads && !g.booked,
      messageRows: rows,
    });
  }
  return { people, messageRowsToClear: [...toClear].sort((a, b) => a - b) };
}

/**
 * PURE. The numbers whose folder could be planned: everyone not kept by a
 * reason that holds at any age. The caller hashes only these, to look their
 * folders up by D1's phone_key.
 */
export function phonesToMatch(decision: RetentionDecision): string[] {
  const out = new Set<string>();
  for (const p of decision.people) {
    if (p.kept !== null && ALWAYS.includes(p.kept)) continue;
    for (const phone of p.phones) if (phone.length === 10) out.add(phone);
  }
  return [...out].sort();
}

export type PlannedFolder = { phoneKey: string; kind: FolderKind };

/** One woman with something planned, for the list. Internal: the report shows less (retentionReport). */
export type PlannedPerson = {
  phones: string[];
  name: string;
  lastActivityAt: number | null;
  messageRows: number;
  folder: FolderKind | null;
};

export type RetentionPlan = {
  messageRowsToClear: number[];
  foldersToTrash: PlannedFolder[];
  /** Everyone with a row or a folder planned. */
  people: PlannedPerson[];
  /** How many women each keep reason holds. */
  kept: Record<KeepReason, number>;
  /** Folders D1 lists whose number matched nobody asked about: kept, or unknown. Never planned. */
  foldersNotPlanned: number;
};

/**
 * PURE. Folders on top of a decision. `phoneKeys` maps a 10-digit number to
 * its D1 phone_key; a folder whose key maps to nobody is never planned.
 *
 * A folder's age runs from the newer of her last activity and its newest
 * saved report. A lead's or a booker's folder uses the non-client limit; a
 * number on neither uses the shorter Unmatched limit.
 */
export function planFromDecision(input: {
  decision: RetentionDecision;
  driveFolders: readonly RetentionDriveFolder[];
  phoneKeys: ReadonlyMap<string, string>;
  now: number;
  rules?: RetentionRules;
}): RetentionPlan {
  const rules = input.rules ?? DEFAULT_RETENTION_RULES;
  const { decision, now } = input;

  const personByKey = new Map<string, RetentionPerson>();
  for (const p of decision.people) {
    for (const phone of p.phones) {
      const key = input.phoneKeys.get(phone);
      if (key) personByKey.set(key, p);
    }
  }

  const folderOf = new Map<RetentionPerson, FolderKind>();
  const foldersToTrash: PlannedFolder[] = [];
  const seenKeys = new Set<string>();
  let foldersNotPlanned = 0;
  for (const f of input.driveFolders) {
    if (!f.phoneKey || seenKeys.has(f.phoneKey)) continue;
    seenKeys.add(f.phoneKey);
    const p = personByKey.get(f.phoneKey);
    const always = !!p && p.kept !== null && ALWAYS.includes(p.kept);
    if (!p || always || !Number.isFinite(f.newestAt)) {
      foldersNotPlanned++;
      continue;
    }
    const kind: FolderKind = p.unmatched ? "unmatched" : "non_client";
    const limitDays = kind === "unmatched" ? rules.unmatchedFolderDays : rules.nonClientDays;
    const last = Math.max(p.lastActivityAt ?? -Infinity, f.newestAt);
    if (now - last <= limitDays * DAY_MS) {
      foldersNotPlanned++;
      continue;
    }
    foldersToTrash.push({ phoneKey: f.phoneKey, kind });
    folderOf.set(p, kind);
  }

  const kept = Object.fromEntries(KEEP_REASONS.map((r) => [r, 0])) as Record<KeepReason, number>;
  const people: PlannedPerson[] = [];
  for (const p of decision.people) {
    if (p.kept !== null) kept[p.kept]++;
    const rows = p.kept === null ? p.messageRows.length : 0;
    const folder = folderOf.get(p) ?? null;
    if (!rows && !folder) continue;
    people.push({ phones: p.phones, name: p.name, lastActivityAt: p.lastActivityAt, messageRows: rows, folder });
  }

  return { messageRowsToClear: decision.messageRowsToClear, foldersToTrash, people, kept, foldersNotPlanned };
}

/** PURE. decideRetention and planFromDecision in one call. */
export function planRetention(input: DecideInput & {
  driveFolders: readonly RetentionDriveFolder[];
  phoneKeys: ReadonlyMap<string, string>;
}): RetentionPlan {
  return planFromDecision({
    decision: decideRetention(input),
    driveFolders: input.driveFolders,
    phoneKeys: input.phoneKeys,
    now: input.now,
    rules: input.rules,
  });
}

// ── What the owner sees ─────────────────────────────────────────────────────

export type RetentionListRow = {
  /** First name and the last four digits. Never the full number, never a message. */
  who: string;
  /** The day in India of her last activity, yyyy-mm-dd, or "" when unknown. */
  lastActive: string;
  messageRows: number;
  /** "" when no folder of hers is planned. */
  folder: FolderKind | "";
};

export type RetentionReport = {
  /** The sentence on the admin screen. */
  line: string;
  messageRows: number;
  /** null when the folder list could not be read. */
  folders: number | null;
  /** Women with something planned. */
  people: number;
  /** What one run would take of it, at the per-run limits. */
  perRun: { messageRows: number; folders: number };
  kept: Record<KeepReason, number>;
  /** Folder-holders first, then longest silent first. At most REPORT_LIST_MAX. */
  list: RetentionListRow[];
  /** People left off the list. */
  more: number;
  limits: { nonClientDays: number; unmatchedFolderDays: number };
};

/** The admin sentence, word for word. */
export function retentionLine(messageRows: number, folders: number | null): string {
  if (folders === null) {
    return `Retention (report only): ${messageRows} message rows are older than the limit and belong to women who are not clients. Report folders could not be checked.`;
  }
  return `Retention (report only): ${messageRows} message rows and ${folders} report folders are older than the limit and belong to women who are not clients.`;
}

/** Her first name only: letters, at most 20, or "No name". */
export function firstNameOnly(name: string): string {
  const first = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  const clean = first.replace(/[^\p{L}\p{M}'-]/gu, "").slice(0, 20);
  return clean || "No name";
}

/** "***1234": the last four digits, the way the logs already print a number. */
export function lastFour(phone: string): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? `***${d.slice(-4)}` : "***";
}

const istDay = (ms: number | null): string =>
  ms === null || !Number.isFinite(ms) ? "" : new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * PURE. The plan as the admin screen shows it: counts, and a list that
 * carries a first name, four digits, a day and two counts. No full number, no
 * email, no message text, no file name.
 */
export function retentionReport(plan: RetentionPlan, opts: { foldersRead: boolean; rules?: RetentionRules }): RetentionReport {
  const rules = opts.rules ?? DEFAULT_RETENTION_RULES;
  const folders = opts.foldersRead ? plan.foldersToTrash.length : null;
  const sorted = [...plan.people].sort((a, b) =>
    Number(!!b.folder) - Number(!!a.folder) ||
    (a.lastActivityAt ?? -Infinity) - (b.lastActivityAt ?? -Infinity) ||
    (a.phones[0] ?? "").localeCompare(b.phones[0] ?? ""));
  const list = sorted.slice(0, REPORT_LIST_MAX).map((p): RetentionListRow => ({
    who: `${firstNameOnly(p.name)} · ${lastFour(p.phones[0] ?? "")}`,
    lastActive: istDay(p.lastActivityAt),
    messageRows: p.messageRows,
    folder: p.folder ?? "",
  }));
  return {
    line: retentionLine(plan.messageRowsToClear.length, folders),
    messageRows: plan.messageRowsToClear.length,
    folders,
    people: plan.people.length,
    perRun: {
      messageRows: Math.min(plan.messageRowsToClear.length, rules.maxMessageRowsPerRun),
      folders: Math.min(plan.foldersToTrash.length, rules.maxFoldersPerRun),
    },
    kept: plan.kept,
    list,
    more: Math.max(0, sorted.length - list.length),
    limits: { nonClientDays: rules.nonClientDays, unmatchedFolderDays: rules.unmatchedFolderDays },
  };
}

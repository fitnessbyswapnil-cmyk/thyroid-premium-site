"use client";

/**
 * The ANALYTICS half of /admin — funnel, ROAS, ad quality, follow-up queue.
 * Rendered as one tab of app/admin/page.tsx; the other is the Pipeline.
 *
 * Was itself /admin/page.tsx until the pipeline shipped. Moved verbatim rather
 * than rewritten: every number in here is load-bearing and well-tested by use.
 *
 * Design: rendered from ./tokens, like Today and Pipeline, so it follows the
 * theme switch and the three tabs read as one desk. It used to paint itself a
 * dark purple instrument panel with seven hues of its own, which made the
 * shell flip its whole chrome dark whenever this tab was open.
 *
 * The rules are the ones in tokens.ts, applied by MEANING rather than by
 * swapping one hex for another:
 *  - teal is the one hue: progress, links, the WhatsApp actions, and every
 *    single-series chart mark. Lead sources are the two teal steps that clear
 *    3:1 on a card plus a neutral — no new hues for categories.
 *  - won colours money in and the won outcome, and nothing else.
 *  - amber marks figures where high is bad (a wait, a cost, a loss).
 *  - clay means missing or failed — no phone, overdue, a sync or a save that
 *    did not happen. No-show and cancelled stay neutral.
 *  - text is ink1 or ink2; ink3 is a 3.25:1 grey, so it only ever draws marks.
 * Every state is still paired with a label — never colour alone. Charts are
 * hand-rolled SVG: thin marks, 2px gaps, direct labels where they earn it,
 * hover tooltips.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CreativeOutcomes from "./CreativeOutcomes";
import { AnalyticsOverview, type OverviewAd, type OverviewHealth } from "./AnalyticsOverview";
import { LIGHT, DARK, FONT, FS, SP, RADIUS, type Tokens } from "./tokens";
import { mediaSrc, useMediaPass, type MediaPass } from "./useMediaPass";
import { useMetrics, useRange, RANGE_CHOICES, rangeLabel } from "./useMetrics";
import { waitLabel, type AgeTone, type ActionItem } from "@/lib/journey";
import { readAdminKey, saveAdminKey, clearAdminKey, markOwnerDevice, ADMIN_KEY_EVENT } from "./adminKey";
import { canSaveToDrive } from "@/lib/admin-actions";
import { SITE, rebookUrl, isProgrammePayer } from "@/lib/admin-drafts";
import { ROW_CHANGED_ERROR, ROW_CHANGED_WORDS, markRequestBody } from "@/lib/mark-identity";
import { judgeAd, namesAd } from "@/lib/ad-outcomes";

type WaMsg = { ts: string; phone: string; direction: "in" | "out"; text: string; name: string; read: boolean;
  // /api/admin/messages has always returned these; the type simply never
  // declared them, so a client's report showed here as the bare text
  // "[report.pdf]" with no way to open it.
  mediaId?: string; mediaType?: string; mediaMime?: string; mediaName?: string; messageId?: string;
  /** Her copy of this attachment in Drive, or null when there is none (media messages only). */
  driveUrl?: string | null };
/**
 * One WhatsApp attachment. An <img> and a target=_blank link cannot send the
 * x-admin-key header, so the URL carries a short-lived media pass (mediaSrc,
 * useMediaPass.ts; lib/media-pass.ts), never the admin key, and the WhatsApp
 * token stays on the server.
 */
function Attachment({ m, apiKey, phone, clientName, t, pass, passFailed }: {
  m: WaMsg; apiKey: string; phone: string; clientName: string; t: Tokens;
  pass: MediaPass | null; passFailed: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!m.mediaId) return null;
  // A short-lived pass, never the admin key: see lib/media-pass.ts.
  const src = pass ? mediaSrc(m.mediaId, pass) : "";

  let media: React.ReactNode;
  if (failed) {
    // Neutral, not clay: WhatsApp expiring media is the platform's rule, not
    // something that should have happened here. The Drive copy below is the fix.
    media = <div style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2 }}>Attachment unavailable — WhatsApp deletes media after about 30 days.</div>;
  } else if (!src) {
    media = (
      <div style={{ fontSize: FS.xs, lineHeight: 1.5, color: passFailed ? t.clay : t.ink2 }}>
        {passFailed ? "Attachments can't load right now. Retrying every minute." : "Loading attachment…"}
      </div>
    );
  } else if (m.mediaType === "image" || m.mediaType === "sticker") {
    media = (
      <a href={src} target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={m.mediaName || "attachment"} onError={() => setFailed(true)}
          style={{ maxWidth: "100%", borderRadius: RADIUS.cell, display: "block", marginBottom: SP[1] }} />
      </a>
    );
  } else if (m.mediaType === "audio") {
    media = <audio controls src={src} style={{ width: "100%", marginBottom: SP[1] }} />;
  } else if (m.mediaType === "video") {
    media = <video controls src={src} style={{ maxWidth: "100%", borderRadius: RADIUS.cell, marginBottom: SP[1] }} />;
  } else {
    media = (
      <a href={src} target="_blank" rel="noopener noreferrer"
        style={{ display: "flex", alignItems: "center", gap: SP[1], padding: "10px 12px", marginBottom: SP[1],
          background: t.sunk, borderRadius: RADIUS.cell, color: t.ink1, textDecoration: "none",
          fontSize: FS.sm, fontWeight: 600 }}>
        <svg viewBox="0 0 16 16" width={FS.md} height={FS.md} aria-hidden="true" style={{ flex: "none", color: t.ink2 }}>
          <path d="M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.mediaName || "Open document"}</span>
      </a>
    );
  }
  // Under the media even when WhatsApp has deleted it: past 30 days the Drive
  // copy is the only one that still opens.
  return (
    <>
      {media}
      <DriveCopy m={m} apiKey={apiKey} phone={phone} clientName={clientName} t={t} />
    </>
  );
}

/**
 * Her report's copy in Drive, or the button that makes one.
 *
 * Reports are saved automatically as they arrive; this is the fallback for
 * one that arrived before that existed, or while the save failed. One tap,
 * and the route says in words why when it cannot (not a lead, too large,
 * Drive not connected).
 */
function DriveCopy({ m, apiKey, phone, clientName, t }: { m: WaMsg; apiKey: string; phone: string; clientName: string; t: Tokens }) {
  const [savedUrl, setSavedUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  // disabled lands only after a re-render; a double tap must not save twice.
  const inFlight = useRef(false);

  const url = m.driveUrl || savedUrl;
  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        style={{ display: "inline-block", marginBottom: SP[1], fontSize: FS.sm, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 3 }}>
        In Drive
      </a>
    );
  }
  if (!canSaveToDrive(m)) return null;

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/save-report", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": apiKey },
        body: JSON.stringify({
          mediaId: m.mediaId, phone, name: clientName, messageId: m.messageId ?? "",
          mime: m.mediaMime ?? "", filename: m.mediaName ?? "", kind: m.mediaType ?? "", ts: m.ts,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { saved?: boolean; url?: string; reason?: string; hint?: string; error?: string };
      if (res.ok && j.saved) {
        if (j.url) setSavedUrl(j.url);
        else setNote({ text: "Saved to her Drive folder", ok: true });
      } else {
        setNote({ text: j.hint || j.reason || j.error || `HTTP ${res.status}`, ok: false });
      }
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), ok: false });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: SP[1], marginBottom: SP[1] }}>
      {!note?.ok && (
        <button type="button" onClick={save} disabled={busy} aria-busy={busy} className="desk-lift"
          style={{ background: t.card, border: `1px solid ${t.ink3}`, color: t.ink1, borderRadius: RADIUS.chip,
            minHeight: 40, padding: "0 18px", fontSize: FS.sm, fontWeight: 600, cursor: busy ? "wait" : "pointer", whiteSpace: "nowrap" }}>
          {busy ? "Saving…" : "Save to Drive"}
        </button>
      )}
      {note && <span style={{ fontSize: FS.xs, lineHeight: 1.5, color: note.ok ? t.teal : t.clay, whiteSpace: "normal" }}>{note.text}</span>}
    </div>
  );
}

type Thread = { phone: string; name: string; messages: WaMsg[]; lastTs: string; unread: number; windowMinutesLeft: number };
type WaStatus = {
  sending: "ok" | "not_configured";
  receiving: "ok" | "never_received" | "not_configured" | "unknown";
  webhook: { callbackUrl: string; subscribeTo: string };
  inbox: { readable: boolean; totalMessages: number; inbound: number; outbound: number; lastInboundAt: string; lastOutboundAt: string };
  automations: { name: string; count: number; lastAt: string }[];
  actions: string[];
};

type Lead = {
  row: number;
  ts: string;
  /** Lead ID (sheet column B). The rebook drafts link /session-booked with it,
   *  which opens her free calendar; without it that page is a lock screen. */
  leadId: string;
  name: string;
  phone: string;
  /** Last 4 digits of the row's phone as the sheet has it. With leadId it is
   *  sent back with every mark on this row (lib/mark-identity). */
  phoneLast4: string;
  email: string;
  source: string;
  adId: string;
  // booked = a call that is still going to happen. cancelled = Cal.com says the
  // booking was called off and she has not rebooked, so she is a paid lead with
  // no call on the calendar — the most urgent state in the whole dashboard.
  booked: boolean;
  cancelled: boolean;
  sessionDate: string;
  tier: string;
  city: string;
  commitment: number | null;
  amountSpent: string;
  triedBefore: string;
  challenge: string;
  budget: string;
  paid: boolean;
  paidAmount: number | null;
  score: number | null;
  /**
   * Where `score` came from. "lead" = the desk's Lead score from her /decode
   * quiz answers plus whether she booked (lib/lead-score-100). "intent" = her
   * Cal.com qualifying answers scored for likelihood to buy (lib/lead-score).
   * "severity" = the quiz funnel's symptom score from the sheet, which says
   * how bad her thyroid is, not whether she will pay. Lead wins, then intent.
   */
  scoreBasis: "lead" | "intent" | "severity" | null;
  /** Qualifying questions answered, out of 10 — how much the intent score rests on. */
  scoreAnswered: number;
  showed: string;
  closedAmt: number | null;
  meetLink: string;
  /**
   * Server-composed first touch (lib/draft-message.ts): segmented on her
   * diagnosis/medication columns, which this page never receives. Empty for
   * paid leads. When present it REPLACES the local Nudge text, which is only
   * a fallback for rows the server leaves empty and knows nothing personal.
   */
  draftMessage: string;
  draftWa: string;
  msg1: string;
  msg2: string;
  msg3: string;
  isTest: boolean;
  won: boolean;
  lastOutboundAt: string;
};

// ── palette: every colour comes from ./tokens ───────────────────────────────
const SRC_LABELS: Record<string, string> = { fb: "Facebook", ig: "Instagram", other: "Other" };
/**
 * Lead sources are three categories, not a sequence, and the system has one
 * hue. So: the two teal steps that clear 3:1 against a card, plus a neutral —
 * fixed per ENTITY, so Instagram is the same mark in the donut and the table.
 */
const srcColors = (t: Tokens): Record<string, string> => ({ ig: t.tealFill4, fb: t.tealFill3, other: t.ink3 });

/** Manually entered ad spend, used while the Meta ads token cannot read the
 *  account. Without it the whole ROAS panel is dark on the exact days the
 *  owner most needs it — a broken token should cost him a live number, not
 *  the ability to compute one at all. */
const SPEND_STORE = "admin_manual_ad_spend";
/** Whether "See all the details" is open on this device. */
const DETAILS_STORE = "admin_analytics_details";
/**
 * Queue age, the same rule Pipeline and Today draw: neutral under 1 hr, amber
 * to 6 hr (a wait is a figure where high is bad), clay beyond — overdue is
 * "should have happened and didn't". Text and edge differ only for neutral:
 * a neutral row has no accent at all, and its wait reads in ink2.
 */
const toneText = (t: Tokens): Record<AgeTone, string> => ({ neutral: t.ink2, amber: t.amber, red: t.clay });
const toneEdge = (t: Tokens): Record<AgeTone, string> => ({ neutral: t.hairline, amber: t.amber, red: t.clay });

const dayMs = 86400000;

// ── personalized WhatsApp message builder ───────────────────────────────────
// Deterministic templates in Swapnil's voice, personalized from form answers.
// Sent via wa.me ?text= prefill — the owner always reviews in WhatsApp before
// hitting send.
//
// SYMBOL SAFETY: two rounds tested on real sends both broke — first
// pictographic emoji (😊 💛), then a plain BMP symbol (☺) — while the
// em-dash "—" rendered fine both times. There is no reliable "safe" symbol
// class in this pipeline, so message TEXT is now plain ASCII + the em-dash
// only. Symbols/emoji are fine in the dashboard's own UI (buttons, badges)
// — they just never go into a wa.me-prefilled message again.
//
// THE CONSULTATION IS FREE (D1, 28-Nov-2026). No draft here names a price or
// links a payment form. Where she picks a slot is rebookUrl (lib/admin-drafts):
// her own /session-booked link, carrying her lead id, because that page opens
// its free calendar only for one.
const SIGN = "\n\n— Swapnil Umbarkar\nACE & INFS Certified Thyroid Fat-Loss Coach";
const MANUAL_OFFER =
  "If it's easier, just reply with a day and time that works for you — I'll schedule it myself from my end.";
const REPORTS =
  "If you have recent reports (TSH, T3, T4 + iron/vit D), share them here — I review them personally before the call. No reports? Come anyway.";

function firstName(l: Lead): string {
  return (l.name.trim().split(/\s+/)[0] || "there").replace(/^./, (c) => c.toUpperCase());
}

function painLine(l: Lead): string {
  const c = l.challenge.toLowerCase();
  const tried = l.triedBefore.toLowerCase();
  const effort =
    tried && !tried.includes("nothing")
      ? " What you tried before wasn't wrong effort — those plans were built for a body without hypothyroidism."
      : "";
  if (c.includes("won't move") || c.includes("weight"))
    return `You mentioned the weight won't move no matter what — that's exactly what we'll decode on the call. It's not a willpower problem.${effort}`;
  if (c.includes("hair") || c.includes("skin"))
    return `You mentioned hair thinning and skin issues along with the weight — a classic sign the thyroid side was never properly addressed. We'll cover both.${effort}`;
  if (c.includes("bloat") || c.includes("puffi"))
    return `You mentioned the bloating and puffiness — that's usually the first thing we can calm down. We'll map it on the call.${effort}`;
  if (c.includes("energy") || c.includes("tired") || c.includes("exhaust"))
    return `You mentioned the exhaustion — that's your thyroid talking, not laziness. We'll find what it actually needs.${effort}`;
  return `I've read your form carefully — on the call we'll get to the root of what's been holding your progress back.${effort}`;
}

// Session Date arrives from Make as "09 Aug 2026 4:00 PM" — parse it into a
// real Date so we can print "Sunday, 9 Aug at 4:00 PM" instead of the raw
// string, and so isToday()/reminders stay in sync with one parser.
function parseSessionDate(sessionDate: string): Date | null {
  const m = sessionDate.match(/^(\d{1,2}) (\w{3}) (\d{4}) (\d{1,2}):(\d{2}) ([AP]M)/);
  if (!m) return null;
  const [, d, mon, y, h, min, ap] = m;
  let hour = parseInt(h, 10) % 12;
  if (ap === "PM") hour += 12;
  const dt = new Date(`${mon} ${d}, ${y} ${String(hour).padStart(2, "0")}:${min}:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function fmtFull(sessionDate: string): string {
  const d = parseSessionDate(sessionDate);
  if (!d) return sessionDate;
  const day = d.toLocaleDateString("en-IN", { weekday: "long" });
  const date = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  // en-IN's am/pm comes back lowercase in some locales — force uppercase to
  // match the raw "3:00 PM" style already used elsewhere in these messages.
  const time = d
    .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
    .replace(/am|pm/i, (m) => m.toUpperCase());
  return `${day}, ${date} at ${time}`;
}

function meetLine(l: Lead): string {
  // meetLink is auto-fetched from Cal.com's API by the dashboard route when
  // CAL_API_KEY is configured (falls back to a manually pasted sheet value,
  // then to this generic line if neither is available).
  return l.meetLink
    ? `\n\nJoin link: ${l.meetLink}`
    : "\n\nJoin link will be in your confirmation email — reply here if you don't see it.";
}

// ── proof matcher — Step 3 sends a REAL client photo picked to match this
// lead's own "Biggest Challenge" answer, so the belief built is specific to
// her, not generic. Filenames verified against /public. WhatsApp auto-
// previews a direct image URL as a thumbnail — no manual attaching needed.
const PROOF_MAP: { test: (c: string) => boolean; url: string; line: string }[] = [
  {
    test: (c) => c.includes("hair") || c.includes("skin"),
    url: `${SITE}/whatsapp-proof/Pooja-Sharma.jpeg`,
    line: "Pooja had the same hair-fall worry — her message a few weeks in:",
  },
  {
    test: (c) => c.includes("bloat") || c.includes("puffi"),
    url: `${SITE}/whatsapp-proof/Sruthi-Reddy.jpeg`,
    line: "Sruthi had the same bloating — here's what changed for her:",
  },
  {
    test: (c) => c.includes("energy") || c.includes("tired") || c.includes("exhaust"),
    url: `${SITE}/whatsapp-proof/Ritika-Deshmukh.jpeg`,
    line: "Ritika had the same exhaustion — her update:",
  },
  {
    test: (c) => c.includes("won't move") || c.includes("weight"),
    url: `${SITE}/${encodeURI("transformations/Namrata 5.png")}`,
    line: "Namrata was stuck exactly like this — 16 kg down in 90 days:",
  },
];
const DEFAULT_PROOF = {
  url: `${SITE}/#transformations-heading`,
  line: "A few real client transformations — this is what's possible:",
};

// She picks a bracket, not a number, so rank by intent: 3 = can fund the
// Rs20,000 outright. Lead score measures symptom severity — this is the column
// follow-up should actually be worked in order of.
function budgetRank(b: string): number {
  const t = (b || "").toLowerCase();
  // Quiz-funnel wording.
  if (t.includes("20,000 or more") || t.includes("20000 or more")) return 3;
  if (t.includes("10,000") && t.includes("20,000")) return 2;
  // Cal.com qualifying wording: "I can invest Rs 50,000 / 30,000 / 15,000".
  // 30k and 50k both clear the programme price; 15k sits under it, which is a
  // real objection to prepare for rather than a near-miss to round up.
  if (t.includes("50,000") || t.includes("50000") || t.includes("30,000") || t.includes("30000")) return 3;
  if (t.includes("15,000") || t.includes("15000")) return 2;
  if (t.includes("under")) return 1;
  return 0; // "I'd want to see the plan first" — undecided, not unable
}
function budgetShort(b: string): string {
  const r = budgetRank(b);
  return r === 3 ? "₹20k+" : r === 2 ? "₹10–20k" : r === 1 ? "<₹10k" : "Plan first";
}

function pickProof(l: Lead) {
  const c = l.challenge.toLowerCase();
  return PROOF_MAP.find((p) => p.test(c)) ?? DEFAULT_PROOF;
}

// ── single-message states (not booked / showed / no-show / already a client) ──
function buildMessage(l: Lead): { kind: string; text: string } | null {
  const first = firstName(l);
  // Money toward the programme — a marked sale, a won row, or any payment
  // above the old ₹299 fee (lib/admin-drafts) — means she is a client or
  // about to be one: no automated message. Since D6 every Cashfree payment is
  // a programme payment, so a ₹5,000 part payment on its own must not get
  // "pick a time for your free call" either.
  if (isProgrammePayer(l)) return null;

  // AN UNPAID WOMAN GETS THE SERVER'S FIRST-TOUCH DRAFT (lib/draft-message),
  // whatever her booking history says: it is written from her own quiz
  // answers and links her own page. The server leaves it empty only for
  // Paid = Y rows, which past the line above means ₹299 or less: an old
  // consult fee or a ₹1 test. Those rows, and the rare unpaid row the server
  // could not draft for, get the local drafts below.
  if (!l.paid && l.draftMessage) {
    return { kind: "Nudge", text: l.draftMessage };
  }

  // Her own booking link, or — when the row has no lead id, so the link would
  // open a lock screen — a request for a time he then books himself.
  const link = rebookUrl(l.leadId);
  const pick = (prompt: string) =>
    link
      ? `${prompt}: ${link}\n\n${MANUAL_OFFER}`
      : "Just reply here with a day and time that works for you — I'll schedule it myself from my end.";

  // No summary is promised: a written summary is not something he commits to
  // after every call (C10).
  if (l.showed === "Y")
    return {
      kind: "Follow-up",
      text: `Hi ${first}! Great speaking with you today. Any question at all — message me right here.${SIGN}`,
    };
  if (l.showed === "N")
    return {
      kind: "Rebook",
      text: `Hi ${first}, missed you at our call — no worries at all, life happens.\n\nYour free call is still yours. ${pick("Pick a new time in one tap")}${SIGN}`,
    };
  // Cancelled ≠ no-show: she actively called it off, so the message has to
  // remove any sense that she has lost her place.
  if (l.cancelled)
    return {
      kind: "Rebook",
      text: `Hi ${first}, I see your consultation call got cancelled — completely fine, things come up.\n\nYour free call is still open for you, nothing is lost. ${pick("Pick whichever new time suits you")}${SIGN}`,
    };
  if (l.booked) return null; // handled by the 3-step sequence below instead
  // Fallback only, for rows the server could not draft for, so there is
  // nothing personal to open with beyond her form's challenge line.
  return {
    kind: "Nudge",
    text: `Hi ${first}! This is Swapnil — I received your thyroid form and read your answers personally.\n\n${painLine(l)}\n\nThe next step is your free 60-min consultation call, where I decode exactly what's blocking you. ${pick("Pick a time here")}\n\nI take only a few calls a week, so grab a slot while there's space.${SIGN}`,
  };
}

// Used only on the "Today's Sessions" strip — a short, urgent, same-day nudge.
function buildTodayReminder(l: Lead): string {
  const first = firstName(l);
  const time = l.sessionDate.match(/\d{1,2}:\d{2} [AP]M/)?.[0] ?? fmtFull(l.sessionDate);
  return `Hi ${first}! Reminder — your thyroid consultation call is TODAY at ${time}. Your slot is reserved.${meetLine(l)}\n\nIf you have your thyroid reports, send them here before we start. See you soon!${SIGN}`;
}

// ── the 3-step warm-up sequence — shown for BOOKED leads whose call hasn't
// happened yet (not showed/no-show/closed). Each step is a separate WhatsApp
// send with its own job: secure the slot → get her invested → install belief.
type SeqStep = { key: "msg1" | "msg2" | "msg3"; label: string; text: string; sent: boolean };

function buildSequence(l: Lead): SeqStep[] {
  const first = firstName(l);
  const full = fmtFull(l.sessionDate);
  const dayOnly = full.split(" at ")[0];
  const proof = pickProof(l);

  return [
    {
      key: "msg1",
      label: "① Confirm",
      sent: l.msg1 !== "",
      text: `Hi ${first}! Confirming your private 1-on-1 thyroid consultation — ${full}.${meetLine(l)}\n\nPlease reply YES to lock your slot.\n\n${painLine(l)}${SIGN}`,
    },
    {
      key: "msg2",
      label: "② Reports",
      sent: l.msg2 !== "",
      text: `Hi ${first}! Looking forward to our session — ${full}.\n\n${REPORTS}\n\nEven a quick photo of your last report helps me prepare properly for you.${SIGN}`,
    },
    {
      key: "msg3",
      label: "③ Proof",
      sent: l.msg3 !== "",
      text: `Hi ${first}! One more thing before we speak:\n\n${proof.line}\n${proof.url}\n\nHer starting point looked a lot like yours. See you ${dayOnly}!${SIGN}`,
    },
  ];
}

function waHref(phone: string, text?: string): string {
  const p = phone.length === 10 ? "91" + phone : phone;
  return `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

const fmtDay = (d: Date) =>
  d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function riskOf(l: Lead): "high" | "med" | "low" {
  if (!l.phone || (l.commitment !== null && l.commitment <= 3)) return "high";
  if (l.commitment !== null && l.commitment <= 6) return "med";
  return "low";
}

function isToday(sessionDate: string): boolean {
  // "05 Aug 2026 3:00 PM"
  const m = sessionDate.match(/^(\d{1,2}) (\w{3}) (\d{4})/);
  if (!m) return false;
  const d = new Date(`${m[2]} ${m[1]}, ${m[3]}`);
  const now = new Date();
  return d.toDateString() === now.toDateString();
}

// ── tiny chart primitives ────────────────────────────────────────────────────

function useTooltip(t: Tokens) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const show = (e: React.MouseEvent, text: string) => {
    const host = (e.currentTarget as SVGElement).closest(".chart-card") as HTMLElement | null;
    const r = host?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text });
  };
  const hide = () => setTip(null);
  const node = tip ? (
    <div
      style={{
        position: "absolute",
        left: Math.min(tip.x + 10, 240),
        top: tip.y - 34,
        // An overlay, so it takes the deeper of the two lifts.
        background: t.card,
        border: `1px solid ${t.hairline}`,
        boxShadow: `0 2px 4px ${t.shadowSoft}, 0 18px 36px -16px ${t.shadow}`,
        color: t.ink1,
        fontSize: FS.xs,
        fontWeight: 600,
        lineHeight: 1.4,
        padding: "6px 10px",
        borderRadius: RADIUS.cell,
        pointerEvents: "none",
        whiteSpace: "nowrap",
        zIndex: 5,
      }}
    >
      {tip.text}
    </div>
  ) : null;
  return { show, hide, node };
}

function BarChart({ data, t }: { data: { label: string; value: number }[]; t: Tokens }) {
  const { show, hide, node } = useTooltip(t);
  const W = 320, H = 120, PAD = 4;
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - PAD * 2) / data.length;
  return (
    <div style={{ position: "relative" }}>
      {node}
      <svg viewBox={`0 0 ${W} ${H + 22}`} style={{ width: "100%", display: "block" }}>
        <line x1={PAD} x2={W - PAD} y1={H} y2={H} stroke={t.hairline} strokeWidth="1" />
        {data.map((d, i) => {
          const h = d.value === 0 ? 0 : Math.max(3, (d.value / max) * (H - 14));
          const x = PAD + i * bw;
          return (
            <g key={d.label}>
              <rect
                x={x + 1} y={H - h} width={Math.max(2, bw - 2)} height={h}
                rx={2} fill={t.teal}
                onMouseEnter={(e) => show(e, `${d.label}: ${d.value}`)}
                onMouseLeave={hide}
              />
              {d.value > 0 && d.value === max && (
                <text x={x + bw / 2} y={H - h - 4} textAnchor="middle" fontSize={FS.xs} fontWeight="600" fill={t.ink1}>
                  {d.value}
                </text>
              )}
              {(i === 0 || i === data.length - 1) && (
                <text x={i === 0 ? x + 1 : x + bw - 1} y={H + 17} textAnchor={i === 0 ? "start" : "end"} fontSize={FS.xs} fill={t.ink2}>
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * One teal for every step, on a recessed track — the same drawing as
 * Pipeline's funnel. The stage ramp was the obvious choice for a sequence, but
 * its two lightest steps sit near 1.3:1 on a card, so the first bars would
 * all but vanish; the labels already say which step is which.
 */
function Funnel({ stages, t }: { stages: { label: string; value: number }[]; t: Tokens }) {
  const { show, hide, node } = useTooltip(t);
  const max = Math.max(1, stages[0]?.value ?? 1);
  return (
    <div style={{ position: "relative", display: "grid", gap: SP[2] }}>
      {node}
      {stages.map((s) => {
        const pct = max ? Math.round((s.value / max) * 100) : 0;
        return (
          <div key={s.label} style={{ display: "grid", gridTemplateColumns: "76px 1fr 52px", gap: SP[2], alignItems: "center" }}>
            <span style={{ fontSize: FS.sm, color: t.ink2 }}>{s.label}</span>
            <svg viewBox="0 0 100 14" preserveAspectRatio="none" style={{ width: "100%", height: 18, display: "block" }}>
              <rect x="0" y="2" width="100" height="10" rx="3" fill={t.sunk} />
              <rect
                x="0" y="2" width={Math.max(s.value > 0 ? 3 : 0, pct)} height="10" rx="3"
                fill={t.teal}
                onMouseEnter={(e) => show(e, `${s.label}: ${s.value} (${pct}%)`)}
                onMouseLeave={hide}
              />
            </svg>
            <span style={{ fontSize: FS.base, fontWeight: 600, color: t.ink1, fontFamily: FONT.mono, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
              {s.value}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Donut({ parts, t }: { parts: { key: string; label: string; value: number; color: string }[]; t: Tokens }) {
  const { show, hide, node } = useTooltip(t);
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const R = 40, CX = 50, CY = 50, SW = 16;
  let acc = 0;
  const circ = 2 * Math.PI * R;
  return (
    <div style={{ position: "relative", display: "flex", alignItems: "center", gap: SP[4] }}>
      {node}
      <svg viewBox="0 0 100 100" style={{ width: 124, flexShrink: 0 }}>
        {parts.map((p) => {
          const frac = p.value / total;
          const dash = Math.max(0, frac * circ - 2); // 2px surface gap
          const el = (
            <circle
              key={p.key}
              cx={CX} cy={CY} r={R} fill="none"
              stroke={p.color} strokeWidth={SW}
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-acc * circ + circ / 4}
              onMouseEnter={(e) => show(e, `${p.label}: ${p.value} (${Math.round(frac * 100)}%)`)}
              onMouseLeave={hide}
            />
          );
          acc += frac;
          return el;
        })}
        <text x={CX} y={CY + 6} textAnchor="middle" fontSize="18" fontWeight="700" fontFamily={FONT.serif} fill={t.ink1}>
          {total}
        </text>
      </svg>
      <div style={{ display: "grid", gap: SP[2] }}>
        {parts.map((p) => (
          <div key={p.key} style={{ display: "flex", alignItems: "center", gap: SP[1], fontSize: FS.sm, color: t.ink2 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: p.color, flexShrink: 0 }} />
            {p.label}
            <span style={{ color: t.ink1, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function HBars({ data, color, suffix, t }: { data: { label: string; value: number; note?: string }[]; color: string; suffix?: string; t: Tokens }) {
  const { show, hide, node } = useTooltip(t);
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div style={{ position: "relative", display: "grid", gap: SP[2] }}>
      {node}
      {data.map((d) => (
        <div key={d.label} style={{ display: "grid", gridTemplateColumns: "minmax(72px,120px) 1fr auto", gap: SP[2], alignItems: "center" }}>
          <span style={{ fontSize: FS.sm, color: t.ink2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.label}</span>
          <svg viewBox="0 0 100 12" preserveAspectRatio="none" style={{ width: "100%", height: 16, display: "block" }}>
            <rect
              x="0" y="2" width={Math.max(3, (d.value / max) * 100)} height="8" rx="3" fill={color}
              onMouseEnter={(e) => show(e, `${d.label}: ${d.value}${suffix ?? ""}${d.note ? ` · ${d.note}` : ""}`)}
              onMouseLeave={hide}
            />
          </svg>
          <span style={{ fontSize: FS.sm, fontWeight: 600, color: t.ink1, fontVariantNumeric: "tabular-nums" }}>
            {d.value}{suffix ?? ""}{d.note ? <span style={{ color: t.ink2, fontWeight: 400 }}> · {d.note}</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

// Daily series (thin, neutral) + 7-day moving average (bold teal) on ONE
// axis — same unit, so no dual-axis sin. Direct label on the latest average.
// The daily line is ink3 at full strength: it used to be faded to 55%, which
// on a white card would take a 1px mark well under 3:1.
function TrendChart({ data, unit, t }: { data: { label: string; value: number | null }[]; unit: string; t: Tokens }) {
  const { show, hide, node } = useTooltip(t);
  const W = 320, H = 110, PADX = 6, PADY = 10;
  const vals = data.map((d) => d.value).filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length < 2) return <p style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>Not enough days with data yet</p>;
  const max = Math.max(...vals) * 1.1 || 1;
  const x = (i: number) => PADX + (i / Math.max(1, data.length - 1)) * (W - PADX * 2);
  const y = (v: number) => H - PADY - (v / max) * (H - PADY * 2);

  // 7-day trailing average over non-null values
  const avg: (number | null)[] = data.map((_, i) => {
    const win = data.slice(Math.max(0, i - 6), i + 1).map((d) => d.value).filter((v): v is number => v !== null);
    return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
  });
  const path = (series: (number | null)[]) => {
    let d = "", pen = false;
    series.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const lastAvgIdx = avg.map((v, i) => (v !== null ? i : -1)).filter((i) => i >= 0).pop() ?? -1;

  return (
    <div style={{ position: "relative" }}>
      {node}
      <svg viewBox={`0 0 ${W} ${H + 20}`} style={{ width: "100%", display: "block" }}>
        <line x1={PADX} x2={W - PADX} y1={H - PADY} y2={H - PADY} stroke={t.hairline} strokeWidth="1" />
        <path d={path(data.map((d) => d.value))} fill="none" stroke={t.ink3} strokeWidth="1" />
        <path d={path(avg)} fill="none" stroke={t.teal} strokeWidth="2" strokeLinecap="round" />
        {lastAvgIdx >= 0 && avg[lastAvgIdx] !== null && (
          <>
            <circle cx={x(lastAvgIdx)} cy={y(avg[lastAvgIdx] as number)} r="3" fill={t.teal} />
            <text
              x={Math.min(x(lastAvgIdx), W - 4)} y={Math.max(10, y(avg[lastAvgIdx] as number) - 7)}
              textAnchor="end" fontSize={FS.xs} fontWeight="700" fill={t.ink1}
            >
              {unit}{Math.round(avg[lastAvgIdx] as number).toLocaleString("en-IN")}
            </text>
          </>
        )}
        {data.map((d, i) => (
          <rect
            key={d.label + i} x={x(i) - 4} y={0} width={8} height={H} fill="transparent"
            onMouseEnter={(e) =>
              show(e, `${d.label}: ${d.value === null ? "no spend" : unit + Math.round(d.value).toLocaleString("en-IN")}${avg[i] !== null ? ` (7d avg ${unit}${Math.round(avg[i] as number).toLocaleString("en-IN")})` : ""}`)
            }
            onMouseLeave={hide}
          />
        ))}
        <text x={PADX} y={H + 16} fontSize={FS.xs} fill={t.ink2}>{data[0]?.label}</text>
        <text x={W - PADX} y={H + 16} textAnchor="end" fontSize={FS.xs} fill={t.ink2}>{data[data.length - 1]?.label}</text>
      </svg>
      <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[1] }}>
        thin line = daily (noisy at low volume) · <span style={{ color: t.teal, fontWeight: 600 }}>bold = 7-day average, judge this one</span>
      </p>
    </div>
  );
}

function CopyBtn({ text, t }: { text: string; t: Tokens }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } catch { /* clipboard unavailable */ }
      }}
      title="Copy message"
      className="desk-lift"
      style={{ background: t.card, border: `1px solid ${t.ink3}`, color: done ? t.teal : t.ink1, borderRadius: RADIUS.chip, minHeight: 40, padding: "0 16px", fontSize: FS.sm, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}
    >
      {done ? "✓ Copied" : "⧉ Copy"}
    </button>
  );
}

function MeetLinkEditor({
  lead,
  onSave,
  t,
}: {
  lead: Lead;
  onSave: (row: number, url: string) => void;
  t: Tokens;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(lead.meetLink);
  if (!editing) {
    // A missing link is carried by weight and a visible dashed edge, not by a
    // warning colour: amber is for figures where high is bad, and this is not one.
    return (
      <button
        onClick={() => { setVal(lead.meetLink); setEditing(true); }}
        title={lead.meetLink ? "Edit meet link" : "Paste the Google Meet / Zoom link from Cal.com"}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "transparent", border: `1px dashed ${lead.meetLink ? t.hairline : t.ink3}`, color: lead.meetLink ? t.ink2 : t.ink1, borderRadius: RADIUS.chip, minHeight: 40, padding: "0 16px", fontSize: FS.sm, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}
      >
        {lead.meetLink ? (
          <>
            <svg viewBox="0 0 16 16" width={FS.sm} height={FS.sm} aria-hidden="true" style={{ flex: "none" }}>
              <path d="M6.5 9.5l3-3 M7 4.5l1.2-1.2a2.6 2.6 0 013.7 3.7L10.7 8.2 M9 11.5l-1.2 1.2a2.6 2.6 0 01-3.7-3.7L5.3 7.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            link set
          </>
        ) : "+ meet link"}
      </button>
    );
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: SP[1] }}>
      <input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="meet.google.com/xxx-xxxx-xxx"
        autoFocus
        style={{ width: 190, minHeight: 40, boxSizing: "border-box", fontSize: FS.sm, background: t.card, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell, padding: "0 12px", color: t.ink1 }}
      />
      <button
        onClick={() => {
          const clean = val.trim();
          const withScheme = clean && !/^https?:\/\//.test(clean) ? `https://${clean}` : clean;
          onSave(lead.row, withScheme);
          setEditing(false);
        }}
        className="desk-lift"
        style={{ background: t.action, border: 0, color: t.onAction, borderRadius: RADIUS.chip, minHeight: 40, padding: "0 18px", fontSize: FS.sm, fontWeight: 600, cursor: "pointer", boxShadow: `0 6px 16px -8px ${t.shadow}` }}
      >
        Save
      </button>
    </span>
  );
}

function SequenceButtons({
  lead,
  onSend,
  t,
}: {
  lead: Lead;
  onSend: (row: number, step: "msg1" | "msg2" | "msg3") => void;
  t: Tokens;
}) {
  if (!lead.phone) return <span style={{ color: t.clay, fontSize: FS.sm, fontWeight: 600 }}>✕ no phone</span>;
  const steps = buildSequence(lead);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: SP[1] }}>
      {steps.map((s) => (
        <a
          key={s.key}
          href={waHref(lead.phone, s.text)}
          target="_blank"
          rel="noreferrer"
          onClick={() => { if (!s.sent) onSend(lead.row, s.key); }}
          title={`Opens WhatsApp with the ${s.label} message pre-typed — review, then send`}
          className="desk-lift"
          style={{
            display: "inline-flex", alignItems: "center", minHeight: 40, boxSizing: "border-box",
            fontSize: FS.sm, fontWeight: 600, textDecoration: "none", borderRadius: RADIUS.chip, padding: "0 14px", whiteSpace: "nowrap",
            color: s.sent ? t.teal : t.card,
            background: s.sent ? "transparent" : t.teal,
            border: `1px solid ${t.teal}`,
          }}
        >
          {s.sent ? `✓ ${s.label}` : s.label}
        </a>
      ))}
    </div>
  );
}

// ── page ─────────────────────────────────────────────────────────────────────

export default function AnalyticsDashboard({ dark = false }: { dark?: boolean }) {
  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;
  const [key, setKey] = useState<string | null>(null);
  const { pass: mediaPass, failed: mediaPassFailed } = useMediaPass(key ?? "");
  const [input, setInput] = useState("");
  const [authError, setAuthError] = useState("");
  const [sheetLeads, setLeads] = useState<Lead[] | null>(null);
  const [loadError, setLoadError] = useState("");
  // The range is SHARED with Today and Pipeline — one window, one set of
  // numbers. Business figures below come from lib/metrics via useMetrics.
  const [days, setDays] = useRange();
  const range = days === 0 ? "all" : String(days);
  const metrics = useMetrics(key, days);
  const m = metrics.data?.summary;
  // Whether she joined her call has ONE record, the Calls sheet (the tap on
  // Today). Each row's `showed` is filled from it here (lib/metrics
  // attendanceByRow); the dashboard feed sends that field blank.
  const attendanceByRow = metrics.data?.attendance?.byRow;
  const leads = useMemo(
    () => sheetLeads && sheetLeads.map((l) => ({ ...l, showed: attendanceByRow?.[l.row] ?? "" })),
    [sheetLeads, attendanceByRow],
  );
  // What each ad brought in the last 14 days (lib/metrics outcomesByAd), for
  // the per-ad verdict table, whose spend covers the same 14 days.
  const adOutcomes14 = metrics.data?.adOutcomes?.["14"];
  const hiddenAsTest = metrics.data?.hiddenAsTest;
  const [manualSpend, setManualSpend] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [calStatus, setCalStatus] = useState<{
    keySet: boolean; source: string; fetched: number; matched: number; cancelled: number; error: string; sample: string[];
  } | null>(null);
  const [adsData, setAdsData] = useState<{
    daily: { date: string; spend: number; impressions: number; linkClicks: number; cpm: number; frequency: number }[];
    ads: { adId: string; adName: string; spend: number; impressions: number; linkClicks: number; cpm: number; frequency: number }[];
    campaigns?: { campaignId: string; campaignName: string; spend: number }[];
    status: { tokenSet: boolean; tokenSource: string; ok: boolean; error: string };
    /** When the hourly refresh fetched these numbers — the page never calls Windsor. */
    asOf?: string | null;
  } | null>(null);
  const timer = useRef<number | null>(null);
  const adsTimer = useRef<number | null>(null);
  const [leadFilter, setLeadFilter] = useState("All");
  // WhatsApp inbox. Cloud API delivers replies to a webhook and nowhere else,
  // so without this every answer to our own messages is lost.
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [waStatus, setWaStatus] = useState<WaStatus | null>(null);
  // "See all the details": everything below the four questions. Remembered on this device.
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    // Read after mount: the server render has no localStorage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { if (localStorage.getItem(DETAILS_STORE) === "1") setDetailsOpen(true); } catch { /* ignore */ }
  }, []);
  const toggleDetails = useCallback(() => {
    setDetailsOpen((open) => {
      const next = !open;
      try { localStorage.setItem(DETAILS_STORE, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [openThread, setOpenThread] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const msgTimer = useRef<number | null>(null);
  // Queue items dismissed via "Done" — per day, survives refresh within the session
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("q_dismissed");
      if (raw) setDismissed(new Set(JSON.parse(raw) as string[]));
    } catch { /* ignore */ }
  }, []);
  const dismissQueueItem = (k: string) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(k);
      try { sessionStorage.setItem("q_dismissed", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  };

  useEffect(() => {
    const sync = () => setKey(readAdminKey() || null);
    sync();
    // A key entered on another tab of the panel unlocks this one too.
    window.addEventListener(ADMIN_KEY_EVENT, sync);
    try {
      const v = parseFloat(localStorage.getItem(SPEND_STORE) ?? "");
      if (Number.isFinite(v) && v > 0) setManualSpend(v);
    } catch { /* ignore */ }
    return () => window.removeEventListener(ADMIN_KEY_EVENT, sync);
  }, []);

  const load = useCallback(async (k: string) => {
    try {
      const res = await fetch("/api/admin/dashboard", { headers: { "x-admin-key": k } });
      if (res.status === 401) {
        clearAdminKey();
        setKey(null);
        setAuthError("Wrong passcode");
        return;
      }
      if (!res.ok) { setLoadError("Could not load data — retrying in 60s"); return; }
      const json = await res.json();
      markOwnerDevice();
      setLeads(json.leads ?? []);
      setCalStatus(json.calStatus ?? null);
      setLoadError("");
      setUpdatedAt(new Date());
    } catch {
      setLoadError("Network error — retrying in 60s");
    }
  }, []);

  useEffect(() => {
    if (!key) return;
    load(key);
    timer.current = window.setInterval(() => load(key), 60000);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [key, load]);

  // Ads data refreshes every 5 min (Meta insights lag hours anyway — no
  // point hammering the Marketing API every 60s like the sheet).
  const loadAds = useCallback(async (k: string) => {
    try {
      const res = await fetch("/api/admin/ads", { headers: { "x-admin-key": k } });
      if (res.ok) setAdsData(await res.json());
    } catch { /* header line just stays absent */ }
  }, []);
  useEffect(() => {
    if (!key) return;
    loadAds(key);
    adsTimer.current = window.setInterval(() => loadAds(key), 300000);
    return () => { if (adsTimer.current) window.clearInterval(adsTimer.current); };
  }, [key, loadAds]);

  // Polled rather than pushed: a 20s cycle is well inside the 24-hour reply
  // window and avoids standing up a socket for a handful of conversations.
  const loadMessages = useCallback(async (k: string) => {
    try {
      const res = await fetch("/api/admin/messages", { headers: { "x-admin-key": k } });
      if (res.ok) { const j = await res.json(); setThreads(j.threads ?? []); }
    } catch { /* inbox just stays as-is until the next poll */ }
  }, []);

  // Health of the WhatsApp chain. An empty inbox has two very different
  // causes — nobody has written to you, or the webhook was never connected and
  // every reply is being dropped — and they are indistinguishable without this.
  const loadWaStatus = useCallback(async (k: string) => {
    try {
      const res = await fetch("/api/admin/whatsapp-status", { headers: { "x-admin-key": k } });
      if (res.ok) setWaStatus((await res.json()) as WaStatus);
    } catch { /* diagnostics are optional — never break the dashboard */ }
  }, []);
  useEffect(() => { if (key) loadWaStatus(key); }, [key, loadWaStatus]);
  // Only while the details (where this inbox lives) are open: /inbox is the
  // everyday place for messages, and a closed panel needs no 20-second polling.
  useEffect(() => {
    if (!key || !detailsOpen) return;
    loadMessages(key);
    msgTimer.current = window.setInterval(() => loadMessages(key), 20000);
    return () => { if (msgTimer.current) window.clearInterval(msgTimer.current); };
  }, [key, detailsOpen, loadMessages]);

  const openConversation = useCallback(async (phone: string) => {
    setOpenThread(phone); setDraft(""); setSendError("");
    if (!key) return;
    // Optimistic: clear the badge immediately, let the server catch up.
    setThreads((prev) => prev?.map((t) => (t.phone === phone ? { ...t, unread: 0 } : t)) ?? prev);
    try {
      await fetch("/api/admin/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": key },
        body: JSON.stringify({ phone, markRead: true }),
      });
    } catch { /* badge will correct itself on the next poll */ }
  }, [key]);

  const sendReply = useCallback(async () => {
    if (!key || !openThread || !draft.trim() || sending) return;
    setSending(true); setSendError("");
    const text = draft.trim();
    try {
      const res = await fetch("/api/admin/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": key },
        body: JSON.stringify({ phone: openThread, text }),
      });
      const j = await res.json();
      if (!res.ok) { setSendError(j.error || "Could not send"); }
      else { setDraft(""); await loadMessages(key); }
    } catch {
      setSendError("Network error — not sent");
    } finally {
      setSending(false);
    }
  }, [key, openThread, draft, sending, loadMessages]);

  const submitKey = (e: React.FormEvent) => {
    e.preventDefault();
    const k = input.trim();
    if (!k) return;
    saveAdminKey(k);
    setAuthError("");
    setLeads(null);
    setKey(k);
  };

  // No "closed" here: a sale is entered in ONE place, her card on Today or
  // Pipeline ("Did she pay?"), where it carries the date she paid (DATA-01).
  // No attendance here either: whether she joined is marked in ONE place, her
  // card on Today ("Did she join?"), which writes the Calls sheet (OPS-03).
  type MarkField = "meetlink" | "msg1" | "msg2" | "msg3";

  const mark = async (row: number, field: MarkField, value: string) => {
    if (!key) return;
    // Optimistic update
    setLeads((prev) =>
      prev
        ? prev.map((l) => {
            if (l.row !== row) return l;
            if (field === "meetlink") return { ...l, meetLink: value };
            return { ...l, [field]: value }; // msg1 / msg2 / msg3
          })
        : prev,
    );
    // The row goes with who it belonged to when this screen read it; the
    // server compares before it writes (lib/mark-identity).
    const who = leads?.find((l) => l.row === row) ?? null;
    const res = await fetch("/api/admin/mark", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-key": key },
      body: JSON.stringify(markRequestBody(row, who, { field, value })),
    }).catch(() => null);
    if (res && res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (body.error === ROW_CHANGED_ERROR) setLoadError(ROW_CHANGED_WORDS);
    }
  };

  // Lead rows in range, for the CHARTS only (per day, source, ad, city).
  // His own test rows are out of every chart too.
  const inRange = useMemo(() => {
    if (!leads) return [];
    const cutoff = days === 0 ? 0 : Date.now() - days * dayMs;
    return leads.filter((l) => !l.isTest && new Date(l.ts).getTime() >= cutoff);
  }, [leads, days]);

  const agg = useMemo(() => {
    // The seven defined metrics come from lib/metrics, never from these rows.
    const total = m?.leads ?? 0;
    const booked = m?.booked ?? 0;
    const cancelled = m?.cancelled ?? 0;
    const showed = m?.attended ?? 0;
    const noshow = m?.noShow ?? 0;
    const closedN = m?.won ?? 0;
    const revenue = m?.revenue ?? 0;
    const scores = inRange.map((l) => l.score).filter((s): s is number => s !== null);
    const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

    // per-day bars
    const shown = Math.min(days, 30);
    const perDay: { label: string; value: number }[] = [];
    for (let i = shown - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * dayMs);
      const dayStr = d.toISOString().slice(0, 10);
      perDay.push({ label: fmtDay(d), value: inRange.filter((l) => l.ts.slice(0, 10) === dayStr).length });
    }

    // sources (fixed entity → color)
    const srcCount: Record<string, number> = { fb: 0, ig: 0, other: 0 };
    inRange.forEach((l) => {
      const k = l.source === "fb" || l.source === "ig" ? l.source : "other";
      srcCount[k]++;
    });

    // score buckets
    const buckets = [
      { label: "<50", value: scores.filter((s) => s < 50).length },
      { label: "50–64", value: scores.filter((s) => s >= 50 && s < 65).length },
      { label: "65–79", value: scores.filter((s) => s >= 65 && s < 80).length },
      { label: "80+", value: scores.filter((s) => s >= 80).length },
    ];

    // per-ad quality (the targeting lever)
    const byAd = new Map<string, { leads: number; scoreSum: number; scoreN: number; booked: number; showed: number }>();
    inRange.forEach((l) => {
      const id = l.adId || "unknown";
      const e = byAd.get(id) ?? { leads: 0, scoreSum: 0, scoreN: 0, booked: 0, showed: 0 };
      e.leads++;
      if (l.score !== null) { e.scoreSum += l.score; e.scoreN++; }
      if (l.booked) e.booked++;
      if (l.showed === "Y") e.showed++;
      byAd.set(id, e);
    });
    const ads = [...byAd.entries()]
      .map(([id, e]) => ({
        label: `…${id.slice(-5)}`,
        value: e.leads,
        note: `score ${e.scoreN ? Math.round(e.scoreSum / e.scoreN) : "–"} · ${e.booked} bkd`,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    // cities
    const cityMap = new Map<string, number>();
    inRange.forEach((l) => {
      const c = l.city.trim().toLowerCase();
      if (!c) return;
      const nice = c.split(/\s+/)[0].replace(/^./, (ch) => ch.toUpperCase());
      cityMap.set(nice, (cityMap.get(nice) ?? 0) + 1);
    });
    const cities = [...cityMap.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    const todaySessions = (leads ?? [])
      .filter((l) => l.booked && l.sessionDate && isToday(l.sessionDate))
      .sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));

    return { total, booked, cancelled, showed, noshow, closedN, revenue, avgScore, perDay, srcCount, buckets, ads, cities, todaySessions };
  }, [inRange, leads, days, m]);

  // ── Ad Performance: Meta spend joined with the sheet's lead quality ──
  const adPerf = useMemo(() => {
    if (!adsData || !adsData.status.ok || !leads) return null;
    const daily = adsData.daily;
    const leadsByDate = new Map<string, number>();
    const bookedByDate = new Map<string, number>();
    leads.forEach((l) => {
      const d = l.ts.slice(0, 10);
      leadsByDate.set(d, (leadsByDate.get(d) ?? 0) + 1);
      if (l.booked) bookedByDate.set(d, (bookedByDate.get(d) ?? 0) + 1);
    });

    // CPL per day: spend ÷ leads from OUR sheet (first-party truth, not
    // Meta's attributed count). null when no spend that day.
    const cplSeries = daily.map((d) => {
      const n = leadsByDate.get(d.date) ?? 0;
      return {
        label: new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
        value: d.spend > 0 ? (n > 0 ? d.spend / n : d.spend) : null, // spend with 0 leads = CPL is "all of it"
      };
    });

    const sum = (rows: typeof daily, f: (r: (typeof daily)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
    const last7 = daily.slice(-7);
    const prev7 = daily.slice(-14, -7);
    const window7 = (rows: typeof daily) => {
      const spend = sum(rows, (r) => r.spend);
      const imps = sum(rows, (r) => r.impressions);
      const clicks = sum(rows, (r) => r.linkClicks);
      const dates = new Set(rows.map((r) => r.date));
      let nLeads = 0, nBooked = 0;
      dates.forEach((dt) => { nLeads += leadsByDate.get(dt) ?? 0; nBooked += bookedByDate.get(dt) ?? 0; });
      return {
        spend,
        cpl: nLeads > 0 ? spend / nLeads : null,
        cpb: nBooked > 0 ? spend / nBooked : null,
        ctr: imps > 0 ? (clicks / imps) * 100 : null,
        cpm: imps > 0 ? (spend / imps) * 1000 : null,
      };
    };
    const cur = window7(last7);
    const prev = window7(prev7);

    // Per-ad decision table: Meta delivery beside what the ad brought in the
    // same 14 days. Leads, bookings, held calls and the verdict are
    // lib/ad-outcomes judgeAd over the metrics reply's adOutcomes (lib/metrics,
    // lib/ad-verdict): this screen prints them and decides nothing. Only the
    // average quiz score still comes from the lead feed, matched to the ad the
    // same way (its id, or its name).
    const scoreByAd = new Map<string, { scoreSum: number; scoreN: number }>();
    leads.forEach((l) => {
      if (!l.adId || l.score === null) return;
      const e = scoreByAd.get(l.adId) ?? { scoreSum: 0, scoreN: 0 };
      e.scoreSum += l.score;
      e.scoreN++;
      scoreByAd.set(l.adId, e);
    });
    // SCALE is the one verdict that moves money forward (teal); KILL is the
    // one where calls should have come and didn't (clay). WATCH and LEARNING
    // are judgements, not alarms — neutral, told apart by weight.
    const verdictColor = { SCALE: t.teal, KILL: t.clay, WATCH: t.ink1, LEARNING: t.ink2 } as const;
    const adRows = adsData.ads.map((a) => {
      // Until the metrics reply is in there is nothing to judge an ad on.
      const j = adOutcomes14 ? judgeAd(a, adOutcomes14) : null;
      let scoreSum = 0, scoreN = 0;
      scoreByAd.forEach((e, key) => { if (namesAd(key, a)) { scoreSum += e.scoreSum; scoreN += e.scoreN; } });
      return {
        ...a,
        ctr: j?.ctr ?? 0,
        cpl: j?.costPerLead ?? null,
        cpb: j?.costPerBooking ?? null,
        leads: j ? j.leads : null,
        avgScore: scoreN ? Math.round(scoreSum / scoreN) : null,
        booked: j ? j.booked : null,
        held: j ? j.held : null,
        verdict: j ? { label: j.verdict.label, color: verdictColor[j.verdict.label], why: j.verdict.why } : { label: "–", color: t.ink2, why: "" },
      };
    });

    return { cplSeries, cur, prev, adRows };
  }, [adsData, leads, adOutcomes14, t]);

  // ── Operator layer: action queue, speed-to-touch, money, insights ──
  const ops = useMemo(() => {
    if (!leads) return null;
    const now = Date.now();

    // The ONE needs-action list (lib/journey, via /api/admin/metrics) — the same
    // items and the same count Pipeline and Today show. Each item is matched to
    // her sheet row here only to write the WhatsApp draft. It used to be this
    // tab's own queue, capped at eight.
    const DRAFT: Record<string, string> = {
      first_message: "Nudge", hot_abandon: "Nudge", paid_not_booked: "Nudge",
      rebook_cancelled: "Rebook", rebook_no_show: "Rebook",
      send_price: "Follow-up", follow_up: "Follow-up", agreed_unpaid: "Follow-up",
      mark_call: "",
    };
    const byRow = new Map(leads.map((l) => [l.row, l]));
    const queue = (metrics.data?.journey.needsAction.items ?? []).map((item: ActionItem) => ({
      item,
      lead: item.leadRow !== null ? byRow.get(item.leadRow) ?? null : null,
      kind: DRAFT[item.kind] ?? "",
      label: item.label,
      urgent: item.overdue,
      waitMin: item.waitMin,
      tone: item.tone,
    }));

    // Speed to first touch — only leads whose msg1 stored a real timestamp
    const touches = leads
      .map((l) => {
        if (!l.msg1 || l.msg1 === "Y") return null;
        const mins = (new Date(l.msg1).getTime() - new Date(l.ts).getTime()) / 60000;
        return Number.isFinite(mins) && mins >= 0 && mins < 7 * 1440 ? mins : null;
      })
      .filter((v): v is number => v !== null);
    const avgTouchMin = touches.length ? Math.round(touches.reduce((a, b) => a + b, 0) / touches.length) : null;

    // Money — revenue over the selected range; spend matched to the same days.
    //
    // PROGRAMME MONEY IS THE ONLY REVENUE. The consultation is free since D1
    // (28-Nov-2026); payments of ₹299 or less — the old consult fee, and ₹1
    // test payments, which can still arrive — keep their own line, marked
    // "not revenue", so historic rows still show where they went and never
    // fold into the programme figure or the ROAS.
    const cutoff = days === 0 ? 0 : now - days * dayMs;
    const spendDays = (adsData?.daily ?? [])
      .filter((d) => new Date(d.date + "T00:00:00").getTime() >= cutoff && d.spend > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    const feedSpend = spendDays.reduce((s, d) => s + d.spend, 0);

    // ALIGN THE TWO WINDOWS OR THE RATIO IS A LIE. The range picker selects
    // days of LEADS, but the ads only started on 4 Aug — so a 14-day view was
    // dividing two weeks of revenue by eleven days of spend and calling the
    // result return on ad spend. Revenue is therefore counted from the first
    // day money was actually spent, never earlier, so both halves of the
    // fraction describe the same days.
    const moneyWindowLabel = spendDays.length
      ? `${new Date(spendDays[0].date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – today`
      : range === "all" ? "all time" : `last ${range} days`;
    // A hand-entered figure only stands in when Meta returns nothing; the live
    // feed always wins, so a fixed token silently corrects a stale number.
    const spendIsManual = feedSpend <= 0 && (manualSpend ?? 0) > 0;
    const spendInRange = feedSpend > 0 ? feedSpend : manualSpend ?? 0;

    // MONEY COMES FROM lib/metrics. This block used to price every paid row at
    // ₹299 (23 of them had paid ₹1), call anything above ₹299 "unmarked extra"
    // and add all three into one revenue figure. The owner's rules (14-Sep):
    // revenue is programme money only, payments of ₹299 or less (consultFees:
    // old fees and tests) are their own line, and ₹300-14,999 payments are
    // reported but are neither. Spend stays here: it is an ads figure, not a
    // business metric.
    const consultRevenue = m?.consultFees.amount ?? 0;
    const programRevenue = m?.revenue ?? 0;
    const unmarkedExtra = m?.otherPayments.amount ?? 0;
    const revenue = programRevenue;
    const clients = (m?.wins ?? []).map((w) => ({ name: w.name, amount: w.amount }));
    const consultCount = m?.consultFees.count ?? 0;
    // Booked calls are what the ads optimise for (Schedule), so the first cost
    // tile is spend per booked call — lib/metrics' `booked`, the same count as
    // the Booked figure. It used to divide by ₹299 payers, which reads "–" and
    // "0 booked" now that the call is free, however many calls were booked.
    const bookedCalls = m?.booked ?? 0;

    const roas = spendInRange > 0 ? revenue / spendInRange : null;
    const netProfit = revenue - spendInRange;
    const costPerBookedCall = bookedCalls > 0 && spendInRange > 0 ? spendInRange / bookedCalls : null;
    const costPerClient = (m?.won ?? 0) > 0 && spendInRange > 0 ? spendInRange / (m?.won ?? 1) : null;
    const avgClientValue = (m?.won ?? 0) > 0 ? programRevenue / (m?.won ?? 1) : null;
    const campaignsLive = (adsData?.campaigns ?? []).length;

    // Pipeline forecast: calls still ahead × close rate × average ticket, all
    // from lib/metrics (close rate over the whole history, so a short window
    // cannot swing it on one sale).
    const upcoming = m?.scheduledAhead ?? 0;
    const at = metrics.data?.allTime;
    const closeRate = at && at.attended >= 3 ? at.won / at.attended : null;
    const avgTicket = at && at.won >= 1 ? at.revenue / at.won : null;
    const pipeline = closeRate !== null && avgTicket !== null ? Math.round(upcoming * closeRate * avgTicket) : null;

    // Arrivals by weekday (IST) — works from day one
    const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const dowCounts = new Array(7).fill(0);
    inRange.forEach((l) => {
      const ist = new Date(new Date(l.ts).getTime() + 5.5 * 3600000);
      dowCounts[ist.getUTCDay()]++;
    });
    const arrivals = DOW.map((label, i) => ({ label, value: dowCounts[i] }));

    // Insights (gated until enough marked outcomes exist to be honest)
    const outcomes = leads.filter((l) => l.showed === "Y" || l.showed === "N").length;
    const INSIGHT_MIN = 10;
    let insights: { label: string; value: number; note?: string }[] | null = null;
    if (outcomes >= INSIGHT_MIN) {
      const bands: [string, (s: number) => boolean][] = [
        ["80+", (s) => s >= 80],
        ["65-79", (s) => s >= 65 && s < 80],
        ["50-64", (s) => s >= 50 && s < 65],
        ["<50", (s) => s < 50],
      ];
      insights = bands.map(([label, test]) => {
        const band = leads.filter((l) => l.score !== null && test(l.score) && (l.showed === "Y" || l.showed === "N"));
        const showedN = band.filter((l) => l.showed === "Y").length;
        const closedN = band.filter((l) => (l.closedAmt ?? 0) > 0).length;
        return {
          label,
          value: band.length ? Math.round((showedN / band.length) * 100) : 0,
          note: `${showedN}/${band.length} showed · ${closedN} closed`,
        };
      });
    }

    // Month-to-date revenue + linear on-pace projection. Revenue from
    // lib/metrics; only the projection's arithmetic stays here.
    const istNowD = new Date(now + 5.5 * 3600000);
    const monthRevenue = metrics.data?.month.revenue ?? 0;
    const daysInMonth = new Date(istNowD.getUTCFullYear(), istNowD.getUTCMonth() + 1, 0).getDate();
    const onPace = istNowD.getUTCDate() >= 3 && monthRevenue > 0
      ? Math.round((monthRevenue / istNowD.getUTCDate()) * daysInMonth)
      : null;

    // Stage conversion caption, from lib/metrics.
    const pctOf = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 100));
    const stageRates = {
      lb: pctOf(m?.leadToBooked),
      bs: pctOf(m?.showUpRate),
      sc: m && m.attended > 0 ? Math.round((m.won / m.attended) * 100) : null,
    };

    // Arrivals auto-insight: top-2 weekdays' share (design port)
    const totalArrivals = arrivals.reduce((s, a) => s + a.value, 0);
    const top2 = [...arrivals].sort((a, b) => b.value - a.value).slice(0, 2).filter((a) => a.value > 0);
    const arrivalsInsight =
      totalArrivals >= 10 && top2.length === 2
        ? `${top2[0].label} + ${top2[1].label} bring ${Math.round(((top2[0].value + top2[1].value) / totalArrivals) * 100)}% of leads — weight budget toward them`
        : null;

    return {
      queue, avgTouchMin, revenue, spendInRange, roas, upcoming, pipeline,
      closeRate, avgTicket, arrivals, arrivalsInsight, outcomes, INSIGHT_MIN, insights,
      monthRevenue, onPace, stageRates,
      consultRevenue, programRevenue, unmarkedExtra, netProfit, costPerBookedCall, bookedCalls, costPerClient,
      avgClientValue, consultCount, clients, clientCount: m?.won ?? 0,
      campaignsLive, spendIsManual, moneyWindowLabel,
    };
  }, [leads, inRange, days, adsData, manualSpend, m, metrics.data, range]);

  const queueMessage = (item: { lead: Lead; kind: string }): { text: string; step: "msg1" | "msg2" | "msg3" | null } => {
    const seq = buildSequence(item.lead);
    if (item.kind === "Confirm") return { text: seq[0].text, step: "msg1" };
    if (item.kind === "Reports") return { text: seq[1].text, step: "msg2" };
    if (item.kind === "Proof") return { text: seq[2].text, step: "msg3" };
    const msg = buildMessage(item.lead);
    // Nudge for a not-booked lead is their first touch — record it on msg1.
    return { text: msg?.text ?? "", step: item.kind === "Nudge" ? "msg1" : null };
  };

  // The Automation question's inputs, read from what this tab already loads.
  const overviewHealth: OverviewHealth = {
    sending: waStatus ? waStatus.sending : null,
    receiving: waStatus ? waStatus.receiving : null,
    lastOutboundAt: waStatus?.inbox.lastOutboundAt ?? "",
    lastInboundAt: waStatus?.inbox.lastInboundAt ?? "",
    calError: calStatus?.error ? String(calStatus.error) : "",
    adsError: adsData ? (!adsData.status.ok || adsData.status.error ? String(adsData.status.error || "Ads data could not be read") : "") : "",
  };

  // ── auth gate ──
  if (!key) {
    return (
      <main style={{ minHeight: "100vh", background: t.paper, color: t.ink1, fontFamily: FONT.sans, display: "grid", placeItems: "center", padding: 20 }}>
        <form onSubmit={submitKey} className="desk-rise" style={{ width: "min(92vw, 380px)", background: t.card, border: `1px solid ${t.hairline}`, boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, borderRadius: RADIUS.card, padding: 32, textAlign: "center" }}>
          <p style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1, marginBottom: SP[4] }}>Private Dashboard</p>
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Passcode"
            autoFocus
            style={{ width: "100%", boxSizing: "border-box", minHeight: 48, background: t.card, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell, padding: "0 16px", color: t.ink1, fontSize: FS.md, textAlign: "center" }}
          />
          {authError && <p style={{ color: t.clay, fontSize: FS.sm, fontWeight: 600, marginTop: SP[2] }}>✕ {authError}</p>}
          <button type="submit" className="desk-lift" style={{ marginTop: SP[3], width: "100%", minHeight: 48, background: t.action, border: 0, borderRadius: RADIUS.chip, padding: "0 18px", color: t.onAction, fontWeight: 600, fontSize: FS.base, cursor: "pointer", boxShadow: `0 6px 16px -8px ${t.shadow}` }}>
            Open
          </button>
        </form>
      </main>
    );
  }

  // Cards are the system's: white on cream, a hairline and a soft wine-tinted
  // lift. Text inside is ink1/ink2 only — ink3 never carries words here.
  const lift = `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`;
  const card: React.CSSProperties = { background: t.card, border: `1px solid ${t.hairline}`, boxShadow: lift, borderRadius: RADIUS.card, padding: 24, position: "relative" };
  // A section of the weekly report: Poppins, the size of a heading.
  const sectionTitle: React.CSSProperties = { fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1, marginBottom: SP[4] };
  // A chart's own heading, one step down.
  const chartTitle: React.CSSProperties = { fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1, marginBottom: SP[3] };
  // The label over a figure.
  const cardTitle: React.CSSProperties = { fontSize: FS.sm, fontWeight: 500, lineHeight: 1.4, color: t.ink2, marginBottom: SP[1] };
  // A big figure.
  const figure: React.CSSProperties = { fontFamily: FONT.serif, fontSize: FS.x3, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1, color: t.ink1, fontVariantNumeric: "tabular-nums" };
  // Space between the report's sections.
  const GAP_SECTION = 40;
  const SRC = srcColors(t);
  const TONE_TEXT = toneText(t);
  const TONE_EDGE = toneEdge(t);
  // A row inside a card: recessed sand, never a second card.
  const row: React.CSSProperties = { background: t.sunk, borderRadius: RADIUS.cell };
  // The thing to do now on a row: the /decode red pill.
  const action: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 40, boxSizing: "border-box",
    fontWeight: 600, fontSize: FS.sm, color: t.onAction, background: t.action, borderRadius: RADIUS.chip, padding: "0 18px",
    textDecoration: "none", whiteSpace: "nowrap", boxShadow: `0 6px 16px -8px ${t.shadow}`,
  };

  return (
    <main style={{ minHeight: "100vh", background: t.paper, color: t.ink1, fontFamily: FONT.sans, lineHeight: 1.5, padding: "32px clamp(14px, 4vw, 32px) 80px" }}>
      <div style={{ maxWidth: 1200, margin: "0 auto" }}>

        {/* header */}
        <header className="desk-rise desk-rise-1" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: SP[4], flexWrap: "wrap", marginBottom: GAP_SECTION }}>
          <div style={{ display: "grid", gap: SP[1], minWidth: 0 }}>
            <p style={{ fontSize: FS.sm, fontWeight: 500, color: t.ink2 }}>
              {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </p>
            <h1 style={{ fontSize: FS.x3, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.2, fontFamily: FONT.serif, color: t.ink1 }}>
              {(() => { const h = new Date().getHours(); return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening"; })()}, Swapnil
              {ops && ops.monthRevenue > 0 && (
                <span style={{ display: "inline-block", marginLeft: SP[3], verticalAlign: "middle", fontSize: FS.sm, fontWeight: 600, letterSpacing: "normal", lineHeight: 1.4, fontFamily: FONT.sans, color: t.won, border: `1px solid ${t.hairline}`, background: t.card, boxShadow: lift, borderRadius: RADIUS.chip, padding: "8px 16px", whiteSpace: "nowrap" }}>
                  ● ₹{ops.monthRevenue.toLocaleString("en-IN")} collected this month
                </span>
              )}
            </h1>
            <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[1] }}>
              {updatedAt ? `Live · updated ${updatedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : "Loading…"}
              {loadError && <span style={{ color: t.clay }}> · ⚠ {loadError}</span>}
            </p>
            {/* A healthy sync is quiet; only a failed one takes colour. Shown with
                the details; the Automation question above says the same in one word. */}
            {detailsOpen && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: SP[1], marginTop: SP[1] }}>
            {calStatus && (
              <p style={{ fontSize: FS.xs, lineHeight: 1.45, color: calStatus.error ? t.clay : t.ink2, background: calStatus.error ? t.clayTint : t.sunk, borderRadius: RADIUS.chip, padding: "6px 14px", maxWidth: "100%" }}>
                Cal sync:{" "}
                {calStatus.error
                  ? `⚠ ${calStatus.error}`
                  : calStatus.matched > 0 || calStatus.cancelled > 0
                  ? `✓ ${calStatus.matched} matched · ${calStatus.cancelled} cancelled (${calStatus.source}, ${calStatus.fetched} bookings)`
                  : `no upcoming bookings found (${calStatus.source})`}
                {calStatus.error && calStatus.sample.length > 0 && (
                  <span style={{ color: t.ink2 }}> · fields: {calStatus.sample.join(", ")}</span>
                )}
              </p>
            )}
            {/* What the test rule leaves out of every number, so a real woman
                caught by it can be seen. The count and each line come from
                lib/metrics (hiddenAsTestOf); nothing is decided here. */}
            {hiddenAsTest && (() => {
              const total = hiddenAsTest.leads + hiddenAsTest.bookings;
              if (total === 0) return <p style={{ fontSize: FS.xs, lineHeight: 1.45, color: t.ink2, background: t.sunk, borderRadius: RADIUS.chip, padding: "6px 14px" }}>Hidden as test: 0</p>;
              const unlisted = total - hiddenAsTest.rows.length;
              return (
                <details style={{ fontSize: FS.xs, lineHeight: 1.45, color: t.ink2 }}>
                  <summary style={{ cursor: "pointer", background: t.sunk, borderRadius: RADIUS.chip, padding: "6px 14px" }}>Hidden as test: {total}</summary>
                  <div style={{ ...row, marginTop: SP[1], padding: "12px 14px", maxWidth: 480, maxHeight: 280, overflowY: "auto" }}>
                    <p style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink1, marginBottom: SP[1] }}>
                      These rows are left out of every number. If one is a real woman, tell Claude Code which rule caught her.
                    </p>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: SP[0], fontSize: FS.sm }}>
                      {hiddenAsTest.rows.map((h, i) => (
                        <li key={`${h.kind}-${h.row ?? i}-${i}`}>
                          {h.row !== null ? `Row ${h.row}` : "Booking"} · {h.firstName || "(no name)"} · {h.why}
                        </li>
                      ))}
                      {unlisted > 0 && <li>{unlisted} more bookings · your own identity · removed when Cal.com is read</li>}
                    </ul>
                  </div>
                </details>
              );
            })()}
            {adsData && (
              <p style={{ fontSize: FS.xs, lineHeight: 1.45, color: adsData.status.ok && !adsData.status.error ? t.ink2 : t.clay, background: adsData.status.ok && !adsData.status.error ? t.sunk : t.clayTint, borderRadius: RADIUS.chip, padding: "6px 14px", maxWidth: "100%" }}>
                Ads data:{" "}
                {adsData.status.ok
                  ? adsData.status.error
                    ? `⚠ ${adsData.asOf ? `as of ${new Date(adsData.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })} — ` : ""}${adsData.status.error}`
                    : `✓ ${adsData.asOf ? `as of ${new Date(adsData.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}` : "cached"} (${adsData.status.tokenSource}, refreshed hourly)`
                  : `⚠ ${adsData.status.error}`}
              </p>
            )}
            </div>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: SP[0], padding: SP[0], background: t.sunk, borderRadius: RADIUS.chip }}>
            {RANGE_CHOICES.map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                // The selected range is ink, as on Pipeline: a choice, not progress.
                style={{
                  minHeight: 40, padding: "0 18px", borderRadius: RADIUS.chip, fontSize: FS.sm, fontWeight: 600, cursor: "pointer",
                  background: days === d ? t.ink1 : "transparent",
                  color: days === d ? t.card : t.ink2,
                  border: `1px solid ${days === d ? t.ink1 : "transparent"}`,
                  boxShadow: days === d ? `0 6px 16px -8px ${t.shadow}` : "none",
                }}
              >
                {rangeLabel(d)}
              </button>
            ))}
          </div>
        </header>

        {leads === null ? (
          <p style={{ color: t.ink2, fontSize: FS.md, padding: SP[6], textAlign: "center" }}>Loading your leads…</p>
        ) : (
          <>
            <div style={{ marginBottom: detailsOpen ? GAP_SECTION : 0 }}>
              <AnalyticsOverview
                t={t}
                adminKey={key}
                days={days}
                rangeText={days === 0 ? "All time" : `Last ${days} days`}
                counts={m ? { leads: m.leads, booked: m.booked, attended: m.attended, won: m.won } : null}
                money={ops ? {
                  spend: ops.spendInRange, spendIsManual: ops.spendIsManual, revenue: ops.revenue, roas: ops.roas,
                  pipeline: ops.pipeline, costPerBookedCall: ops.costPerBookedCall, windowLabel: ops.moneyWindowLabel,
                } : null}
                ads={adPerf ? adPerf.adRows.map((a): OverviewAd => ({ name: a.adName || `…${a.adId.slice(-5)}`, verdict: a.verdict.label, why: a.verdict.why })) : null}
                health={overviewHealth}
                detailsOpen={detailsOpen}
                onToggleDetails={toggleDetails}
              />
            </div>
            {detailsOpen && (
            <div className="desk-rise">
            {/* ── ACTION QUEUE: the one needs-action list (lib/journey) ── */}
            {ops && ops.queue.length > 0 && (() => {
              // "Done" hides a row on this device only. The count stays the shared
              // one, so this tab can never disagree with Pipeline or Today; the
              // item leaves every list once she is messaged or her call is marked.
              const dKeyOf = (q: (typeof ops.queue)[number]) => `${q.item.personId}-${q.item.kind}-${q.item.since}`;
              const visible = ops.queue.filter((q) => !dismissed.has(dKeyOf(q)));
              const hidden = ops.queue.length - visible.length;
              const overdue = ops.queue.filter((q) => q.urgent).length;
              // The card keeps its hairline even when something is overdue: the
              // count says so in clay, and so does each overdue row. Outlining
              // the whole card every morning is the scolding the system avoids.
              // Avg first touch is a figure where high is bad, so past 15 min
              // it is amber; under it, it is as quiet as the rest of the title.
              return (
              <div className="desk-rise desk-rise-2" style={{ ...card, marginBottom: GAP_SECTION }}>
                <p style={sectionTitle}>
                  Needs Action Now · {ops.queue.length}
                  {overdue > 0 ? <span style={{ color: t.clay }}> · {overdue} overdue (over 6 hr)</span> : null}
                  {hidden > 0 ? <span style={{ color: t.ink2, fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, letterSpacing: 0 }}> · {hidden} hidden on this device</span> : null}
                  {ops.avgTouchMin !== null && (
                    <span style={{ float: "right", fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, letterSpacing: 0, lineHeight: 2, color: ops.avgTouchMin <= 15 ? t.ink2 : t.amber }}>
                      avg first touch: {ops.avgTouchMin < 60 ? `${ops.avgTouchMin} min` : `${(ops.avgTouchMin / 60).toFixed(1)} hr`}
                    </span>
                  )}
                </p>
                <div style={{ display: "grid", gap: SP[1] }}>
                  {visible.map((q) => {
                    const m = q.lead && q.kind ? queueMessage({ lead: q.lead, kind: q.kind }) : { text: "", step: null };
                    const dKey = dKeyOf(q);
                    const phone = q.lead?.phone || q.item.phone;
                    return (
                      // Colour is AGE, one rule for every row: under 1 hr neutral,
                      // 1-6 hr amber, over 6 hr clay (lib/journey) — as on Pipeline.
                      <div key={dKey} style={{ ...row, display: "flex", alignItems: "center", gap: SP[2], flexWrap: "wrap", minHeight: 56, boxSizing: "border-box", padding: "8px 12px 8px 16px" }}>
                        {/* Age as a leading dot, not an edge: no dot under 1 hr. */}
                        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: RADIUS.chip, background: TONE_EDGE[q.tone], flex: "none" }} />
                        <span style={{ fontSize: FS.sm, fontWeight: 700, color: TONE_TEXT[q.tone], fontVariantNumeric: "tabular-nums", minWidth: 52 }}>
                          {waitLabel(q.waitMin)}
                        </span>
                        <span style={{ fontSize: FS.xs, fontWeight: 700, letterSpacing: "0.04em", lineHeight: 1.4, color: q.urgent ? t.clay : t.ink2, background: q.urgent ? t.clayTint : t.card, borderRadius: RADIUS.chip, padding: "3px 10px" }}>
                          {q.urgent ? "OVERDUE" : "TO DO"}
                        </span>
                        <span style={{ fontWeight: 600, fontSize: FS.md, color: t.ink1 }}>{q.item.name || q.lead?.name || "(no name)"}</span>
                        <span style={{ fontSize: FS.base, color: q.urgent ? t.ink1 : t.ink2 }}>{q.label}</span>
                        <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: SP[1] }}>
                          {q.item.kind === "mark_call" ? (
                            <a href="#today" className="desk-lift" style={action}>
                              Mark on Today
                            </a>
                          ) : phone && m.text ? (
                            <a
                              href={waHref(phone, m.text)}
                              target="_blank" rel="noreferrer"
                              onClick={() => { if (m.step && q.lead) mark(q.lead.row, m.step, new Date().toISOString()); }}
                              className="desk-lift"
                              style={action}
                            >
                              WA · {q.kind}
                            </a>
                          ) : phone ? (
                            <a href={`https://wa.me/91${String(phone).replace(/\D/g, "").slice(-10)}`} target="_blank" rel="noreferrer"
                              className="desk-lift" style={action}>
                              WhatsApp
                            </a>
                          ) : m.text ? (
                            <CopyBtn t={t} text={m.text} />
                          ) : null}
                          <button
                            onClick={() => dismissQueueItem(dKey)}
                            title="Handled outside WhatsApp — hide it here. It stays counted until her state changes."
                            className="desk-lift"
                            style={{ minHeight: 40, fontSize: FS.sm, fontWeight: 600, color: t.ink1, background: t.card, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.chip, padding: "0 18px", cursor: "pointer" }}
                          >
                            Hide
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })()}

            {/* stat tiles */}
            <div className="desk-rise desk-rise-3" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: SP[4], marginBottom: SP[4] }}>
              {[
                { label: "Leads", v: String(agg.total), sub: `last ${range === "all" ? "all time" : range + " days"}` },
                // Cancellations are called out here rather than silently removed:
                // "6 of 43" hides the fact that 2 of them walked away.
                { label: "Booked", v: agg.total ? `${Math.round((agg.booked / agg.total) * 100)}%` : "–", sub: agg.cancelled > 0 ? `${agg.booked} live · ${agg.cancelled} cancelled` : `${agg.booked} of ${agg.total}` },
                { label: "Showed", v: agg.showed + agg.noshow > 0 ? `${Math.round((agg.showed / (agg.showed + agg.noshow)) * 100)}%` : "–", sub: agg.showed + agg.noshow > 0 ? `${agg.showed} showed · ${agg.noshow} no-show` : "mark calls on Today" },
                { label: "Closed", v: String(agg.closedN), sub: agg.revenue > 0 ? `₹${agg.revenue.toLocaleString("en-IN")}` : "mark wins below" },
                { label: "Avg Score", v: agg.avgScore ? String(agg.avgScore) : "–", sub: "lead quality /100" },
              ].map((tile) => (
                <div key={tile.label} style={card}>
                  <p style={cardTitle}>{tile.label}</p>
                  <p style={figure}>{tile.v}</p>
                  <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[1] }}>{tile.sub}</p>
                </div>
              ))}
            </div>

            {/* ── money row: revenue, ROAS, pipeline ── */}
            {ops && (
              <div className="desk-rise desk-rise-4" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: SP[4], marginBottom: GAP_SECTION }}>
                <div style={card}>
                  <p style={cardTitle}>Revenue</p>
                  <p style={{ ...figure, color: ops.revenue > 0 ? t.won : t.ink1 }}>
                    {ops.revenue > 0 ? `₹${ops.revenue.toLocaleString("en-IN")}` : "₹0"}
                  </p>
                  <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[1] }}>
                    {ops.onPace !== null ? `on pace for ₹${ops.onPace.toLocaleString("en-IN")} this month` : "closed wins in range"}
                  </p>
                </div>
                <div style={card}>
                  <p style={cardTitle}>ROAS</p>
                  <p style={figure}>
                    {ops.roas !== null ? `${ops.roas.toFixed(1)}×` : "–"}
                  </p>
                  <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[1] }}>
                    {ops.roas !== null
                      ? `₹${Math.round(ops.spendInRange).toLocaleString("en-IN")} spend → ₹${ops.revenue.toLocaleString("en-IN")}`
                      : "unlocks with first closed win + ads data"}
                  </p>
                </div>
                <div style={card}>
                  <p style={cardTitle}>Pipeline</p>
                  <p style={figure}>
                    {ops.pipeline !== null ? `₹${ops.pipeline.toLocaleString("en-IN")}` : `${ops.upcoming} calls`}
                  </p>
                  <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[1] }}>
                    {ops.pipeline !== null
                      ? `${ops.upcoming} upcoming × ${Math.round((ops.closeRate ?? 0) * 100)}% close × avg ₹${Math.round(ops.avgTicket ?? 0).toLocaleString("en-IN")}`
                      : "expected value unlocks after 3+ marked calls"}
                  </p>
                </div>
              </div>
            )}

            {/* ── Return on ad spend ───────────────────────────────────────
                Written as a ledger, not a headline. Every rupee is traceable
                to a line and a count, because a single "revenue" number is
                exactly what stopped this being trustworthy before. */}
            {ops && (
              <div className="desk-rise desk-rise-5" style={{ ...card, padding: 28, marginBottom: GAP_SECTION }}>
                <p style={sectionTitle}>
                  Return on ad spend — {ops.moneyWindowLabel}
                  {ops.campaignsLive > 0 && (
                    <span style={{ color: t.ink2, fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, letterSpacing: 0 }}>
                      {"  ·  "}{ops.campaignsLive} campaign{ops.campaignsLive === 1 ? "" : "s"} with spend
                    </span>
                  )}
                </p>

                {/* ── the calculation, spelled out ──
                    Swatches key the two bars below: won for the programme money
                    that counts (MONEY IN), ink3 for ad spend (MONEY OUT). The
                    two lines that are "not revenue" take a neutral ink2 mark. */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", rowGap: SP[2], columnGap: SP[4], fontSize: FS.base, lineHeight: 1.5, marginBottom: SP[5] }}>
                  <span style={{ color: t.ink2 }}>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, marginRight: 10, verticalAlign: 0, background: t.ink2 }} />
                    Payments of ₹299 or less (old consult fees, tests) · <b style={{ color: t.ink1 }}>{ops.consultCount}</b>
                    <span style={{ color: t.ink2 }}> {" "}· not revenue</span>
                  </span>
                  <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
                    ₹{ops.consultRevenue.toLocaleString("en-IN")}
                  </span>

                  <span style={{ color: t.ink2 }}>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, marginRight: 10, verticalAlign: 0, background: t.won }} />
                    Programme payments · <b style={{ color: t.ink1 }}>{ops.clientCount}</b> client{ops.clientCount === 1 ? "" : "s"}
                  </span>
                  <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
                    ₹{ops.programRevenue.toLocaleString("en-IN")}
                  </span>

                  {/* every client named — no bucketing, no guessing at "lock vs full" */}
                  {ops.clients.length > 0 && (
                    <>
                      <span style={{ gridColumn: "1 / -1", paddingLeft: 20, fontSize: FS.sm, color: t.ink2, lineHeight: 1.7 }}>
                        {ops.clients.map((c: { name: string; amount: number }, i: number) => (
                          <span key={c.name + i}>
                            {i > 0 && <span style={{ color: t.ink2 }}>{"  ·  "}</span>}
                            {c.name} <b style={{ color: t.ink2 }}>₹{c.amount.toLocaleString("en-IN")}</b>
                          </span>
                        ))}
                      </span>
                    </>
                  )}

                  {ops.unmarkedExtra > 0 && (
                    <>
                      <span style={{ color: t.ink2 }}>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, marginRight: 10, verticalAlign: 0, background: t.ink2 }} />
                        Other payments (₹300–₹14,999) · not revenue, not a win
                      </span>
                      <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
                        ₹{Math.round(ops.unmarkedExtra).toLocaleString("en-IN")}
                      </span>
                    </>
                  )}

                  <span style={{ gridColumn: "1 / -1", borderTop: `1px solid ${t.hairline}`, marginTop: SP[0] }} />

                  <span style={{ color: t.ink1, fontWeight: 700 }}>Programme revenue</span>
                  <span style={{ color: t.won, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "right", fontSize: FS.md }}>
                    ₹{Math.round(ops.revenue).toLocaleString("en-IN")}
                  </span>

                  <span style={{ color: t.ink2 }}>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, marginRight: 10, verticalAlign: 0, background: t.ink3 }} />
                    Ad spend {ops.spendIsManual && <span style={{ color: t.ink2 }}>(entered by hand)</span>}
                  </span>
                  <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
                    {ops.spendInRange > 0 ? `− ₹${Math.round(ops.spendInRange).toLocaleString("en-IN")}` : "—"}
                  </span>

                  <span style={{ gridColumn: "1 / -1", borderTop: `1px solid ${t.hairline}`, marginTop: SP[0] }} />

                  {/* A profit is money won; a loss is a figure where high is bad. */}
                  <span style={{ color: t.ink1, fontWeight: 700, fontSize: FS.lg }}>{ops.netProfit >= 0 ? "Profit" : "Loss"}</span>
                  <span style={{ fontFamily: FONT.serif, fontWeight: 700, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums", textAlign: "right", fontSize: FS.xl, color: ops.spendInRange <= 0 ? t.ink2 : ops.netProfit >= 0 ? t.won : t.amber }}>
                    {ops.spendInRange > 0 ? `₹${Math.abs(Math.round(ops.netProfit)).toLocaleString("en-IN")}` : "—"}
                  </span>
                </div>

                {/* ── hero + bars ──
                    ROAS at or past 1× is money won back, so it takes won; under
                    it stays ink — the Loss line above is the one that warns. */}
                {ops.spendInRange > 0 ? (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(150px, 220px) 1fr", gap: SP[5], alignItems: "center" }}>
                    <div>
                      <p style={{ fontFamily: FONT.serif, fontSize: FS.x4, fontWeight: 700, lineHeight: 1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", color: ops.roas === null ? t.ink2 : ops.roas >= 1 ? t.won : t.ink1 }}>
                        {ops.roas !== null ? `${ops.roas.toFixed(2)}×` : "–"}
                      </p>
                      <p style={{ fontSize: FS.sm, color: t.ink2, marginTop: SP[2], lineHeight: 1.5, fontVariantNumeric: "tabular-nums" }}>
                        ₹{Math.round(ops.revenue).toLocaleString("en-IN")} ÷ ₹{Math.round(ops.spendInRange).toLocaleString("en-IN")}
                        <br />every ₹1 of ads returned <b style={{ color: t.ink1 }}>₹{(ops.roas ?? 0).toFixed(2)}</b>
                      </p>
                    </div>
                    {(() => {
                      const barMax = Math.max(ops.spendInRange, ops.revenue) || 1;
                      const pct = (v: number) => `${Math.max((v / barMax) * 100, v > 0 ? 1.5 : 0)}%`;
                      const H = 28;
                      return (
                        <div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: FS.sm, fontWeight: 500, color: t.ink2, marginBottom: SP[1] }}>
                            <span>Money out · ads</span>
                            <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>₹{Math.round(ops.spendInRange).toLocaleString("en-IN")}</span>
                          </div>
                          <div style={{ height: H, background: t.sunk, borderRadius: RADIUS.cell, overflow: "hidden", marginBottom: SP[4] }}>
                            <div style={{ width: pct(ops.spendInRange), height: "100%", background: t.ink3, borderRadius: RADIUS.cell }} />
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: FS.sm, fontWeight: 500, color: t.ink2, marginBottom: SP[1] }}>
                            <span>Money in · collected</span>
                            <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>₹{Math.round(ops.revenue).toLocaleString("en-IN")}</span>
                          </div>
                          <div style={{ height: H, background: t.sunk, borderRadius: RADIUS.cell, display: "flex", gap: 2, overflow: "hidden" }}>
                            {ops.programRevenue > 0 && <div style={{ width: pct(ops.programRevenue), height: "100%", background: t.won, borderRadius: RADIUS.cell }} />}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  // Spend should have been read and wasn't, which is clay's one
                  // meaning — on clayTint, the system's single tinted surface.
                  <div style={{ background: t.clayTint, borderRadius: RADIUS.cell, padding: "16px 20px" }}>
                    <p style={{ fontSize: FS.md, color: t.clay, fontWeight: 700, marginBottom: SP[1] }}>Ad spend unavailable — ROAS cannot be computed</p>
                    <p style={{ fontSize: FS.base, color: t.ink2, marginBottom: SP[3], lineHeight: 1.5 }}>
                      The Meta token cannot read this ad account. Fix it properly by setting <b>META_ADS_TOKEN</b> (with <b>ads_read</b>) in Vercel — or type the spend from Ads Manager to see ROAS right now.
                    </p>
                    <div style={{ display: "flex", gap: SP[2], alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        type="number"
                        placeholder="Ad spend in this range (₹)"
                        defaultValue={manualSpend ?? ""}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          const v = parseFloat((e.target as HTMLInputElement).value);
                          if (!Number.isFinite(v) || v <= 0) return;
                          setManualSpend(v);
                          try { localStorage.setItem(SPEND_STORE, String(v)); } catch { /* ignore */ }
                        }}
                        style={{ background: t.card, border: `1px solid ${t.ink3}`, color: t.ink1, borderRadius: RADIUS.cell, minHeight: 44, boxSizing: "border-box", padding: "0 14px", fontSize: FS.base, width: 240 }}
                      />
                      <span style={{ fontSize: FS.sm, color: t.ink2 }}>press Enter · saved in this browser only</span>
                    </div>
                  </div>
                )}

                {/* ── what each outcome cost ── */}
                {ops.spendInRange > 0 && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: SP[3], marginTop: SP[5] }}>
                    {[
                      { label: "Cost per booked call", v: ops.costPerBookedCall !== null ? `₹${Math.round(ops.costPerBookedCall).toLocaleString("en-IN")}` : "–", sub: `${ops.bookedCalls} booked` },
                      { label: "Cost per client", v: ops.costPerClient !== null ? `₹${Math.round(ops.costPerClient).toLocaleString("en-IN")}` : "–", sub: `${ops.clientCount} closed` },
                      { label: "Avg client value", v: ops.avgClientValue !== null ? `₹${Math.round(ops.avgClientValue).toLocaleString("en-IN")}` : "–", sub: "programme fee" },
                      { label: "Breakeven at", v: ops.avgClientValue ? `${Math.max(1, Math.ceil(ops.spendInRange / ops.avgClientValue))} clients` : "–", sub: "for this spend" },
                    ].map((tile) => (
                      <div key={tile.label} style={{ ...row, padding: "16px 20px" }}>
                        <p style={cardTitle}>{tile.label}</p>
                        {/* The one figure the tab is read for: spend per booked call, under the marker. */}
                        <p style={{ ...figure, fontSize: FS.x2 }}>
                          <span className={tile.label === "Cost per booked call" ? "desk-mark" : undefined}>{tile.v}</span>
                        </p>
                        <p style={{ fontSize: FS.xs, color: t.ink2, marginTop: SP[1] }}>{tile.sub}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* today's sessions */}
            {agg.todaySessions.length > 0 && (
              <div style={{ ...card, marginBottom: GAP_SECTION }}>
                <p style={sectionTitle}>Today&apos;s Sessions</p>
                <div style={{ display: "grid", gap: SP[1] }}>
                  {agg.todaySessions.map((l) => {
                    const risk = riskOf(l);
                    // No-show risk is a figure where high is bad, so only "high"
                    // takes amber; medium and likely are told apart by weight.
                    const rc = risk === "high" ? t.amber : risk === "med" ? t.ink1 : t.ink2;
                    const rl = risk === "high" ? "✕ high no-show risk" : risk === "med" ? "△ medium risk" : "✓ likely to show";
                    const time = l.sessionDate.match(/\d{1,2}:\d{2} [AP]M/)?.[0] ?? l.sessionDate;
                    return (
                      <div key={l.row} style={{ ...row, display: "flex", alignItems: "center", gap: SP[3], flexWrap: "wrap", minHeight: 56, boxSizing: "border-box", padding: "8px 12px 8px 16px" }}>
                        <span style={{ fontFamily: FONT.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: FS.md, minWidth: 76 }}>{time}</span>
                        <span style={{ fontWeight: 600, fontSize: FS.md }}>{l.name || "—"}</span>
                        <span style={{ fontSize: FS.sm, color: t.ink2 }}>lead score {l.score ?? "–"}</span>
                        <span style={{ fontSize: FS.sm, fontWeight: 500, color: rc, marginLeft: "auto" }}>{rl}</span>
                        {l.phone && (
                          <a href={waHref(l.phone, buildTodayReminder(l))} target="_blank" rel="noreferrer"
                            title="Opens WhatsApp with today's reminder pre-typed"
                            className="desk-lift" style={action}>
                            WA · Remind
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* charts grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: SP[4], marginBottom: GAP_SECTION }}>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Leads per day</p>
                <BarChart t={t} data={agg.perDay} />
              </div>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Funnel</p>
                <Funnel t={t} stages={[
                  { label: "Leads", value: agg.total },
                  { label: "Booked", value: agg.booked },
                  { label: "Showed", value: agg.showed },
                  { label: "Closed", value: agg.closedN },
                ]} />
                {ops && ops.stageRates.lb !== null ? (
                  <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[3] }}>
                    Lead→Booked {ops.stageRates.lb}%{ops.stageRates.bs !== null ? ` · Booked→Showed ${ops.stageRates.bs}%` : ""}{ops.stageRates.sc !== null ? ` · Showed→Closed ${ops.stageRates.sc}%` : ""}
                  </p>
                ) : (
                  <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[3] }}>Showed/Closed fill as you mark calls on Today</p>
                )}
              </div>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Lead source</p>
                <Donut t={t} parts={(["ig", "fb", "other"] as const).map((k) => ({
                  key: k, label: SRC_LABELS[k], value: agg.srcCount[k], color: SRC[k],
                }))} />
              </div>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Lead quality (score)</p>
                <HBars t={t} data={agg.buckets} color={t.teal} />
              </div>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Top ads · leads + avg quality</p>
                {agg.ads.length ? <HBars t={t} data={agg.ads} color={t.teal} /> : <p style={{ fontSize: FS.base, color: t.ink2 }}>No ad-tagged leads in range</p>}
              </div>
              <div className="chart-card" style={card}>
                <p style={chartTitle}>Top cities</p>
                {agg.cities.length ? <HBars t={t} data={agg.cities} color={t.teal} /> : <p style={{ fontSize: FS.base, color: t.ink2 }}>No city data in range</p>}
              </div>
              {ops && (
                <div className="chart-card" style={card}>
                  <p style={chartTitle}>Lead arrivals by weekday</p>
                  <HBars t={t} data={ops.arrivals} color={t.teal} />
                  <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[3] }}>
                    {ops.arrivalsInsight ?? "Feeds ad scheduling — heavy days deserve heavier budget"}
                  </p>
                </div>
              )}
              {ops && (
                <div className="chart-card" style={card}>
                  <p style={chartTitle}>Show-rate by lead score</p>
                  {ops.insights ? (
                    <>
                      <HBars t={t} data={ops.insights} color={t.teal} suffix="%" />
                      <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[3] }}>If high scores show more, the scoring is honest — trust the tiers</p>
                    </>
                  ) : (
                    <p style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>
                      Unlocks at {ops.INSIGHT_MIN} marked calls — {ops.outcomes}/{ops.INSIGHT_MIN} done. Keep marking every call on Today.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* ── Ad Performance: is the money working? ── */}
            {adPerf && (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: SP[4], marginBottom: SP[4] }}>
                  {(
                    [
                      { label: "Spend · 7d", v: `₹${Math.round(adPerf.cur.spend).toLocaleString("en-IN")}`, cur: adPerf.cur.spend, prev: adPerf.prev.spend, lowerBetter: false, neutral: true },
                      { label: "Cost / Lead · 7d", v: adPerf.cur.cpl !== null ? `₹${Math.round(adPerf.cur.cpl)}` : "–", cur: adPerf.cur.cpl, prev: adPerf.prev.cpl, lowerBetter: true },
                      { label: "Cost / Booked · 7d", v: adPerf.cur.cpb !== null ? `₹${Math.round(adPerf.cur.cpb)}` : "–", cur: adPerf.cur.cpb, prev: adPerf.prev.cpb, lowerBetter: true },
                      { label: "CTR · 7d", v: adPerf.cur.ctr !== null ? `${adPerf.cur.ctr.toFixed(2)}%` : "–", cur: adPerf.cur.ctr, prev: adPerf.prev.ctr, lowerBetter: false },
                      { label: "CPM · 7d", v: adPerf.cur.cpm !== null ? `₹${Math.round(adPerf.cur.cpm)}` : "–", cur: adPerf.cur.cpm, prev: adPerf.prev.cpm, lowerBetter: true },
                    ] as { label: string; v: string; cur: number | null; prev: number | null; lowerBetter: boolean; neutral?: boolean }[]
                  ).map((tile) => {
                    let delta: React.ReactNode = <span style={{ color: t.ink2 }}>vs prev 7d: –</span>;
                    if (tile.cur !== null && tile.prev !== null && tile.prev > 0) {
                      const pct = ((tile.cur - tile.prev) / tile.prev) * 100;
                      const up = pct >= 0;
                      const good = tile.neutral ? null : tile.lowerBetter ? !up : up;
                      // Better is progress (teal). Worse is a cost per result
                      // rising — a figure where high is bad (amber); a falling
                      // CTR is the same rise in cost per click.
                      const color = good === null ? t.ink2 : good ? t.teal : t.amber;
                      delta = (
                        <span style={{ color }}>
                          {up ? "▲" : "▼"} {Math.abs(pct).toFixed(0)}% vs prev 7d
                        </span>
                      );
                    }
                    return (
                      <div key={tile.label} style={card}>
                        <p style={cardTitle}>{tile.label}</p>
                        <p style={{ ...figure, fontSize: FS.x2 }}>{tile.v}</p>
                        <p style={{ fontSize: FS.sm, fontWeight: 500, marginTop: SP[1] }}>{delta}</p>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: SP[4], marginBottom: GAP_SECTION }}>
                  <div className="chart-card" style={{ ...card, gridColumn: "1 / -1" }}>
                    <p style={chartTitle}>Cost per lead — 30-day trend</p>
                    <div style={{ maxWidth: 420 }}>
                      <TrendChart t={t} data={adPerf.cplSeries} unit="₹" />
                    </div>
                  </div>
                  <div className="chart-card" style={{ ...card, overflowX: "auto", gridColumn: "1 / -1" }}>
                    <p style={chartTitle}>Per-ad verdict — last 14 days · spend × lead quality</p>
                    {adPerf.adRows.length === 0 ? (
                      <p style={{ fontSize: FS.base, color: t.ink2 }}>No ads with spend in the last 14 days</p>
                    ) : (
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: FS.base, minWidth: 560 }}>
                        <thead>
                          <tr style={{ color: t.ink2, textAlign: "left" }}>
                            {["Ad", "Spend", "Leads", "CPL", "Score", "Bkd", "₹/Bkd", "Held", "Verdict"].map((h) => (
                              <th key={h} style={{ padding: "10px 8px", fontWeight: 600, fontSize: FS.sm, whiteSpace: "nowrap", borderBottom: `1px solid ${t.hairline}` }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {adPerf.adRows.map((a) => (
                            <tr key={a.adId} style={{ borderBottom: `1px solid ${t.hairline}` }} title={a.verdict.why}>
                              <td style={{ padding: "12px 8px", maxWidth: 140, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${a.adName} (…${a.adId.slice(-5)}) — ${a.verdict.why}`}>
                                {a.adName || `…${a.adId.slice(-5)}`}
                              </td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>₹{Math.round(a.spend).toLocaleString("en-IN")}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.leads ?? "–"}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.cpl !== null ? `₹${Math.round(a.cpl)}` : "–"}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.avgScore ?? "–"}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.booked ?? "–"}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.cpb !== null ? `₹${Math.round(a.cpb)}` : "–"}</td>
                              <td style={{ padding: "12px 8px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{a.held ?? "–"}</td>
                              <td style={{ padding: "12px 8px" }}>
                                <span style={{ display: "inline-block", color: a.verdict.color, background: a.verdict.color === t.clay ? t.clayTint : t.sunk, borderRadius: RADIUS.chip, padding: "3px 10px", fontWeight: 700, fontSize: FS.xs, letterSpacing: "0.04em", lineHeight: 1.4, whiteSpace: "nowrap" }}>{a.verdict.label}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <p style={{ fontSize: FS.xs, lineHeight: 1.5, color: t.ink2, marginTop: SP[3] }}>
                      Tap/hover a row for the reason. Judge on ₹/Booked + Score, never CPL alone.
                    </p>
                  </div>
                </div>
              </>
            )}

            {/* ── WhatsApp inbox ──────────────────────────────────────────
                Cloud API has no inbox of its own; replies arrive on a webhook
                and vanish unless something catches them. Sitting it above the
                lead table is deliberate — an unanswered message is worth more
                than any chart on this page. */}
            {/* Always visible: an empty inbox is ambiguous on its own — nobody
                wrote, or the webhook was never connected and every reply is
                being dropped. Say which, show what the automation has actually
                sent, and give the exact fix when something is broken. */}
            {waStatus && (
              <div style={{ ...card, marginBottom: GAP_SECTION }}>
                <p style={{ ...sectionTitle }}>WhatsApp automation</p>
                {/* Working is quiet (ink, with its tick); only a chain that is
                    not sending or not receiving takes clay. */}
                <div style={{ display: "flex", gap: SP[1], flexWrap: "wrap", marginBottom: SP[4] }}>
                  <span style={{ fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, borderRadius: RADIUS.chip, padding: "8px 14px", background: waStatus.sending === "ok" ? t.sunk : t.clayTint, color: waStatus.sending === "ok" ? t.ink2 : t.clay }}>
                    {waStatus.sending === "ok" ? "✓ Sending live" : "✕ Sending not configured"}
                  </span>
                  <span style={{ fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, borderRadius: RADIUS.chip, padding: "8px 14px", background: waStatus.receiving === "ok" ? t.sunk : t.clayTint, color: waStatus.receiving === "ok" ? t.ink2 : t.clay }}>
                    {waStatus.receiving === "ok"
                      ? "✓ Receiving live"
                      : waStatus.receiving === "never_received"
                      ? "✕ Receiving — no message has ever arrived"
                      : waStatus.receiving === "not_configured"
                      ? "✕ Receiving not configured"
                      : "? Receiving unknown"}
                  </span>
                  <span style={{ fontSize: FS.sm, lineHeight: 1.4, padding: "8px 4px", color: t.ink2, fontVariantNumeric: "tabular-nums" }}>
                    {waStatus.inbox.outbound} sent · {waStatus.inbox.inbound} received
                  </span>
                </div>

                {/* Per-automation activity: which templates fired, how often,
                    and when the last one went out. */}
                {waStatus.automations.length > 0 && (
                  <div style={{ display: "flex", gap: SP[1], flexWrap: "wrap", marginBottom: SP[4] }}>
                    {waStatus.automations.map((a) => (
                      <span
                        key={a.name}
                        title={a.lastAt ? `last sent ${new Date(a.lastAt).toLocaleString("en-IN")}` : ""}
                        style={{ fontSize: FS.sm, lineHeight: 1.4, color: t.ink2, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.chip, padding: "6px 14px", fontVariantNumeric: "tabular-nums" }}
                      >
                        {a.name} · {a.count}
                        {a.lastAt ? ` · ${new Date(a.lastAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
                      </span>
                    ))}
                  </div>
                )}

                {waStatus.actions.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: SP[1] }}>
                    {waStatus.actions.map((a) => (
                      <li key={a} style={{ fontSize: FS.base, color: t.ink2, lineHeight: 1.55 }}>{a}</li>
                    ))}
                  </ul>
                ) : waStatus.inbox.totalMessages === 0 ? (
                  <p style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>
                    Everything is connected — no conversations yet. Sends and replies will appear here.
                  </p>
                ) : null}
                <p style={{ fontSize: FS.sm, lineHeight: 1.6, color: t.ink2, marginTop: SP[4], wordBreak: "break-word" }}>
                  Webhook URL: <code style={{ fontSize: FS.xs, color: t.ink1, background: t.sunk, borderRadius: 6, padding: "2px 6px" }}>{waStatus.webhook.callbackUrl}</code> · subscribe to <code style={{ fontSize: FS.xs, color: t.ink1, background: t.sunk, borderRadius: 6, padding: "2px 6px" }}>{waStatus.webhook.subscribeTo}</code>
                </p>
              </div>
            )}

            {threads && threads.length > 0 && (
              <div style={{ ...card, marginBottom: GAP_SECTION, padding: 0, overflow: "hidden" }}>
                <div style={{ display: "flex", alignItems: "center", gap: SP[2], padding: "24px 24px 16px" }}>
                  <p style={{ ...sectionTitle, marginBottom: 0 }}>WhatsApp inbox</p>
                  {/* A reply from her is movement in the conversation, so unread
                      is teal — not clay: nothing has been missed yet. */}
                  {threads.reduce((n, th) => n + th.unread, 0) > 0 && (
                    <span style={{ background: t.teal, color: t.card, fontSize: FS.xs, fontWeight: 700, lineHeight: 1.4, borderRadius: RADIUS.chip, padding: "3px 10px" }}>
                      {threads.reduce((n, th) => n + th.unread, 0)} new
                    </span>
                  )}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: openThread ? "minmax(0,300px) minmax(0,1fr)" : "1fr", borderTop: `1px solid ${t.hairline}` }}>
                  {/* thread list */}
                  <div style={{ borderRight: openThread ? `1px solid ${t.hairline}` : "none", maxHeight: 480, overflowY: "auto" }}>
                    {threads.map((th) => {
                      const last = th.messages[th.messages.length - 1];
                      const active = openThread === th.phone;
                      const lead = leads?.find((l) => l.phone && th.phone.endsWith(l.phone.slice(-10)));
                      return (
                        <button
                          key={th.phone}
                          onClick={() => openConversation(th.phone)}
                          style={{
                            display: "block", width: "100%", minHeight: 64, textAlign: "left", padding: "12px 24px", cursor: "pointer",
                            background: active ? t.sunk : "transparent",
                            border: "none", borderBottom: `1px solid ${t.hairline}`,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: SP[1] }}>
                            <span style={{ fontSize: FS.base, fontWeight: 600, color: t.ink1 }}>
                              {th.name || lead?.name || `+${th.phone}`}
                            </span>
                            {th.unread > 0 && <span style={{ width: 8, height: 8, borderRadius: RADIUS.chip, background: t.teal }} />}
                            {/* Her budget bracket, right here in the inbox. No
                                external tool could show this next to her message. */}
                            {lead?.budget && (
                              <span style={{ marginLeft: "auto", fontSize: FS.xs, fontWeight: 600, color: budgetRank(lead.budget) === 3 ? t.ink1 : t.ink2 }}>
                                {budgetShort(lead.budget)}
                              </span>
                            )}
                          </div>
                          <p style={{ fontSize: FS.sm, color: th.unread ? t.ink1 : t.ink2, marginTop: SP[0], overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {last?.direction === "out" ? "You: " : ""}{last?.text || ""}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* conversation */}
                  {openThread && (() => {
                    const th = threads.find((x) => x.phone === openThread);
                    if (!th) return null;
                    const lead = leads?.find((l) => l.phone && th.phone.endsWith(l.phone.slice(-10)));
                    const open = th.windowMinutesLeft > 0;
                    const hrs = Math.floor(th.windowMinutesLeft / 60);
                    return (
                      <div style={{ display: "flex", flexDirection: "column", maxHeight: 480 }}>
                        <div style={{ padding: "8px 12px 8px 20px", borderBottom: `1px solid ${t.hairline}`, display: "flex", alignItems: "center", gap: SP[2], flexWrap: "wrap" }}>
                          <span style={{ fontSize: FS.md, fontWeight: 600 }}>{th.name || lead?.name || `+${th.phone}`}</span>
                          {lead?.score != null && <span style={{ fontSize: FS.sm, color: t.ink2 }}>lead score {lead.score}</span>}
                          {lead?.paid && <span style={{ fontSize: FS.xs, fontWeight: 700, color: t.won }}>PAID</span>}
                          <span style={{ marginLeft: "auto", fontSize: FS.xs, fontWeight: 600, color: open ? t.teal : t.ink2 }}>
                            {open ? `${hrs > 0 ? `${hrs}h` : `${th.windowMinutesLeft}m`} free-reply window` : "window closed"}
                          </span>
                          <button onClick={() => setOpenThread(null)} className="desk-lift" style={{ width: 40, height: 40, display: "inline-grid", placeItems: "center", background: "transparent", border: `1px solid ${t.hairline}`, borderRadius: RADIUS.chip, color: t.ink2, cursor: "pointer", fontSize: FS.lg, lineHeight: 1 }}>×</button>
                        </div>

                        <div style={{ flex: 1, overflowY: "auto", padding: "16px 20px", display: "grid", gap: SP[2] }}>
                          {th.messages.map((m, i) => (
                            <div key={i} style={{ justifySelf: m.direction === "out" ? "end" : "start", maxWidth: "78%" }}>
                              {/* Same pairing as Pipeline's timeline: his on sunk, hers on card. */}
                              <div style={{
                                background: m.direction === "out" ? t.sunk : t.card,
                                border: `1px solid ${t.hairline}`,
                                borderRadius: 14, padding: "10px 14px", fontSize: FS.base, lineHeight: 1.5, color: t.ink1, whiteSpace: "pre-wrap", wordBreak: "break-word",
                              }}>
                                {m.mediaId && key ? <Attachment t={t} m={m} apiKey={key} phone={th.phone} clientName={th.name || lead?.name || ""} pass={mediaPass} passFailed={mediaPassFailed} /> : null}
                                {m.text}
                              </div>
                              <p style={{ fontSize: FS.xs, color: t.ink2, marginTop: SP[0], textAlign: m.direction === "out" ? "right" : "left" }}>
                                {new Date(m.ts).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                              </p>
                            </div>
                          ))}
                        </div>

                        <div style={{ borderTop: `1px solid ${t.hairline}`, padding: "12px 20px 16px" }}>
                          {open ? (
                            <>
                              <div style={{ display: "flex", gap: SP[2], alignItems: "flex-end" }}>
                                <textarea
                                  value={draft}
                                  onChange={(e) => setDraft(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendReply(); }}
                                  placeholder="Reply… (⌘/Ctrl + Enter to send)"
                                  rows={2}
                                  style={{ flex: 1, resize: "none", background: t.card, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell, color: t.ink1, fontSize: FS.base, lineHeight: 1.5, padding: "10px 14px", fontFamily: "inherit" }}
                                />
                                <button
                                  onClick={sendReply}
                                  disabled={sending || !draft.trim()}
                                  className="desk-lift"
                                  style={{ minHeight: 46, padding: "0 22px", borderRadius: RADIUS.chip, border: 0, background: draft.trim() ? t.action : t.sunk, color: draft.trim() ? t.onAction : t.ink2, boxShadow: draft.trim() ? `0 6px 16px -8px ${t.shadow}` : "none", fontSize: FS.base, fontWeight: 600, cursor: draft.trim() && !sending ? "pointer" : "default" }}
                                >
                                  {sending ? "…" : "Send"}
                                </button>
                              </div>
                              <p style={{ fontSize: FS.xs, color: t.ink2, marginTop: SP[1] }}>Free-form replies cost nothing inside her 24-hour window.</p>
                            </>
                          ) : (
                            <p style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
                              Her 24-hour window has closed — a free reply is no longer possible. Send an approved template from WhatsApp Manager, or wait for her to message again.
                            </p>
                          )}
                          {sendError && <p style={{ fontSize: FS.sm, fontWeight: 600, color: t.clay, marginTop: SP[1] }}>{sendError}</p>}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* lead table */}
            <div style={{ ...card, overflowX: "auto", marginBottom: GAP_SECTION }}>
              <p style={sectionTitle}>Latest leads — tap to act</p>
              <div style={{ display: "flex", gap: SP[1], flexWrap: "wrap", marginBottom: SP[4] }}>
                {["All", "₹20k ready", "Hot 75+", "New", "Booked", "Cancelled", "No-show"].map((f) => (
                  <button
                    key={f}
                    onClick={() => setLeadFilter(f)}
                    style={{
                      minHeight: 40, padding: "0 18px", borderRadius: RADIUS.chip, fontSize: FS.sm, fontWeight: 600, cursor: "pointer",
                      background: leadFilter === f ? t.ink1 : t.card,
                      color: leadFilter === f ? t.card : t.ink2,
                      border: `1px solid ${leadFilter === f ? t.ink1 : t.hairline}`,
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: FS.base, lineHeight: 1.45, minWidth: 820 }}>
                <thead>
                  <tr style={{ color: t.ink2, textAlign: "left" }}>
                    {["When", "Name", "Lead score", "Budget", "Src", "Session", "Contact", "Outcome"].map((h) => (
                      <th key={h} style={{ padding: "10px 10px", fontWeight: 600, fontSize: FS.sm, whiteSpace: "nowrap", borderBottom: `1px solid ${t.hairline}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {inRange
                    .filter((l) => {
                      // Sorting follow-up by who can actually fund the programme
                      // is the whole point of asking the budget question.
                      if (leadFilter === "₹20k ready") return budgetRank(l.budget) === 3;
                      if (leadFilter === "Hot 75+") return (l.score ?? 0) >= 75;
                      // A cancelled lead has booked:false but is emphatically not
                      // "New" — she is further down the funnel than a fresh lead.
                      if (leadFilter === "New") return !l.booked && !l.cancelled && l.showed === "" && (l.closedAmt ?? 0) <= 0;
                      if (leadFilter === "Booked") return l.booked && l.showed === "";
                      if (leadFilter === "Cancelled") return l.cancelled;
                      if (leadFilter === "No-show") return l.showed === "N";
                      return true;
                    })
                    .slice(0, 25)
                    .map((l) => {
                    const d = new Date(l.ts);
                    const sc = l.score ?? 0;
                    // Score and budget are lead attributes, not outcomes, so they
                    // stay neutral (as on Pipeline): the top tier reads in ink1,
                    // everything else in ink2. The label carries the tier.
                    const scColor = sc >= 75 ? t.ink1 : t.ink2;
                    return (
                      <tr key={l.row} style={{ borderBottom: `1px solid ${t.hairline}` }}>
                        <td style={{ padding: "12px 10px", color: t.ink2, fontSize: FS.sm, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          {fmtDay(d)} {d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                        </td>
                        <td style={{ padding: "12px 10px", fontWeight: 600, color: t.ink1 }}>{l.name || "—"}<br />
                          <span style={{ fontWeight: 400, fontSize: FS.xs, color: t.ink2 }}>{l.city}</span>
                        </td>
                        <td style={{ padding: "12px 10px", whiteSpace: "nowrap" }}>
                          <span
                            style={{ color: scColor, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
                            title={
                              l.scoreBasis === "lead"
                                ? "Lead score from her quiz answers and whether she booked. Confirmed, report and reply are not counted here, so it can read up to 15 lower than on Today."
                                : l.scoreBasis === "intent"
                                ? `Buying intent, from ${l.scoreAnswered} of 10 qualifying answers. Weighted on budget, decision-maker and urgency.`
                                : l.scoreBasis === "severity"
                                  ? "Quiz symptom severity — how bad her thyroid is, not whether she will pay."
                                  : "No qualifying answers yet."
                            }
                          >
                            {l.score ?? "–"}
                          </span>
                          {/* Severity and intent are different questions, so the
                              column says which one it is showing. */}
                          {l.scoreBasis === "severity" && (
                            <span style={{ fontSize: FS.xs, color: t.ink2 }}> sev</span>
                          )}
                          {l.scoreBasis === "intent" && l.scoreAnswered < 6 && (
                            <span style={{ fontSize: FS.xs, color: t.ink2 }}> {l.scoreAnswered}/10</span>
                          )}
                          <span style={{ fontSize: FS.xs, color: t.ink2 }}> {l.tier}</span>
                        </td>
                        <td style={{ padding: "12px 10px", whiteSpace: "nowrap" }}>
                          {l.budget ? (
                            <span style={{ fontSize: FS.sm, fontWeight: 600, color: budgetRank(l.budget) === 3 ? t.ink1 : t.ink2 }}>
                              {budgetShort(l.budget)}
                            </span>
                          ) : (
                            <span style={{ fontSize: FS.sm, color: t.ink2 }}>—</span>
                          )}
                          {l.paid && (
                            <><br /><span style={{ fontSize: FS.xs, fontWeight: 700, color: t.won }}>PAID{l.paidAmount ? ` ₹${l.paidAmount}` : ""}</span></>
                          )}
                        </td>
                        <td style={{ padding: "12px 10px", fontSize: FS.sm, color: t.ink2, whiteSpace: "nowrap" }}>
                          <span style={{ width: 10, height: 10, borderRadius: 3, display: "inline-block", background: SRC[l.source === "fb" || l.source === "ig" ? l.source : "other"], marginRight: 6 }} />
                          {l.source || "—"}
                        </td>
                        {/* Cancelled stays neutral, as everywhere on the desk. */}
                        <td style={{ padding: "12px 10px", whiteSpace: "nowrap", fontSize: FS.sm, color: l.cancelled ? t.ink2 : l.booked ? t.ink1 : t.ink2 }}>
                          {l.cancelled ? (
                            <>
                              <span style={{ fontWeight: 700, fontSize: FS.xs, letterSpacing: "0.04em" }}>✕ CANCELLED</span>
                              {l.sessionDate && (
                                <>
                                  <br />
                                  <span style={{ fontSize: FS.xs, color: t.ink2, textDecoration: "line-through" }}>
                                    {l.sessionDate.replace(/ \d{4}/, "")}
                                  </span>
                                </>
                              )}
                            </>
                          ) : l.booked ? (
                            l.sessionDate.replace(/ \d{4}/, "")
                          ) : (
                            "not booked"
                          )}
                        </td>
                        <td style={{ padding: "10px 10px", minWidth: 220 }}>
                          {l.booked && l.showed !== "Y" && l.showed !== "N" && (l.closedAmt ?? 0) <= 0 ? (
                            <div style={{ display: "grid", gap: SP[1] }}>
                              <SequenceButtons t={t} lead={l} onSend={(row, step) => mark(row, step, new Date().toISOString())} />
                              <MeetLinkEditor t={t} lead={l} onSave={(row, url) => mark(row, "meetlink", url)} />
                            </div>
                          ) : (
                            (() => {
                              const msg = buildMessage(l);
                              if (!l.phone)
                                return msg ? (
                                  <span style={{ display: "inline-flex", gap: SP[2], alignItems: "center" }}>
                                    <span style={{ color: t.clay, fontSize: FS.sm, fontWeight: 600 }}>✕ no phone</span>
                                    <CopyBtn t={t} text={msg.text} />
                                  </span>
                                ) : (
                                  <span style={{ color: t.clay, fontSize: FS.sm, fontWeight: 600 }}>✕ no phone</span>
                                );
                              if (!msg) return <span style={{ color: t.ink2, fontSize: FS.sm }}>—</span>;
                              return (
                                <span style={{ display: "inline-flex", gap: SP[2], alignItems: "center", whiteSpace: "nowrap" }}>
                                  <a href={waHref(l.phone, msg.text)} target="_blank" rel="noreferrer"
                                    title={`Opens WhatsApp with the ${msg.kind} message pre-typed — review, then send`}
                                    style={{ color: t.teal, fontSize: FS.sm, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
                                    WA · {msg.kind} ↗
                                  </a>
                                  <CopyBtn t={t} text={msg.text} />
                                </span>
                              );
                            })()
                          )}
                        </td>
                        <td style={{ padding: "12px 10px", whiteSpace: "nowrap", fontSize: FS.sm }}>
                          {(l.closedAmt ?? 0) > 0 ? (
                            <span style={{ color: t.won, fontWeight: 700 }}>✓ ₹{(l.closedAmt ?? 0).toLocaleString("en-IN")}</span>
                          ) : l.showed === "Y" ? (
                            // Attended is a step forward (teal); only a sale is won.
                            // The sale itself is entered on her card, with its date.
                            <span style={{ color: t.teal }}>✓ showed</span>
                          ) : l.showed === "N" ? (
                            <span style={{ color: t.ink2 }}>✕ no-show</span>
                          ) : (
                            <span style={{ color: t.ink2, fontSize: FS.sm }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
            )}
          </>
        )}
      </div>
      {detailsOpen && <CreativeOutcomes t={t} outcomes={metrics.data?.adOutcomes} />}
    </main>
  );
}

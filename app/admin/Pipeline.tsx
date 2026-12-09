"use client";

/**
 * The PIPELINE half of /admin — one lead, one story.
 *
 * Set like a clinical case file rather than a product. The design decisions and
 * their measured contrast live in app/admin/tokens.ts; three of them shape
 * almost every component here:
 *
 *  - Stage is a SEQUENCE, so it is drawn as chevrons in one hue getting darker —
 *    a single object moving forward, not four categories. The outcomes are
 *    detached pills with different shapes, because Won/No-show/Cancelled/Lost
 *    are not further steps.
 *  - Among the outcomes only WON carries colour. A screen that scolds him every
 *    morning stops getting opened.
 *  - Clay red means exactly one thing: should have happened, didn't. Rationing
 *    it to that is what keeps the board readable.
 *
 * Every woman is her journey card (./JourneyCard, lib/next-action): the steps
 * strip and ONE button for what to do next, the same card Today shows her
 * with. Her details (the ten checks, her whole story) open under it. The
 * funnel at the top is lib/journey's, for the shared range, and a bar filters
 * the cards to exactly the women it counts.
 *
 * Rendered by app/admin/page.tsx only. /crm, which rendered it a second time,
 * is a redirect to this tab (next.config.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LIGHT, DARK, FONT, FS, RADIUS, stageRamp, type Tokens } from "./tokens";
import { readAdminKey, saveAdminKey, clearAdminKey, markOwnerDevice, ADMIN_KEY_EVENT } from "./adminKey";
import { useMetrics, useRange, RANGE_CHOICES, rangeLabel, pct, rupees } from "./useMetrics";
import { SCORECARD_LABEL } from "@/lib/scorecard";
import { windowFor } from "@/lib/metrics";
import { inJourneyBar, type ClientCard } from "@/lib/next-action";
import { isQuizRow } from "@/lib/sale-place";
import JourneyCard, { PaidControl, type CardHooks } from "./JourneyCard";
import { OldSaleForm } from "./OldSaleForm";
import { inkOf } from "./RowTools";
import { Button } from "./ui/Button";
import { StageFunnel } from "./charts/StageFunnel";

export type Stage = "new" | "booked" | "unknown" | "attended" | "pitched" | "won" | "no_show" | "cancelled" | "lost" | "nurture";
type FunnelStage = "new" | "booked" | "attended" | "pitched" | "won";

/** The four ordinal steps, in order. Everything else is an outcome. */
const SEQUENCE: { id: Stage; label: string }[] = [
  { id: "new", label: "New lead" },
  { id: "booked", label: "Booked" },
  { id: "attended", label: "Attended" },
  { id: "pitched", label: "Pitched" },
];
const OUTCOMES: { id: Stage; label: string; glyph: string }[] = [
  { id: "won", label: "Won", glyph: "●" },
  { id: "unknown", label: "Unknown", glyph: "?" },
  { id: "no_show", label: "No-show", glyph: "◐" },
  { id: "cancelled", label: "Cancelled", glyph: "○" },
  { id: "lost", label: "Lost", glyph: "✕" },
  // Dormant 30 days: out of the working pipeline, never deleted.
  { id: "nurture", label: "Nurture", glyph: "◌" },
];

// The checklist wording lives in lib/scorecard — one copy for every screen.
const SCORE_LABELS = SCORECARD_LABEL as Record<string, string>;

type Check = { passed: boolean; evidence: string };
export type MilestoneState = "done" | "not_applicable" | "missing";
export type Milestone = { id: string; label: string; state: MilestoneState; value: string; note?: string };

export type ActionItem = {
  personId: string;
  kind: string;
  label: string;
  since: string;
  waitMin: number;
  overdue: boolean;
  tone: "neutral" | "amber" | "red";
};

export type Rec = {
  key: string;
  personId: string;
  bookingUid: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  sessionStart: string;
  score: number | null;
  budget: string;
  paid: boolean;
  paidAmount: number | null;
  /** Where she is now. */
  stage: Stage;
  /** How far she ever got, and which of those steps were inferred. */
  furthest: FunnelStage;
  inferredStages: FunnelStage[];
  nurtureSince: string;
  nextAction: { label: string; urgency: string; reason: string };
  /** On the one needs-action list (lib/journey) — the same list every tab shows. */
  action: ActionItem | null;
  agreedButUnpaid: boolean;
  milestones: Milestone[];
  /** Her journey card (lib/next-action), from /api/admin/crm. */
  card: ClientCard;
  /** The Leads row a sale for her is written to; null when she has no row or already has a sale. */
  saleRow?: number | null;
  /** Who that row belongs to (lib/mark-identity); sent back with every mark on it. */
  saleIdent?: { leadId: string; phoneLast4: string } | null;
  missing: number;
  recent: boolean;
  call: {
    attended: boolean;
    pricePitched: number | null;
    lowestPriceSaid: number | null;
    discountOffered: boolean;
    discountAt: string;
    objection: string;
    excuse: string;
    agreedCallbackAt: string;
    summary: string;
    scorecardFailed: number | null;
    scorecard: Record<string, Check> | null;
    coachTalkPct: number | null;
    fathomUrl: string;
    reviewed: boolean;
    occurredAt: string;
  } | null;
};

type Ev = { at: string; kind: string; title: string; body?: string; meta?: Record<string, string> };

const rupee = (n: number | null) => (n == null ? "—" : `₹${n.toLocaleString("en-IN")}`);

const dayOnly = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "Undated"
    : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }).toUpperCase();
};

// ── primitives ──────────────────────────────────────────────────────────────

/** A small label: sentence case, quiet, never below the type floor. */
const micro = (t: Tokens): React.CSSProperties => ({
  fontFamily: FONT.sans,
  fontSize: FS.sm,
  lineHeight: 1.5,
  color: t.ink2,
  fontWeight: 500,
});
const mono = (t: Tokens): React.CSSProperties => ({ fontFamily: FONT.mono, fontVariantNumeric: "tabular-nums", color: t.ink1 });

/** The resting card shadow, built from the theme's own shadow tokens. */
const cardShadow = (t: Tokens) => `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`;

/** A hand-rolled pill control: secondary by default, filled when `on`. */
const pill = (t: Tokens, on = false): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 40,
  padding: "0 18px",
  borderRadius: RADIUS.chip,
  background: on ? t.ink1 : t.card,
  color: on ? t.card : t.ink1,
  border: `1px solid ${on ? t.ink1 : t.ink3}`,
  fontFamily: FONT.sans,
  fontSize: FS.sm,
  fontWeight: 600,
  lineHeight: 1.2,
  textDecoration: "none",
  whiteSpace: "nowrap",
  cursor: "pointer",
});

function Card({ t, children, style, className }: { t: Tokens; children: React.ReactNode; style?: React.CSSProperties; className?: string }) {
  return (
    <section
      className={className}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, boxShadow: cardShadow(t), padding: "24px 28px", ...style }}
    >
      {children}
    </section>
  );
}

function SectionTitle({ t, children, aside }: { t: Tokens; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: "4px 14px", marginBottom: 18, flexWrap: "wrap" }}>
      <h3 style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.x2, lineHeight: 1.2, color: t.ink1, letterSpacing: "-0.02em" }}>{children}</h3>
      {aside ? <span style={{ fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>{aside}</span> : null}
    </div>
  );
}

/** A sentence under a chart. Every chart here ends in one. */
function Conclusion({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return (
    <p style={{ margin: "18px 0 0", fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink2, maxWidth: "72ch" }}>{children}</p>
  );
}

// ── stage: sequence vs outcome ──────────────────────────────────────────────

function StageFlow({
  t,
  dark,
  counts,
  active,
  onPick,
}: {
  t: Tokens;
  dark: boolean;
  counts: Record<Stage, number>;
  active: Stage | null;
  onPick: (s: Stage) => void;
}) {
  const ramp = stageRamp(t);
  // The count sits on its own segment, so its ink follows the fill: dark ink on
  // the light steps, light ink on the dark ones. In the light theme the ramp
  // darkens as she moves on; in the dark theme it lightens.
  const inkOn = (i: number) => (dark ? (i === SEQUENCE.length - 1 ? t.card : t.ink1) : i < 2 ? t.ink1 : t.onAction);
  return (
    <div style={{ display: "flex", gap: "20px 32px", flexWrap: "wrap", alignItems: "flex-start" }}>
      <div style={{ flex: "1 1 460px", minWidth: 260 }}>
        <div style={{ display: "flex" }}>
          {SEQUENCE.map((s, i) => {
            const on = active === s.id;
            const fill = ramp[i];
            return (
              <button
                key={s.id}
                onClick={() => onPick(s.id)}
                aria-label={`${s.label}, ${counts[s.id] ?? 0}`}
                style={{
                  flex: 1,
                  height: 56,
                  border: 0,
                  padding: i === 0 ? "0 22px 0 18px" : "0 22px 0 26px",
                  display: "flex",
                  alignItems: "center",
                  cursor: "pointer",
                  background: fill,
                  opacity: active && !on ? 0.4 : 1,
                  transition: "opacity .16s ease",
                  // The first segment is flat on the left (nothing precedes it)
                  // and the last is flat on the right (the sequence ends there).
                  // Rounded ends would read as terminal; chevrons read as onward.
                  clipPath:
                    i === 0
                      ? "polygon(0 0, calc(100% - 16px) 0, 100% 50%, calc(100% - 16px) 100%, 0 100%)"
                      : i === SEQUENCE.length - 1
                        ? "polygon(0 0, 100% 0, 100% 100%, 0 100%, 16px 50%)"
                        : "polygon(0 0, calc(100% - 16px) 0, 100% 50%, calc(100% - 16px) 100%, 0 100%, 16px 50%)",
                  marginLeft: i === 0 ? 0 : -8,
                  borderRadius: i === 0 ? `${RADIUS.cell}px 0 0 ${RADIUS.cell}px` : i === SEQUENCE.length - 1 ? `0 ${RADIUS.cell}px ${RADIUS.cell}px 0` : 0,
                }}
              >
                <span
                  style={{
                    fontFamily: FONT.serif,
                    fontWeight: 700,
                    fontSize: FS.xl,
                    lineHeight: 1,
                    letterSpacing: "-0.02em",
                    fontVariantNumeric: "tabular-nums",
                    color: inkOn(i),
                  }}
                >
                  {counts[s.id] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", marginTop: 10 }}>
          {SEQUENCE.map((s, i) => (
            <div key={s.id} style={{ flex: 1, paddingLeft: i === 0 ? 2 : 14 }}>
              <div style={{ fontFamily: FONT.sans, fontSize: FS.md, fontWeight: active === s.id ? 600 : 500, lineHeight: 1.4, color: active === s.id ? t.ink1 : t.ink2 }}>
                {i + 1} · {s.label}
              </div>
            </div>
          ))}
        </div>
        <p style={{ ...micro(t), margin: "12px 0 0" }}>In progress — a sequence</p>
      </div>

      <div style={{ flex: "0 1 auto" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {OUTCOMES.map((o) => {
            const on = active === o.id;
            const isWon = o.id === "won";
            // Only Won is coloured. The three losses are neutral by design.
            return (
              <button
                key={o.id}
                className="desk-lift"
                onClick={() => onPick(o.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  minHeight: 40,
                  padding: "0 16px",
                  borderRadius: RADIUS.chip,
                  cursor: "pointer",
                  fontFamily: FONT.sans,
                  fontSize: FS.base,
                  fontWeight: 500,
                  background: isWon ? t.won : on ? t.sunk : t.card,
                  color: isWon ? t.card : t.ink1,
                  border: isWon ? `1px solid ${t.won}` : o.id === "no_show" ? `1px solid ${t.ink3}` : o.id === "cancelled" ? `1px dashed ${t.ink3}` : `1px solid ${t.hairline}`,
                  opacity: active && !on ? 0.5 : 1,
                }}
              >
                <span style={{ fontSize: FS.xs, lineHeight: 1 }}>{o.glyph}</span>
                {o.label} <span style={{ fontFamily: FONT.serif, fontWeight: 700, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums" }}>{counts[o.id] ?? 0}</span>
              </button>
            );
          })}
        </div>
        <p style={{ ...micro(t), margin: "12px 0 0" }}>Closed — an outcome, not a step</p>
      </div>
    </div>
  );
}

// ── milestones ──────────────────────────────────────────────────────────────

/**
 * Three states, three carriers each — so they survive colourblindness and a
 * phone in sunlight. Done: a filled square marker plus the value. Missing: a
 * tint, a ring, a full boundary and a word. Not applicable: a recessed
 * half-step with one flat rule and no text at all, so it reads as "the page
 * continues" rather than "you failed".
 */
function cellStyle(t: Tokens, state: MilestoneState): React.CSSProperties {
  if (state === "missing")
    return { background: t.clayTint, border: `1px solid ${t.clay}`, color: t.clay, borderRadius: RADIUS.cell };
  if (state === "not_applicable")
    return { background: t.sunk, border: `1px solid transparent`, color: t.ink3, borderRadius: RADIUS.cell };
  return { background: t.card, border: `1px solid ${t.hairline}`, color: t.ink1, borderRadius: RADIUS.cell };
}

/** The done mark: a small tick in the win colour. */
function DoneTick({ t, size = 14 }: { t: Tokens; size?: number }) {
  return (
    <svg viewBox="0 0 12 12" width={size} height={size} style={{ flex: "none" }}>
      <path d="M2.4 6.3l2.4 2.4 4.8-5.1" fill="none" stroke={t.won} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MilestoneCell({ t, m }: { t: Tokens; m: Milestone }) {
  const s = cellStyle(t, m.state);
  return (
    <div
      title={m.note || `${m.label}: ${m.state.replace("_", " ")}`}
      style={{ ...s, padding: "8px 12px", minHeight: 44, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 8, fontFamily: FONT.mono, fontSize: FS.base, fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }}
    >
      {m.state === "done" ? (
        <>
          <DoneTick t={t} />
          <span>{m.value || "done"}</span>
        </>
      ) : m.state === "missing" ? (
        <>
          <span style={{ width: 9, height: 9, borderRadius: 99, border: `2px solid ${t.clay}`, flex: "none" }} />
          <span style={{ fontWeight: 600 }}>{m.value || "not done"}</span>
        </>
      ) : (
        <span style={{ color: t.ink3 }}>—</span>
      )}
    </div>
  );
}

function MilestoneBoard({ t, rows }: { t: Tokens; rows: Rec[] }) {
  if (!rows.length) return <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2, margin: 0 }}>Nobody has moved in the last 3 days.</p>;
  const cols = rows[0].milestones;
  const totalMissing = rows.reduce((s, r) => s + r.missing, 0);
  const head: React.CSSProperties = { fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600, lineHeight: 1.3, color: t.ink2, textAlign: "left", borderBottom: `1px solid ${t.hairline}` };
  const rule = `1px solid ${t.hairline}`;

  return (
    <>
      <div style={{ display: "flex", gap: "8px 24px", flexWrap: "wrap", marginBottom: 16 }}>
        {([
          ["done", "Done — shows the value"],
          ["not_applicable", "Not applicable — nothing owed"],
          ["missing", "Missing — should have happened"],
        ] as [MilestoneState, string][]).map(([st, label]) => (
          <span key={st} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontFamily: FONT.sans, fontSize: FS.sm, color: t.ink2 }}>
            {st === "done" ? (
              <DoneTick t={t} />
            ) : st === "missing" ? (
              <span style={{ width: 10, height: 10, borderRadius: 99, border: `2px solid ${t.clay}`, background: t.clayTint }} />
            ) : (
              <span style={{ width: 14, height: 10, borderRadius: 3, background: t.sunk, borderBottom: `1px solid ${t.ink3}` }} />
            )}
            {label}
          </span>
        ))}
      </div>

      <div style={{ overflowX: "auto" }}>
        <table style={{ borderCollapse: "separate", borderSpacing: 0, minWidth: 980, width: "100%" }}>
          <thead>
            <tr>
              <th style={{ ...head, padding: "0 14px 10px 2px" }}>Customer</th>
              {cols.map((c, i) => (
                <th key={c.id} style={{ ...head, padding: "0 4px 10px", whiteSpace: "nowrap" }}>
                  {i + 1} {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td style={{ padding: "8px 14px 8px 2px", whiteSpace: "nowrap", verticalAlign: "middle", borderBottom: rule }}>
                  <div style={{ fontFamily: FONT.sans, fontSize: FS.md, fontWeight: 600, lineHeight: 1.3, color: t.ink1 }}>{r.name || r.email || "Unknown"}</div>
                  <div style={{ fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.4, color: t.ink3 }}>
                    {[r.city, r.sessionStart ? dayOnly(r.sessionStart).toLowerCase() : ""].filter(Boolean).join(" · ")}
                  </div>
                </td>
                {r.milestones.map((m) => (
                  <td key={m.id} style={{ padding: "8px 3px", verticalAlign: "middle", borderBottom: rule }}>
                    <MilestoneCell t={t} m={m} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Conclusion t={t}>
        {totalMissing === 0
          ? "Nothing is owed on anyone here."
          : `${totalMissing} thing${totalMissing === 1 ? "" : "s"} across ${rows.filter((r) => r.missing > 0).length} of these ${rows.length} women should have happened and hasn't.`}
      </Conclusion>
    </>
  );
}

// ── charts ──────────────────────────────────────────────────────────────────

function Scorecard({ t, rows }: { t: Tokens; rows: { k: string; failed: number; total: number; pct: number }[] }) {
  if (!rows.length)
    return <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2, margin: 0 }}>No recorded calls ingested yet — this fills in as calls are processed.</p>;
  return (
    <>
      <div style={{ display: "grid" }}>
        {rows.map((r, i) => (
          <div
            key={r.k}
            style={{ display: "grid", gridTemplateColumns: "24px minmax(0, 1fr) minmax(90px, 160px) 52px", gap: 14, alignItems: "center", minHeight: 44, borderBottom: i === rows.length - 1 ? "none" : `1px solid ${t.hairline}` }}
          >
            <span style={{ ...mono(t), fontSize: FS.xs, color: t.ink3 }}>{i + 1}</span>
            <span style={{ fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.4, fontWeight: r.pct >= 60 ? 600 : 400, color: r.pct >= 60 ? t.ink1 : t.ink2 }}>{SCORE_LABELS[r.k] ?? r.k}</span>
            <div style={{ background: t.sunk, height: 8, borderRadius: RADIUS.chip, overflow: "hidden" }}>
              <div style={{ width: `${r.pct}%`, height: "100%", background: r.pct >= 60 ? t.clay : t.ink1, borderRadius: RADIUS.chip, transition: "width .5s cubic-bezier(.16,1,.3,1)" }} />
            </div>
            <span style={{ ...mono(t), fontSize: FS.sm, color: t.ink2, textAlign: "right" }}>{r.failed}/{r.total}</span>
          </div>
        ))}
      </div>
      <Conclusion t={t}>Ranked by failure rate across every recorded call. The top rows are the habit to fix first.</Conclusion>
    </>
  );
}

/**
 * One figure on the summary card: a large number under its label. A figure
 * where high is bad sits on the amber tint; `mark` lays the highlighter under
 * the tab's one headline number.
 */
function Tile({ t, label, value, sub, bad, tone, mark }: { t: Tokens; label: string; value: string; sub?: string; bad?: boolean; tone?: string; mark?: boolean }) {
  return (
    <div
      style={{
        background: bad ? t.amberTint : "transparent",
        borderRadius: RADIUS.cell,
        padding: "14px 16px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, lineHeight: 1.4, color: t.ink2 }}>{label}</span>
        {bad ? (
          <span style={{ fontFamily: FONT.sans, fontSize: FS.xs, fontWeight: 600, lineHeight: 1.3, color: t.amber, border: `1px solid ${t.amber}`, borderRadius: RADIUS.chip, padding: "1px 8px" }}>high is bad</span>
        ) : null}
      </div>
      <div style={{ fontFamily: FONT.serif, fontWeight: 700, fontVariantNumeric: "tabular-nums", fontSize: FS.x3, lineHeight: 1.15, marginTop: 8, color: tone ?? t.ink1, letterSpacing: "-0.02em" }}>
        <span className={mark ? "desk-mark" : undefined}>{value}</span>
      </div>
      {sub ? <div style={{ fontFamily: FONT.sans, fontSize: FS.xs, color: t.ink2, marginTop: 6, lineHeight: 1.45 }}>{sub}</div> : null}
    </div>
  );
}

// ── timeline ────────────────────────────────────────────────────────────────

function Timeline({ t, events }: { t: Tokens; events: Ev[] }) {
  if (!events.length) return <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2 }}>Nothing recorded yet.</p>;
  const SRC: Record<string, string> = {
    booked: "CAL.COM · BOOKING",
    cancelled: "CAL.COM · CANCELLED",
    quiz: "INTAKE FORM",
    call: "RECORDED CALL",
    payment: "PAYMENT GATEWAY",
  };
  return (
    <div>
      {events.map((e, i) => {
        const day = dayOnly(e.at);
        const newDay = i === 0 || dayOnly(events[i - 1].at) !== day;
        const isMsg = e.kind === "message_in" || e.kind === "message_out";
        const out = e.kind === "message_out";
        return (
          <div key={i}>
            {newDay ? <p style={{ ...micro(t), fontWeight: 600, margin: "20px 0 10px" }}>{day}</p> : null}
            <div style={{ display: "grid", gridTemplateColumns: "72px 1fr", gap: 14, paddingBottom: 14 }}>
              <span style={{ ...mono(t), fontSize: FS.xs, color: t.ink3, paddingTop: 3 }}>
                {new Date(e.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true }).toLowerCase()}
              </span>
              <div style={{ minWidth: 0 }}>
                {isMsg ? (
                  <div style={{ display: "flex", justifyContent: out ? "flex-end" : "flex-start" }}>
                    <div style={{ maxWidth: "82%" }}>
                      <div style={{ ...micro(t), fontSize: FS.xs, color: t.ink3, marginBottom: 4, textAlign: out ? "right" : "left" }}>{out ? "You →" : "← Her"}</div>
                      <div
                        style={{
                          background: out ? t.sunk : t.card,
                          border: `1px solid ${t.hairline}`,
                          borderRadius: RADIUS.cell,
                          padding: "10px 14px",
                          fontFamily: FONT.sans,
                          fontSize: FS.base,
                          lineHeight: 1.5,
                          color: t.ink1,
                          whiteSpace: "pre-wrap",
                        }}
                      >
                        {e.body || e.title}
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ ...micro(t), fontSize: FS.xs, color: t.ink3, marginBottom: 4 }}>{SRC[e.kind] ?? e.kind.toUpperCase()}</div>
                    <div style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink1, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                      {e.body || e.title}
                    </div>
                    {e.meta && Object.keys(e.meta).length ? (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                        {Object.entries(e.meta).map(([k, v]) => {
                          const bad = k === "droppedTo" || k === "discountAt";
                          return (
                            <span key={k} style={{ fontFamily: FONT.mono, fontSize: FS.xs, lineHeight: 1.4, color: bad ? t.clay : t.ink2, background: bad ? t.clayTint : t.sunk, border: `1px solid ${bad ? t.clay : t.hairline}`, borderRadius: RADIUS.chip, padding: "3px 10px" }}>
                              {k}: {v}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── page ────────────────────────────────────────────────────────────────────

export default function Pipeline({ dark = false }: { dark?: boolean }) {
  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;

  const [key, setKey] = useState<string | null>(null);
  const [entry, setEntry] = useState("");
  const [records, setRecords] = useState<Rec[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [stageFilter, setStageFilter] = useState<Stage | null>(null);
  const [view, setView] = useState<"urgent" | "all">("urgent");
  const [timeline, setTimeline] = useState<Record<string, Ev[] | "loading">>({});
  // Business numbers come from the one metrics layer, over the shared range.
  const [days, setDays] = useRange();
  const metrics = useMetrics(key, days);
  const m = metrics.data?.summary;
  const cl = metrics.data?.checklist;
  // A funnel bar narrows the cards to the women it counts (lib/next-action inJourneyBar).
  const [bar, setBar] = useState<FunnelStage | null>(null);
  const [notice, setNotice] = useState("");
  const ink = inkOf(dark);
  // The clock the cards count down against, ticked by state, never read in render.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const sync = () => setKey(readAdminKey() || null);
    sync();
    // A key entered on another tab of the panel unlocks this one too.
    window.addEventListener(ADMIN_KEY_EVENT, sync);
    return () => window.removeEventListener(ADMIN_KEY_EVENT, sync);
  }, []);

  const load = useCallback(async (k: string) => {
    setErr("");
    try {
      const res = await fetch("/api/admin/crm", { headers: { "x-admin-key": k } });
      if (res.status === 401) {
        clearAdminKey();
        setKey(null);
        setErr("That key was rejected.");
        return;
      }
      const json = (await res.json()) as { records: Rec[]; warnings: string[] };
      if (res.ok) markOwnerDevice();
      setRecords(json.records ?? []);
      setWarnings(json.warnings ?? []);
    } catch {
      setErr("Could not reach the pipeline feed.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (key) void load(key);
  }, [key, load]);

  // A press that changed her card reloads the feed, once, a moment later.
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); }, []);
  const hooks: CardHooks = useMemo(
    () => ({
      adminKey: key ?? "",
      onChanged: () => {
        if (reloadTimer.current) clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(() => { if (key) void load(key); }, 2500);
      },
      onNotice: setNotice,
    }),
    [key, load],
  );

  const openLead = useCallback(
    async (r: Rec) => {
      const isOpen = open === r.key;
      setOpen(isOpen ? null : r.key);
      if (isOpen || !key || timeline[r.key]) return;
      setTimeline((x) => ({ ...x, [r.key]: "loading" }));
      const qs = r.bookingUid ? `uid=${encodeURIComponent(r.bookingUid)}` : `phone=${encodeURIComponent(r.phone)}`;
      try {
        const res = await fetch(`/api/admin/crm/timeline?${qs}`, { headers: { "x-admin-key": key } });
        const json = (await res.json()) as { events: Ev[] };
        setTimeline((x) => ({ ...x, [r.key]: json.events ?? [] }));
      } catch {
        setTimeline((x) => ({ ...x, [r.key]: [] }));
      }
    },
    [open, key, timeline],
  );

  const counts = useMemo(() => {
    const c = {} as Record<Stage, number>;
    for (const r of records ?? []) c[r.stage] = (c[r.stage] ?? 0) + 1;
    return c;
  }, [records]);

  // "Needs you now" is the ONE action list (lib/journey), the same count and the
  // same items Analytics and Today show. It used to be this screen's own count
  // of "urgent" cards, and "nothing overdue" meant only "no agreed-but-unpaid".
  const na = metrics.data?.journey.needsAction;
  const pl = metrics.data?.journey.pipeline;

  // The funnel counts each woman once, by the furthest step she ever reached —
  // never by where she sits now — so Attended can never be below Won.
  const funnel = useMemo(() => metrics.data?.journey.funnel ?? [], [metrics.data]);
  // The window the server counted with, so a bar's filter shows exactly its women.
  const funnelWindow = useMemo(() => windowFor(days, Date.parse(metrics.data?.generatedAt ?? "") || nowMs), [days, metrics.data, nowMs]);
  const funnelInferred = funnel.reduce((n, s) => n + (s.inferred ?? 0), 0);
  const funnelWorst = useMemo(() => {
    let w = { label: "", drop: 0, from: 0 };
    funnel.forEach((s, i) => {
      if (i === 0) return;
      const drop = funnel[i - 1].n - s.n;
      if (drop > w.drop) w = { label: s.label, drop, from: funnel[i - 1].n };
    });
    return w;
  }, [funnel]);

  const weakest = useMemo(
    () => (cl?.checks ?? []).map((c) => ({ k: c.key, failed: c.missed, total: c.total, pct: Math.round((100 * c.missed) / c.total) })),
    [cl],
  );

  const recent = useMemo(
    () => [...(records ?? []).filter((r) => r.recent)].sort((a, b) => b.missing - a.missing).slice(0, 12),
    [records],
  );

  const shown = useMemo(() => {
    const all = (records ?? []).filter((r) => !bar || (r.card && inJourneyBar(r.card, bar, funnelWindow)));
    const list = stageFilter ? all.filter((r) => r.stage === stageFilter) : all;
    // "Needs you first" is exactly the action list: oldest wait first.
    if (!stageFilter && !bar && view === "urgent") {
      return list.filter((r) => r.action).sort((a, b) => b.action!.waitMin - a.action!.waitMin);
    }
    const rank = (r: Rec) => (r.action ? 0 : r.nextAction.urgency === "now" ? 1 : r.nextAction.urgency === "today" ? 2 : 3);
    return [...list].sort((a, b) => rank(a) - rank(b) || (b.action?.waitMin ?? 0) - (a.action?.waitMin ?? 0) || (b.score ?? -1) - (a.score ?? -1));
  }, [records, stageFilter, view, bar, funnelWindow]);

  if (!key) {
    return (
      <div style={{ display: "grid", placeItems: "center", minHeight: "60vh", padding: 24 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const k = entry.trim();
            if (!k) return;
            saveAdminKey(k);
            setKey(k);
          }}
          style={{ display: "grid", gap: 14, width: "min(380px,100%)", background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, boxShadow: cardShadow(t), padding: "28px 28px 24px" }}
        >
          <h2 style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.x2, lineHeight: 1.2, letterSpacing: "-0.02em", color: t.ink1 }}>Practice</h2>
          <p style={{ margin: 0, fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2 }}>Enter the admin key.</p>
          <input
            type="password"
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            style={{ background: t.card, border: `1px solid ${t.ink3}`, color: t.ink1, minHeight: 46, boxSizing: "border-box", padding: "0 14px", borderRadius: RADIUS.cell, fontSize: FS.md, fontFamily: FONT.sans }}
          />
          <button
            type="submit"
            className="desk-lift"
            style={{ background: t.action, color: t.onAction, border: 0, minHeight: 46, padding: "0 22px", borderRadius: RADIUS.chip, fontSize: FS.base, fontWeight: 600, fontFamily: FONT.sans, cursor: "pointer", boxShadow: `0 6px 16px -8px ${t.shadow}` }}
          >
            Unlock
          </button>
          {err ? <p style={{ color: t.clay, fontSize: FS.base, margin: 0, fontFamily: FONT.sans }}>{err}</p> : null}
        </form>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 24 }}>
      {warnings.length ? (
        <div style={{ background: t.amberTint, borderRadius: RADIUS.card, padding: "14px 20px", fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      ) : null}

      {notice ? (
        <div style={{ background: t.amberTint, borderRadius: RADIUS.card, padding: "10px 12px 10px 20px", fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink1, display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <Button t={t} variant="quiet" size="sm" onClick={() => setNotice("")}>Close</Button>
        </div>
      ) : null}

      {/* The shared range. Moving it here moves Today and Analytics too. */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ ...micro(t), marginRight: 4 }}>Numbers for</span>
        {RANGE_CHOICES.map((d) => (
          <button
            key={d}
            className="desk-lift"
            onClick={() => setDays(d)}
            style={pill(t, days === d)}
          >
            {rangeLabel(d)}
          </button>
        ))}
        {metrics.error ? <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, color: t.clay }}>numbers unavailable: {metrics.error}</span> : null}
      </div>

      <Card t={t} className="desk-rise desk-rise-1">
        <SectionTitle t={t} aside={`${rangeLabel(days)} · tap a bar to see who`}>Where they fall out</SectionTitle>
        <StageFunnel
          t={t}
          stages={funnel.map((s) => ({ key: s.stage, label: s.label, count: s.n }))}
          ariaLabel="Where they fall out"
          onSelect={(k) => setBar((b) => (b === k ? null : (k as FunnelStage)))}
        />
        <Conclusion t={t}>
          {days === 0 ? "Every woman who came in" : `Women who came in over the last ${days} days`}, counted by the furthest step each reached.
          {funnelInferred > 0 ? " Some steps are inferred from a later one: a sale proves the call and the price." : ""}
          {funnelWorst.drop > 0 ? (
            <>
              {" "}Biggest single loss: <strong style={{ color: t.ink1 }}>{funnelWorst.drop} of {funnelWorst.from}</strong> never reached {funnelWorst.label.toLowerCase()}.
            </>
          ) : null}
        </Conclusion>
      </Card>

      <Card t={t} className="desk-rise desk-rise-2" style={{ padding: "12px 12px", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 4 }}>
        <Tile t={t} label="Needs you now" value={na ? String(na.count) : "…"} tone={na?.count ? t.clay : t.ink1} bad={!!na?.overdue}
          sub={!na ? "loading" : na.overdue > 0 ? `${na.overdue} overdue — waiting over 6 hr` : na.count ? "none overdue yet" : "nothing waiting"} />
        <Tile t={t} label="In pipeline" mark value={pl ? String(pl.inPipeline) : "…"} sub="open — not won, lost or dormant" />
        <Tile t={t} label="Nurture" value={pl ? String(pl.nurture) : "…"} sub="30 days quiet · kept, not deleted" />
        <Tile t={t} label="Leads" value={m ? String(m.leads) : "…"} sub={m ? `${m.booked} booked · ${pct(m.leadToBooked)}` : "loading"} />
        <Tile t={t} label="Show-up rate" value={m ? pct(m.showUpRate) : "…"} bad={!!m && m.showUpRate !== null && m.showUpRate < 0.6} tone={t.ink1}
          sub={m ? `${m.attended} came · ${m.noShow} no-show${m.attendanceUnknown ? ` · ${m.attendanceUnknown} unknown` : ""}` : "loading"} />
        <Tile t={t} label="Won" value={m ? String(m.won) : "…"} tone={t.won} sub={m ? (m.revenue ? `${rupees(m.revenue)} collected` : "no programme sales") : "loading"} />
        <Tile t={t} label="Avg price pitched" value={cl?.pitched.avgPrice ? rupee(cl.pitched.avgPrice) : "—"} sub={`across ${cl?.pitched.calls ?? 0} priced call${cl?.pitched.calls === 1 ? "" : "s"}`} />
        <Tile t={t} label="Discounted" value={cl?.pitched.calls ? `${cl.pitched.discounted}/${cl.pitched.calls}` : "—"} bad={(cl?.pitched.discounted ?? 0) > 0} tone={cl?.pitched.discounted ? t.amber : t.ink1} sub="calls where you came down" />
        <Tile t={t} label="Avg misses" value={cl?.avgMisses != null ? `${cl.avgMisses}/10` : "—"} bad={(cl?.avgMisses ?? 0) >= 4} tone={cl?.avgMisses != null ? t.amber : t.ink1} sub="checks missed per call" />
      </Card>

      <Card t={t} className="desk-rise desk-rise-3">
        <SectionTitle t={t} aside={stageFilter ? undefined : "where each woman is now · click to filter"}>
          Where everyone is
        </SectionTitle>
        {stageFilter ? (
          <button
            onClick={() => setStageFilter(null)}
            className="desk-lift"
            style={{ ...pill(t), float: "right", marginTop: -56 }}
          >
            Clear filter
          </button>
        ) : null}
        <StageFlow t={t} dark={dark} counts={counts} active={stageFilter} onPick={(s) => setStageFilter(stageFilter === s ? null : s)} />
      </Card>

      <Card t={t} className="desk-rise desk-rise-4">
        <SectionTitle t={t} aside={`${recent.length} women · hover a cell for why`}>Last 3 days</SectionTitle>
        <MilestoneBoard t={t} rows={recent} />
      </Card>

      <Card t={t} className="desk-rise desk-rise-5">
        <SectionTitle t={t}>What you fail most on calls</SectionTitle>
        <Scorecard t={t} rows={weakest} />
      </Card>

      <div style={{ display: "flex", gap: "10px 12px", alignItems: "center", flexWrap: "wrap", marginTop: 16 }}>
        <span style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, lineHeight: 1.2, letterSpacing: "-0.01em", color: t.ink1 }}>
          Your people · {shown.length} shown{bar ? ` · in ${funnel.find((s) => s.stage === bar)?.label ?? bar}` : ""}
        </span>
        {bar ? (
          <Button t={t} variant="quiet" size="sm" onClick={() => setBar(null)}>
            Show all
          </Button>
        ) : null}
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {(["urgent", "all"] as const).map((v) => (
            <button
              key={v}
              onClick={() => {
                setView(v);
                setStageFilter(null);
              }}
              className="desk-lift"
              style={pill(t, view === v && !stageFilter)}
            >
              {v === "urgent" ? "Needs you first" : "Everyone"}
            </button>
          ))}
          <button className="desk-lift" onClick={() => key && load(key)} style={pill(t)}>
            Refresh
          </button>
        </span>
      </div>

      {!records ? (
        <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2, margin: 0 }}>Loading…</p>
      ) : shown.length === 0 ? (
        <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2, margin: 0 }}>Nothing here — try “Everyone”.</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
          {shown.map((r) => {
            const isOpen = open === r.key;
            const tl = timeline[r.key];
            const drop =
              r.call?.pricePitched && r.call?.lowestPriceSaid && r.call.lowestPriceSaid < r.call.pricePitched
                ? Math.round((100 * (r.call.pricePitched - r.call.lowestPriceSaid)) / r.call.pricePitched)
                : null;
            const facts = (
              <>
                <div style={{ marginTop: 10, fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink2, display: "flex", gap: "4px 18px", flexWrap: "wrap" }}>
                  {r.city ? <span>{r.city}</span> : null}
                  {r.score != null ? <span style={mono(t)}>score {r.score}</span> : null}
                  {r.call?.pricePitched != null ? (
                    <span style={mono(t)}>
                      pitched {rupee(r.call.pricePitched)}
                      {drop != null ? <span style={{ color: t.clay }}> ↓ {rupee(r.call.lowestPriceSaid)} (you dropped {drop}%)</span> : null}
                    </span>
                  ) : null}
                  {r.budget ? <span>she said {r.budget}</span> : null}
                  {r.paid ? <span style={{ color: t.won, fontWeight: 600 }}>paid {rupee(r.paidAmount)}</span> : null}
                  {r.call?.scorecardFailed != null ? (
                    <span style={{ color: r.call.scorecardFailed >= 5 ? t.clay : t.ink2 }}>{r.call.scorecardFailed}/10 checks missed</span>
                  ) : null}
                  {r.furthest !== r.stage && r.furthest !== "new" ? (
                    <span title={r.inferredStages.length ? `Inferred: ${r.inferredStages.join(", ")}` : undefined}>
                      got as far as {r.furthest}
                      {r.inferredStages.length ? " *" : ""}
                    </span>
                  ) : null}
                </div>
                {r.call?.objection ? (
                  <div style={{ marginTop: 8, fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>
                    <span style={{ ...micro(t), fontWeight: 600, color: t.ink1, marginRight: 8 }}>Blocker</span>
                    {r.call.objection}
                  </div>
                ) : null}
              </>
            );

            const details = isOpen ? (
              <div style={{ marginTop: 12, borderTop: `1px solid ${t.hairline}` }}>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", padding: "16px 0", borderBottom: `1px solid ${t.hairline}` }}>
                  {r.call?.fathomUrl ? (
                    <a href={r.call.fathomUrl} target="_blank" rel="noreferrer" className="desk-lift" style={ghost(t)}>
                      Open recording
                    </a>
                  ) : null}
                  {r.email ? (
                    <a href={`mailto:${r.email}`} className="desk-lift" style={ghost(t)}>
                      Email
                    </a>
                  ) : null}
                </div>

                {/* A sale for a woman who is not on Today: the same control her card shows there. */}
                {r.saleRow && !r.card?.paidAsk ? (
                  <div style={{ padding: "16px 0", borderBottom: `1px solid ${t.hairline}` }}>
                    <PaidControl
                      t={t}
                      hooks={hooks}
                      nowMs={nowMs}
                      callFacts={!!r.call?.attended}
                      ask={{
                        row: r.saleRow,
                        leadId: r.saleIdent?.leadId ?? "",
                        phoneLast4: r.saleIdent?.phoneLast4 ?? "",
                        pitched: r.call?.pricePitched ?? 0,
                        objection: r.call?.objection ?? "",
                        daysSince: Math.max(0, Math.floor((nowMs - (Date.parse(r.call?.occurredAt || r.sessionStart) || nowMs)) / 86_400_000)),
                        dmPresent: "",
                        // One sale, one place (lib/sale-place). This feed carries the row's Lead ID and
                        // not its Status; /api/admin/mark reads both and has the last word.
                        noQuizRow: !isQuizRow({ leadId: r.saleIdent?.leadId ?? "", status: "" }),
                      }}
                    />
                  </div>
                ) : null}

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", columnGap: 32 }}>
                  <div style={{ padding: "24px 4px 12px" }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
                      <h4 style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, lineHeight: 1.2, letterSpacing: "-0.01em", color: t.ink1 }}>The ten checks</h4>
                      {r.call?.scorecardFailed != null ? (
                        <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, color: t.ink2 }}>
                          {r.call.scorecardFailed} missed · {10 - r.call.scorecardFailed} held
                        </span>
                      ) : null}
                    </div>
                    {r.call?.scorecard ? (
                      <div style={{ display: "grid", gap: 0 }}>
                        {Object.entries(r.call.scorecard)
                          .sort((a, b) => Number(a[1].passed) - Number(b[1].passed))
                          .map(([k, v]) => (
                            <div key={k} style={{ display: "grid", gridTemplateColumns: "64px 1fr", gap: 12, padding: "12px 0", borderBottom: `1px solid ${t.hairline}` }}>
                              <span style={{ ...micro(t), fontWeight: 600, color: v.passed ? t.ink3 : t.clay, paddingTop: 1 }}>{v.passed ? "Held" : "Missed"}</span>
                              <div>
                                <div style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: v.passed ? 400 : 600, color: v.passed ? t.ink2 : t.ink1, lineHeight: 1.45 }}>{SCORE_LABELS[k] ?? k}</div>
                                {v.evidence ? (
                                  <div style={{ marginTop: 4, fontFamily: FONT.sans, fontStyle: "italic", fontSize: FS.sm, color: t.ink2, lineHeight: 1.5 }}>{v.evidence}</div>
                                ) : null}
                              </div>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2 }}>No recorded call ingested for her yet.</p>
                    )}
                  </div>

                  <div style={{ padding: "24px 4px 12px" }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 4, flexWrap: "wrap" }}>
                      <h4 style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, lineHeight: 1.2, letterSpacing: "-0.01em", color: t.ink1 }}>Her whole story</h4>
                      <span style={{ fontFamily: FONT.sans, fontSize: FS.xs, color: t.ink3 }}>booking · intake · WhatsApp · call · payment</span>
                    </div>
                    {tl === "loading" ? (
                      <p style={{ fontFamily: FONT.sans, fontSize: FS.base, color: t.ink2 }}>Loading…</p>
                    ) : (
                      <Timeline t={t} events={(tl as Ev[]) ?? []} />
                    )}
                  </div>
                </div>
              </div>
            ) : null;

            // A record from a feed that predates her card still renders, as before, minus the buttons.
            if (!r.card) {
              return (
                <Card key={r.key} t={t} style={{ padding: "20px 24px" }}>
                  <strong style={{ fontFamily: FONT.sans, fontSize: FS.lg, fontWeight: 600, lineHeight: 1.3, color: t.ink1 }}>{r.name || r.email || "Unknown"}</strong>
                  {facts}
                </Card>
              );
            }
            return (
              <JourneyCard key={r.key} t={t} ink={ink} card={r.card} hooks={hooks} nowMs={nowMs}>
                {facts}
                <div style={{ marginTop: 6, marginLeft: -6 }}>
                  <Button t={t} variant="quiet" size="sm" onClick={() => void openLead(r)}>
                    {isOpen ? "Hide her details" : "Her details"}
                  </Button>
                </div>
                {details}
              </JourneyCard>
            );
          })}
        </div>
      )}

      {/* A programme sale for a woman with no row here. Always saved only, never sent to Meta. */}
      <OldSaleForm t={t} hooks={hooks} nowMs={nowMs} />
    </div>
  );
}

const ghost = (t: Tokens): React.CSSProperties => pill(t);

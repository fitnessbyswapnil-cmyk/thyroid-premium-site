"use client";

/**
 * AnalyticsOverview — the top of the Analytics tab: four questions, each
 * answered in plain words, before any chart.
 *
 *   1. In one line     spend → leads → booked → showed → clients, and payback.
 *   2. Women moving    the six-step journey (lib/next-action DROP_STEPS) as one
 *      forward         track: how many reached each step, where the most stop,
 *                      and every woman with her own steps, the one she is on now
 *                      ringed in the action red. Press a step to see who is there.
 *   3. Ads             cost per booked call, and the ads to keep or stop.
 *   4. Money           programme money collected, payback and what is still
 *                      possible from calls ahead.
 *   5. Automation      WhatsApp sending and receiving, the Cal.com sync and the
 *                      ads feed, in one word each.
 *
 * Every number is handed in by AnalyticsDashboard from lib/metrics, the ad
 * verdicts (lib/ad-outcomes) and the WhatsApp status route, or read from the
 * Today feed (/api/admin/today), which builds its cards and drop-off bars on
 * the server. This file works out no business number of its own and writes
 * nothing: its only request is that one GET.
 */

import { useEffect, useMemo, useState, type JSX } from "react";
import { FONT, FS, SP, RADIUS, EASE, stageRamp, type Tokens } from "./tokens";
import { StatusPill, type PillTone } from "./ui/StatusPill";
import { JourneySteps } from "./ui/JourneySteps";
import { ReportButton, ScoreChip } from "./ui/LeadExtras";
import { DROP_STEPS, inDropBar, type ClientCard, type DropKey, type FunnelBar } from "@/lib/next-action";

export type OverviewCounts = { leads: number; booked: number; attended: number; won: number };

export type OverviewMoney = {
  spend: number;
  spendIsManual: boolean;
  revenue: number;
  roas: number | null;
  pipeline: number | null;
  costPerBookedCall: number | null;
  windowLabel: string;
};

/** One ad with the verdict lib/ad-outcomes gave it ("SCALE", "KILL", "WATCH", "LEARNING", or "–"). */
export type OverviewAd = { name: string; verdict: string; why: string };

export type OverviewHealth = {
  /** null while the WhatsApp status route has not answered. */
  sending: "ok" | "not_configured" | null;
  receiving: "ok" | "never_received" | "not_configured" | "unknown" | null;
  lastOutboundAt: string;
  lastInboundAt: string;
  calError: string;
  adsError: string;
};

type Feed = { generatedAt?: string; cards?: ClientCard[]; dropFunnel?: { days: number; bars: FunnelBar[] } };

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/** "2:07 pm" today, "9 Dec, 2:07 pm" otherwise, in IST. "" when there is no time. */
function whenLabel(iso: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const time = d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
  return day(d) === day(new Date()) ? `today, ${time}` : `${d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}, ${time}`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "·";
}

/** The step that loses the most women, as a share of the step before it. Null with too few to say. */
function biggestDrop(bars: FunnelBar[]): { from: string; to: string; lostPct: number; lost: number } | null {
  let best: { from: string; to: string; lostPct: number; lost: number } | null = null;
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].count;
    const lost = prev - bars[i].count;
    if (prev < 3 || lost <= 0) continue;
    const lostPct = Math.round((lost / prev) * 100);
    if (!best || lostPct > best.lostPct) best = { from: bars[i - 1].label, to: bars[i].label, lostPct, lost };
  }
  return best;
}

// ── Small pieces ─────────────────────────────────────────────────────────────

function Card({ t, children, className, style }: { t: Tokens; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <section
      className={className}
      style={{
        background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card,
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`,
        padding: "24px clamp(18px, 3vw, 28px)", minWidth: 0, ...style,
      }}
    >
      {children}
    </section>
  );
}

function Question({ t, children, pill }: { t: Tokens; children: React.ReactNode; pill?: { tone: PillTone; label: string } }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: SP[2], flexWrap: "wrap", marginBottom: SP[3] }}>
      <h2 style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.3, color: t.ink1, margin: 0, textWrap: "balance" }}>
        {children}
      </h2>
      {pill && <StatusPill t={t} tone={pill.tone}>{pill.label}</StatusPill>}
    </div>
  );
}

function Figure({ t, value, label, marked = false }: { t: Tokens; value: string; label: string; marked?: boolean }) {
  return (
    <div style={{ display: "grid", gap: 2 }}>
      <span style={{ fontFamily: FONT.serif, fontSize: FS.x3, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1, color: t.ink1, fontVariantNumeric: "tabular-nums" }}>
        <span className={marked ? "desk-mark" : undefined}>{value}</span>
      </span>
      <span style={{ fontSize: FS.sm, color: t.ink2, lineHeight: 1.45 }}>{label}</span>
    </div>
  );
}

function Line({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return <p style={{ fontSize: FS.base, color: t.ink2, lineHeight: 1.55, margin: `${SP[3]}px 0 0` }}>{children}</p>;
}

// ── 1. The one-line summary ──────────────────────────────────────────────────

function OneLine({ t, rangeText, counts, money }: { t: Tokens; rangeText: string; counts: OverviewCounts | null; money: OverviewMoney | null }) {
  const steps: { value: string; label: string }[] = [];
  if (money && money.spend > 0) steps.push({ value: inr(money.spend), label: "spent on ads" });
  steps.push(
    { value: String(counts?.leads ?? "–"), label: counts?.leads === 1 ? "lead" : "leads" },
    { value: String(counts?.booked ?? "–"), label: "calls booked" },
    { value: String(counts?.attended ?? "–"), label: "showed up" },
    { value: String(counts?.won ?? "–"), label: counts?.won === 1 ? "new client" : "new clients" },
  );
  const payback = money?.roas != null && money.spend > 0 ? `${money.roas.toFixed(1)}×` : null;
  return (
    <Card t={t} className="desk-rise desk-rise-1">
      <p style={{ fontSize: FS.sm, fontWeight: 600, color: t.ink2, margin: `0 0 ${SP[2]}px` }}>{rangeText}, in one line</p>
      <ol aria-label="Your funnel in one line" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: `${SP[2]}px ${SP[1]}px` }}>
        {steps.map((s, i) => (
          <li key={s.label} style={{ display: "inline-flex", alignItems: "baseline", gap: SP[1] }}>
            {i > 0 && <span aria-hidden="true" style={{ color: t.ink3, fontSize: FS.lg, margin: `0 ${SP[1]}px` }}>→</span>}
            <span style={{ fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, letterSpacing: "-0.02em", color: t.ink1, fontVariantNumeric: "tabular-nums" }}>{s.value}</span>
            <span style={{ fontSize: FS.md, color: t.ink2 }}>{s.label}</span>
          </li>
        ))}
      </ol>
      {payback && (
        <p style={{ fontSize: FS.md, color: t.ink1, margin: `${SP[3]}px 0 0`, lineHeight: 1.5 }}>
          Every ₹1 on ads brought back <strong className="desk-mark" style={{ fontWeight: 700 }}>₹{money!.roas!.toFixed(1)}</strong>.
        </p>
      )}
    </Card>
  );
}

// ── 2. Women moving forward ──────────────────────────────────────────────────

function StageRail({ t, bars, selected, onSelect, hereNow, dropAt }: {
  t: Tokens;
  bars: FunnelBar[];
  selected: DropKey | null;
  onSelect: (k: DropKey | null) => void;
  hereNow: Record<string, number>;
  /** The step after which the most women stop, flagged on its tile. */
  dropAt: string | null;
}) {
  const ramp = stageRamp(t);
  const first = bars[0]?.count ?? 0;
  return (
    <div role="radiogroup" aria-label="Journey steps: press one to see who is there now" className="ov-rail" style={{ display: "grid", gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`, gap: SP[1] }}>
      {bars.map((b, i) => {
        const on = selected === b.key;
        const prev = i > 0 ? bars[i - 1].count : null;
        const kept = prev && prev > 0 ? Math.round((b.count / prev) * 100) : null;
        // The darker three steps of the ramp, so even the first bar reads on its track.
        const fill = ramp[Math.min(ramp.length - 1, 1 + Math.floor((i / Math.max(1, bars.length - 1)) * (ramp.length - 2)))];
        const flagged = dropAt === b.label;
        const now = hereNow[b.key] ?? 0;
        const width = first > 0 ? Math.max(6, Math.round((b.count / first) * 100)) : 0;
        return (
          <button
            key={b.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onSelect(on ? null : (b.key as DropKey))}
            className="ov-step"
            style={{
              textAlign: "left", cursor: "pointer", minWidth: 0, minHeight: 132, display: "grid", alignContent: "space-between", gap: SP[2],
              padding: "14px 14px 12px", borderRadius: RADIUS.cell, fontFamily: FONT.sans,
              background: on ? t.card : flagged ? t.amberTint : t.sunk,
              border: `2px solid ${on ? t.action : flagged ? t.amber : "transparent"}`,
              boxShadow: on ? `0 2px 4px ${t.shadowSoft}, 0 14px 28px -14px ${t.shadow}` : "none",
              transition: `background-color 0.2s ${EASE}, border-color 0.2s ${EASE}, box-shadow 0.25s ${EASE}, transform 0.25s ${EASE}`,
            }}
          >
            <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: SP[1], minWidth: 0 }}>
              <span style={{ fontSize: FS.sm, fontWeight: 700, color: on ? t.action : t.ink1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {i + 1}. {b.label}
              </span>
            </span>
            <span style={{ fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, lineHeight: 1, color: t.ink1, fontVariantNumeric: "tabular-nums" }}>{b.count}</span>
            <span aria-hidden="true" style={{ display: "block", height: 6, borderRadius: RADIUS.chip, background: t.hairline, overflow: "hidden" }}>
              <span className="desk-fill" style={{ display: "block", height: "100%", width: `${width}%`, background: fill, borderRadius: RADIUS.chip }} />
            </span>
            <span style={{ display: "grid", gap: 2, fontSize: FS.xs, lineHeight: 1.35 }}>
              <span style={{ color: flagged ? t.amber : t.ink2, fontWeight: flagged ? 600 : 400 }}>
                {kept === null ? "reached this step" : flagged ? `${kept}% kept · biggest drop` : `${kept}% kept`}
              </span>
              <span style={{ color: now ? t.ink1 : t.ink2, fontWeight: now ? 600 : 400 }}>{now ? `${now} here now` : "nobody here now"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function WomanRow({ t, c, adminKey }: { t: Tokens; c: ClientCard; adminKey: string }) {
  return (
    <li className="ov-woman" style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: `${SP[1]}px ${SP[3]}px`, alignItems: "start", padding: "16px 4px", borderTop: `1px solid ${t.hairline}` }}>
      <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: "50%", display: "grid", placeItems: "center", background: t.tealFill1, color: t.teal, fontWeight: 700, fontSize: FS.sm }}>
        {initials(c.name)}
      </span>
      <div style={{ display: "grid", gap: SP[2], minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: SP[2], flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: SP[2], flexWrap: "wrap" }}>
              <p style={{ fontSize: FS.md, fontWeight: 700, color: t.ink1, margin: 0, lineHeight: 1.3 }}>{c.name || "No name"}</p>
              <ScoreChip t={t} score={c.score} band={c.lead?.band} parts={c.lead?.parts} />
            </div>
            {c.context && <p style={{ fontSize: FS.sm, color: t.ink2, margin: "2px 0 0", lineHeight: 1.45 }}>{c.context}</p>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: SP[2], flexWrap: "wrap" }}>
            <ReportButton t={t} adminKey={adminKey} name={c.name} report={c.report} reportPending={c.reportPending} />
            <StatusPill t={t} tone={c.status.tone}>{c.status.label}</StatusPill>
          </div>
        </div>
        <JourneySteps t={t} steps={c.steps} ariaLabel={`${c.name || "Her"}: journey`} />
      </div>
    </li>
  );
}

const LIST_FIRST = 6;

function MovingForward({ t, adminKey, days }: { t: Tokens; adminKey: string; days: number }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  // When the feed arrived, the window's end if the feed carries no generatedAt.
  const [fetchedAt, setFetchedAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<DropKey | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch(`/api/admin/today?days=${days}`, { headers: { "x-admin-key": adminKey }, cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const next = (await r.json()) as Feed;
        if (live) { setFeed(next); setFetchedAt(Date.now()); setFailed(false); }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [adminKey, days]);

  const bars = useMemo(() => feed?.dropFunnel?.bars ?? DROP_STEPS.map((s) => ({ key: s.key, label: s.label, count: 0 })), [feed]);

  // The women in this range's cohort, the same window the bars count.
  const women = useMemo(() => {
    const cards = feed?.cards ?? [];
    const generated = Date.parse(feed?.generatedAt ?? "") || fetchedAt;
    const span = feed?.dropFunnel?.days ?? days;
    const w = { from: span > 0 ? generated - span * 86_400_000 : null, to: generated + 1 };
    const rank = Object.fromEntries(DROP_STEPS.map((s, i) => [s.key, i])) as Record<DropKey, number>;
    return cards
      .filter((c) => inDropBar(c, "lead", w))
      .sort((a, b) => rank[b.drop] - rank[a.drop] || a.rank - b.rank);
  }, [feed, days, fetchedAt]);

  const hereNow = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of women) out[c.drop] = (out[c.drop] ?? 0) + 1;
    return out;
  }, [women]);

  const shown = selected ? women.filter((c) => c.drop === selected) : women;
  const visible = showAll ? shown : shown.slice(0, LIST_FIRST);
  const drop = biggestDrop(bars);
  const selectedLabel = DROP_STEPS.find((s) => s.key === selected)?.label ?? "";

  return (
    <Card t={t} className="desk-rise desk-rise-2">
      <Question t={t} pill={drop ? { tone: "attention", label: `Most stop before ${drop.to}` } : undefined}>
        Are women moving forward?
      </Question>

      {failed && !feed ? (
        <p role="status" style={{ fontSize: FS.base, color: t.clay, margin: 0 }}>Could not load the journey. It tries again when you change the range.</p>
      ) : !feed ? (
        <div aria-busy="true" style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: SP[1] }} className="ov-rail">
          {DROP_STEPS.map((s) => <div key={s.key} style={{ height: 132, borderRadius: RADIUS.cell, background: t.sunk }} />)}
        </div>
      ) : (
        <>
          <StageRail t={t} bars={bars} selected={selected} onSelect={(k) => { setSelected(k); setShowAll(false); }} hereNow={hereNow} dropAt={drop?.to ?? null} />
          {drop && (
            <p style={{ fontSize: FS.base, color: t.ink1, lineHeight: 1.55, margin: `${SP[3]}px 0 0` }}>
              <strong style={{ fontWeight: 700 }}>{drop.lostPct}%</strong> of women who reached {drop.from} did not reach {drop.to}
              {" "}({drop.lost} {drop.lost === 1 ? "woman" : "women"}). That is the step to fix first.
            </p>
          )}

          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: SP[2], flexWrap: "wrap", margin: `${SP[5]}px 0 ${SP[1]}px` }}>
            <h3 style={{ fontFamily: FONT.serif, fontSize: FS.md, fontWeight: 700, color: t.ink1, margin: 0 }}>
              {selected ? `At ${selectedLabel} now` : "Every woman, furthest along first"}
              <span style={{ fontFamily: FONT.sans, fontWeight: 500, color: t.ink2 }}> · {shown.length}</span>
            </h3>
            {selected && (
              <button type="button" className="ov-link" onClick={() => setSelected(null)} style={{ background: "none", border: 0, padding: "8px 0", cursor: "pointer", fontSize: FS.sm, fontWeight: 600, color: t.teal }}>
                Show everyone
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <p style={{ fontSize: FS.base, color: t.ink2, padding: `${SP[3]}px 4px`, borderTop: `1px solid ${t.hairline}`, margin: 0 }}>
              {selected ? `Nobody is at ${selectedLabel} right now.` : "No women in this range yet."}
            </p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {visible.map((c) => <WomanRow key={c.key} t={t} c={c} adminKey={adminKey} />)}
            </ul>
          )}
          {shown.length > LIST_FIRST && (
            <button
              type="button"
              className="ov-more"
              onClick={() => setShowAll((v) => !v)}
              style={{ marginTop: SP[2], width: "100%", minHeight: 44, borderRadius: RADIUS.chip, border: `1px solid ${t.hairline}`, background: t.sunk, color: t.ink1, fontSize: FS.sm, fontWeight: 600, cursor: "pointer" }}
            >
              {showAll ? "Show fewer" : `Show all ${shown.length}`}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

// ── 3. Ads ───────────────────────────────────────────────────────────────────

function AdsCard({ t, money, ads }: { t: Tokens; money: OverviewMoney | null; ads: OverviewAd[] | null }) {
  const keep = (ads ?? []).filter((a) => a.verdict === "SCALE");
  const stop = (ads ?? []).filter((a) => a.verdict === "KILL");
  const spend = money?.spend ?? 0;
  const pill: { tone: PillTone; label: string } =
    spend <= 0 ? { tone: "neutral", label: "No spend" }
    : stop.length ? { tone: "attention", label: `Stop ${stop.length} ${stop.length === 1 ? "ad" : "ads"}` }
    : keep.length ? { tone: "ok", label: "Working" }
    : { tone: "progress", label: "Still learning" };
  return (
    <Card t={t} className="desk-rise desk-rise-3">
      <Question t={t} pill={pill}>Are my ads working?</Question>
      {spend > 0 ? (
        <>
          <Figure t={t} value={money?.costPerBookedCall != null ? inr(money.costPerBookedCall) : "–"} label="cost for each booked call" marked />
          <Line t={t}>
            {inr(spend)} spent, {money?.windowLabel}{money?.spendIsManual ? " (your own figure)" : ""}.
          </Line>
          {(keep.length > 0 || stop.length > 0) && (
            <ul style={{ listStyle: "none", margin: `${SP[3]}px 0 0`, padding: 0, display: "grid", gap: SP[1] }}>
              {keep.slice(0, 2).map((a) => (
                <li key={`k-${a.name}`} title={a.why} style={{ display: "flex", gap: SP[2], alignItems: "center", fontSize: FS.sm, color: t.ink1, minWidth: 0 }}>
                  <StatusPill t={t} tone="ok">Keep</StatusPill>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                </li>
              ))}
              {stop.slice(0, 2).map((a) => (
                <li key={`s-${a.name}`} title={a.why} style={{ display: "flex", gap: SP[2], alignItems: "center", fontSize: FS.sm, color: t.ink1, minWidth: 0 }}>
                  <StatusPill t={t} tone="attention">Stop</StatusPill>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <Line t={t}>No ad spend in this range. Turn a campaign on and this card fills in by itself.</Line>
      )}
    </Card>
  );
}

// ── 4. Money ─────────────────────────────────────────────────────────────────

function MoneyCard({ t, money }: { t: Tokens; money: OverviewMoney | null }) {
  const revenue = money?.revenue ?? 0;
  const spend = money?.spend ?? 0;
  const pill: { tone: PillTone; label: string } =
    spend <= 0 ? { tone: revenue > 0 ? "ok" : "neutral", label: revenue > 0 ? "Money in" : "Nothing yet" }
    : revenue >= spend ? { tone: "ok", label: "Paying back" }
    : { tone: "attention", label: "Below ad spend" };
  return (
    <Card t={t} className="desk-rise desk-rise-4">
      <Question t={t} pill={pill}>Am I making money?</Question>
      <Figure t={t} value={inr(revenue)} label="programme money collected" marked={revenue > 0} />
      <Line t={t}>
        {money?.roas != null && spend > 0 ? <>Ads paid back <strong style={{ color: t.ink1 }}>{money.roas.toFixed(1)}×</strong>. </> : null}
        {money?.pipeline != null && money.pipeline > 0 ? <>About <strong style={{ color: t.ink1 }}>{inr(money.pipeline)}</strong> more is possible from the calls ahead.</> : null}
      </Line>
    </Card>
  );
}

// ── 5. Automation ────────────────────────────────────────────────────────────

function AutomationCard({ t, health }: { t: Tokens; health: OverviewHealth }) {
  const rows: { label: string; ok: boolean | null; detail: string }[] = [
    {
      label: "WhatsApp sending",
      ok: health.sending === null ? null : health.sending === "ok",
      detail: health.sending === null ? "Checking…" : health.sending === "ok" ? (health.lastOutboundAt ? `Last sent ${whenLabel(health.lastOutboundAt)}` : "Ready") : "Not set up",
    },
    {
      label: "WhatsApp replies",
      ok: health.receiving === null || health.receiving === "unknown" ? null : health.receiving === "ok",
      detail: health.receiving === null ? "Checking…" : health.receiving === "ok" ? (health.lastInboundAt ? `Last reply ${whenLabel(health.lastInboundAt)}` : "Arriving") : health.receiving === "never_received" ? "No reply has ever arrived" : health.receiving === "unknown" ? "Cannot tell right now" : "Not set up",
    },
    { label: "Cal.com sync", ok: health.calError ? false : true, detail: health.calError || "Bookings matched" },
    { label: "Ads data", ok: health.adsError ? false : true, detail: health.adsError || "Up to date" },
  ];
  const broken = rows.filter((r) => r.ok === false).length;
  const pill: { tone: PillTone; label: string } = broken ? { tone: "failed", label: `${broken} need${broken === 1 ? "s" : ""} you` } : { tone: "ok", label: "All working" };
  return (
    <Card t={t} className="desk-rise desk-rise-5">
      <Question t={t} pill={pill}>Is my automation working?</Question>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: SP[2] }}>
        {rows.map((r) => (
          <li key={r.label} style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: SP[2], alignItems: "start" }}>
            <span aria-hidden="true" style={{ marginTop: 6, width: 10, height: 10, borderRadius: "50%", background: r.ok === null ? t.ink3 : r.ok ? t.won : t.clay }} />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: FS.base, fontWeight: 600, color: t.ink1, lineHeight: 1.35 }}>
                {r.label}
                <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{r.ok === null ? ": unknown" : r.ok ? ": working" : ": needs you"}</span>
              </span>
              <span style={{ display: "block", fontSize: FS.sm, color: r.ok === false ? t.clay : t.ink2, lineHeight: 1.45, overflowWrap: "anywhere" }}>{r.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <a href="/inbox" className="ov-link" style={{ display: "inline-block", marginTop: SP[3], fontSize: FS.sm, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 3 }}>
        Open the WhatsApp inbox
      </a>
    </Card>
  );
}

// ── The overview ─────────────────────────────────────────────────────────────

export function AnalyticsOverview({ t, adminKey, days, rangeText, counts, money, ads, health, detailsOpen, onToggleDetails }: {
  t: Tokens;
  adminKey: string;
  /** The shared range (useRange), 0 = all time. */
  days: number;
  rangeText: string;
  counts: OverviewCounts | null;
  money: OverviewMoney | null;
  ads: OverviewAd[] | null;
  health: OverviewHealth;
  detailsOpen: boolean;
  onToggleDetails: () => void;
}): JSX.Element {
  return (
    <div style={{ display: "grid", gap: SP[4] }}>
      <style>{OVERVIEW_CSS}</style>
      <OneLine t={t} rangeText={rangeText} counts={counts} money={money} />
      <MovingForward t={t} adminKey={adminKey} days={days} />
      <div className="ov-trio" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: SP[4] }}>
        <AdsCard t={t} money={money} ads={ads} />
        <MoneyCard t={t} money={money} />
        <AutomationCard t={t} health={health} />
      </div>
      <button
        type="button"
        className="ov-details"
        aria-expanded={detailsOpen}
        onClick={onToggleDetails}
        style={{
          justifySelf: "center", display: "inline-flex", alignItems: "center", gap: SP[2], minHeight: 48, padding: "0 24px",
          borderRadius: RADIUS.chip, border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1,
          fontSize: FS.base, fontWeight: 600, cursor: "pointer", fontFamily: FONT.sans,
          boxShadow: `0 1px 2px ${t.shadowSoft}, 0 6px 16px -8px ${t.shadow}`,
          transition: `transform 0.25s ${EASE}, box-shadow 0.25s ${EASE}`,
        }}
      >
        {detailsOpen ? "Hide the details" : "See all the details"}
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" style={{ transform: detailsOpen ? "rotate(180deg)" : "none", transition: `transform 0.3s ${EASE}` }}>
          <path d="M3 5.2l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

/** Hover, press and the narrow-screen layout: inline styles cannot reach them. No colours here. */
const OVERVIEW_CSS = `
.ov-step:focus-visible, .ov-more:focus-visible, .ov-details:focus-visible, .ov-link:focus-visible { outline-offset: 3px; }
@media (hover: hover) {
  .ov-step:hover { transform: translateY(-2px); }
  .ov-details:hover { transform: translateY(-2px); }
}
.ov-step:active, .ov-details:active { transform: translateY(0) scale(0.98); }
@media (max-width: 999px) { .ov-trio { grid-template-columns: minmax(0, 1fr) !important; } }
@media (max-width: 760px) {
  .ov-rail { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
}
@media (max-width: 420px) {
  .ov-rail { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
}
@media (prefers-reduced-motion: reduce) {
  .ov-step, .ov-details, .ov-details svg { transition: none !important; }
  .ov-step:hover, .ov-details:hover, .ov-step:active, .ov-details:active { transform: none; }
}
`;

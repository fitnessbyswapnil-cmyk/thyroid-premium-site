"use client";

/**
 * The motivation parts of /admin Today, drawn from numbers the today feed
 * already carries (lib/desk-momentum does the arithmetic):
 *
 *  - Count: a number that counts up to its value, and from its old value to a
 *    new one when the feed changes.
 *  - DayProgress: "3 of 8 done today", a bar that warms from red to green.
 *    The day's total is remembered on this device only (localStorage).
 *  - DailyLine: one coach line a day.
 *  - MonthStrip: this month's places, filled ones in green.
 *  - NextCallChip: a live countdown to the next call, red once it has started.
 *  - SaleMoment: a short green moment when a sale lands during the visit.
 *
 * Every colour is a token. Under prefers-reduced-motion nothing moves: counts
 * show their value at once and the CSS animations in desk.css are off.
 */
import { useEffect, useRef, useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import {
  stepProgress, progressShare, monthLine, nextCall, countdownLabel, istDayKey,
  type CallLite, type DayStore,
} from "@/lib/desk-momentum";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/** Counts from where it was to `value` with the /decode ease-out. */
export function Count({ value, ms = 900 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    if (start === value || reduced()) {
      from.current = value;
       
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const eased = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
      const v = Math.round(start + (value - start) * eased);
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, ms]);
  return <>{shown.toLocaleString("en-IN")}</>;
}

const DAY_STORE = "desk-day-progress";

function readStore(): DayStore | null {
  try {
    const raw = window.localStorage.getItem(DAY_STORE);
    const v = raw ? (JSON.parse(raw) as DayStore) : null;
    return v && typeof v.day === "string" && typeof v.total === "number" && typeof v.last === "number" ? v : null;
  } catch {
    return null;
  }
}

/** Feeds today's count into the device's memory of the day; returns done / total. */
export function useDayProgress(count: number | null, nowMs: number): { done: number; total: number } | null {
  const [state, setState] = useState<{ done: number; total: number } | null>(null);
  const day = istDayKey(nowMs);
  useEffect(() => {
    if (count === null) return;
    const step = stepProgress(readStore(), count, day);
    try { window.localStorage.setItem(DAY_STORE, JSON.stringify(step.store)); } catch { /* private mode: progress lasts the visit */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ done: step.done, total: step.total });
  }, [count, day]);
  return state;
}

export function DayProgress({ t, done, total }: { t: Tokens; done: number; total: number }) {
  const share = progressShare(done, total);
  const pctNum = Math.round(share * 100);
  // Red while there is work, warming to green as it clears.
  // Mixed in oklch, so the middle of the way passes through amber rather than brown.
  const tip = `color-mix(in oklch, ${t.won} ${pctNum}%, ${t.action})`;
  const fill = share >= 1 ? t.won : `linear-gradient(90deg, ${t.action}, ${tip})`;
  const [bump, setBump] = useState<{ n: number; by: number }>({ n: 0, by: 0 });
  const last = useRef(done);
  useEffect(() => {
    if (done > last.current) {
      const by = done - last.current;
      setBump((b) => ({ n: b.n + 1, by }));
    }
    last.current = done;
  }, [done]);
  const label = total === 0 ? "Nothing on your list today" : done >= total ? `All ${total} done today` : `${done} of ${total} done today`;
  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
        <span style={{ fontSize: FS.md, fontWeight: 600, color: t.ink1, position: "relative" }}>
          {label}
          {bump.n > 0 ? (
            <span key={bump.n} className="desk-plus" aria-hidden="true" style={{ position: "absolute", left: "100%", top: -2, marginLeft: 10, fontSize: FS.sm, fontWeight: 700, color: t.won, whiteSpace: "nowrap" }}>+{bump.by} done</span>
          ) : null}
        </span>
        <span style={{ fontFamily: FONT.mono, fontSize: FS.sm, fontWeight: 600, color: t.ink2 }}>{pctNum}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Today's list"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(done, total)}
        style={{ height: 14, borderRadius: RADIUS.chip, background: t.sunk, border: `1px solid ${t.hairline}`, overflow: "hidden" }}
      >
        <div className="desk-fill" style={{ height: "100%", width: `${Math.max(share > 0 ? 4 : 0, pctNum)}%`, borderRadius: RADIUS.chip, background: fill }} />
      </div>
    </div>
  );
}

export function DailyLine({ t, line }: { t: Tokens; line: string }) {
  if (!line) return null;
  return (
    <figure className="desk-rise desk-rise-2" style={{ margin: "20px 0 0", display: "flex", gap: 14, alignItems: "flex-start" }}>
      <svg viewBox="0 0 24 24" width={28} height={28} aria-hidden="true" style={{ flex: "none", color: t.action, marginTop: 2 }}>
        <path d="M10 7H6.5A2.5 2.5 0 0 0 4 9.5V13a2 2 0 0 0 2 2h2.5v1.5A2.5 2.5 0 0 1 6 19M20 7h-3.5A2.5 2.5 0 0 0 14 9.5V13a2 2 0 0 0 2 2h2.5v1.5A2.5 2.5 0 0 1 16 19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <blockquote style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, lineHeight: 1.35, letterSpacing: "-0.01em", color: t.ink1, textWrap: "balance" }}>
        {line}
      </blockquote>
    </figure>
  );
}

export function MonthStrip({ t, closed, ceiling, month, weekRevenue }: { t: Tokens; closed: number; ceiling: number; month: string; weekRevenue: number | null }) {
  const lift = `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`;
  return (
    <section aria-label={`Road to ${ceiling} clients`} className="desk-rise desk-rise-3" style={{ marginTop: 16, background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, boxShadow: lift, padding: "18px 24px", display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
      <div style={{ minWidth: 180 }}>
        <div style={{ fontSize: FS.sm, color: t.ink2, fontWeight: 500 }}>Road to {ceiling} · {month}</div>
        <div style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.lg, color: t.ink1, marginTop: 2 }}>{monthLine(closed, ceiling)}</div>
      </div>
      <div aria-hidden="true" style={{ display: "flex", gap: 8, flex: "1 1 220px" }}>
        {Array.from({ length: ceiling }, (_, i) => {
          const on = i < closed;
          return (
            <span key={i} className={on ? "desk-pop" : undefined} style={{
              flex: 1, height: 30, maxWidth: 56, borderRadius: RADIUS.cell,
              background: on ? t.won : t.sunk, border: `1px solid ${on ? t.won : t.hairline}`,
              animationDelay: on ? `${300 + i * 90}ms` : undefined,
            }} />
          );
        })}
      </div>
      {weekRevenue !== null ? (
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: FS.sm, color: t.ink2, fontWeight: 500 }}>Collected this week</div>
          <div style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, color: weekRevenue > 0 ? t.won : t.ink2 }}>₹<Count value={weekRevenue} ms={1200} /></div>
        </div>
      ) : null}
    </section>
  );
}

export function NextCallChip({ t, calls }: { t: Tokens; calls: CallLite[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  const c = nextCall(calls, now);
  if (!c) return null;
  const live = c.phase === "started";
  const tone = live ? t.clay : t.won;
  return (
    <div role="status" style={{
      display: "inline-flex", alignItems: "center", gap: 10, padding: "8px 16px 8px 14px", borderRadius: RADIUS.chip,
      background: live ? t.clayTint : t.card, border: `1px solid ${live ? t.clay : t.hairline}`,
      boxShadow: `0 1px 2px ${t.shadowSoft}, 0 6px 16px -10px ${t.shadow}`, fontSize: FS.base, color: t.ink1,
    }}>
      <span className="desk-live" aria-hidden="true" style={{ width: 10, height: 10, borderRadius: RADIUS.chip, background: tone, color: tone, flex: "none" }} />
      <span>
        {live ? "Call with " : "Next call · "}
        <strong style={{ fontWeight: 700 }}>{c.name}</strong>{" "}
        <span style={{ color: live ? t.clay : t.ink2, fontWeight: live ? 700 : 500 }}>{countdownLabel(c, now)}</span>
        {live ? <span style={{ color: t.ink2 }}> · mark it after</span> : null}
      </span>
    </div>
  );
}

/** A short green moment when a sale lands while the desk is open. */
export function SaleMoment({ t, amount, onDone }: { t: Tokens; amount: number; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 5200);
    return () => clearTimeout(id);
  }, [onDone]);
  return (
    <div role="status" className="desk-sale" style={{
      position: "fixed", left: "50%", bottom: 32, zIndex: 50, transform: "translateX(-50%)",
      display: "flex", alignItems: "center", gap: 16, padding: "18px 28px", borderRadius: RADIUS.card,
      background: t.card, border: `1px solid ${t.won}`, color: t.ink1,
      boxShadow: `0 2px 4px ${t.shadowSoft}, 0 22px 44px -18px ${t.shadow}, 0 0 0 6px color-mix(in srgb, ${t.won} 18%, transparent)`,
    }}>
      <svg viewBox="0 0 24 24" width={36} height={36} aria-hidden="true" style={{ flex: "none", color: t.won }}>
        <circle cx="12" cy="12" r="11" fill="currentColor" />
        <path className="desk-draw" d="M7 12.5l3.2 3.2L17 9" fill="none" stroke={t.card} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div>
        <div style={{ fontSize: FS.sm, color: t.ink2, fontWeight: 600 }}>Sale recorded</div>
        <div style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.x2, color: t.won, letterSpacing: "-0.02em" }}>₹<Count value={amount} ms={1400} /></div>
      </div>
    </div>
  );
}

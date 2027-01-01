"use client";

/**
 * Aaj — the desk's first screen: what today holds and what is waiting on him.
 *
 *   Status line  calls today, yesterday's ad spend, clients this month, money
 *                collected this month, calls not marked (a press opens the
 *                first one in Needs you), and one health dot.
 *   Calls        today's and tomorrow's calls: time, name, Lead score, what
 *                she can invest, the call fee, her quiz score and answers,
 *                what is ready (Confirmed · Report · Map · Partner joining),
 *                and one button that opens the call page.
 *   Needs you    exceptions only, five in sight: a sale to confirm, a price
 *                to confirm, a priced plan to send by hand, a call fee that
 *                needs him (./CallFee), a question she is waiting on, a call nobody can say she joined, a report to
 *                check.
 *   Leads        everyone whose first quiz row is in the last 7 days, with
 *                where she has got to. Read-only.
 *
 * One request: GET /api/admin/today. Which rows land in which list is
 * ./aaj-model; this file only draws them.
 *
 * The two buttons that tell Meta something are the old screen's own requests:
 * Joined / No-show post ./desk-post callOutcomeBody to /api/admin/call-outcome
 * (a joined call sends CallHeld there), and "Did she pay?" is JourneyCard's
 * PaidControl itself (the sale and its Purchase go through /api/admin/mark).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DARK, FONT, FS, LIGHT, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";
import { ScoreChip } from "./ui/LeadExtras";
import { StepChips } from "./ui/JourneySteps";
import { ConfirmSales, SalesNotInMeta } from "./ConfirmSaleCard";
import { PaidControl, type CardHooks } from "./JourneyCard";
import { CallPrep, FeeItem, FeeTap } from "./CallFee";
import { StartWithQuestion } from "./StartWithQuestion";
import { markOwnerDevice } from "./adminKey";
import { useOnce } from "./RowTools";
import { callOutcomeBody, deskPost } from "./desk-post";
import {
  callChips, callsOf, dayLabel, dayWord, istClock, leadChips, leadsOf, needsOf, rupees, statusOf,
  bandLine, notMarkedOf, outcomeKey, NEEDS_VISIBLE, type AajCard, type AajFeed, type AajLead, type Need, type StatusLine,
} from "./aaj-model";

const LEADS_VISIBLE = 12;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A link the feed hands over is followed only inside this site. */
const sameSite = (href: string | null | undefined) => (href && href.startsWith("/") && !href.startsWith("//") ? href : null);
/** Or to a WhatsApp chat. */
const waOnly = (href: string | null | undefined) => (href && href.startsWith("https://wa.me/") ? href : null);

export default function Aaj({ adminKey, dark = false }: { adminKey: string; dark?: boolean }) {
  const t = (dark ? DARK : LIGHT) as unknown as Tokens;
  const [feed, setFeed] = useState<AajFeed | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/admin/today?days=7", { headers: { "x-admin-key": adminKey }, cache: "no-store" });
      if (!r.ok) throw new Error(r.status === 401 ? "The admin key was refused. Log out and enter it again." : `The desk could not load (HTTP ${r.status}).`);
      markOwnerDevice();
      setFeed((await r.json()) as AajFeed);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  }, [adminKey]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  // A press that changed something reloads once, a moment later: three quick
  // presses are one reload, not three.
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => { void load(); }, 2500);
  }, [load]);
  useEffect(() => () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); }, []);

  // The screen's clock, ticked by state so every row agrees on "now".
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const hooks: CardHooks = useMemo(() => ({ adminKey, onChanged: scheduleReload, onNotice: setNotice, desk: true }), [adminKey, scheduleReload]);

  // Answered in this visit: gone at once, not after the reload.
  const [answered, setAnswered] = useState<Set<string>>(() => new Set());
  const answer = useCallback((key: string) => setAnswered((s) => new Set(s).add(key)), []);

  const status = useMemo(() => (feed ? statusOf(feed, answered) : null), [feed, answered]);
  const calls = useMemo(() => (feed ? callsOf(feed, nowMs) : []), [feed, nowMs]);
  const needs = useMemo(() => (feed ? needsOf(feed, nowMs).filter((n) => !answered.has(n.key)) : []), [feed, nowMs, answered]);
  const leads = useMemo(() => (feed ? leadsOf(feed, nowMs) : []), [feed, nowMs]);

  // "N calls not marked" opens the first of them: the whole Needs list when it
  // sits past the visible ones, then the page moves to it, and focus with it.
  const [allNeeds, setAllNeeds] = useState(false);
  const [goTo, setGoTo] = useState<{ key: string } | null>(null);
  const openNotMarked = () => {
    const first = feed ? notMarkedOf(feed, answered)[0] : undefined;
    if (!first) return;
    const key = outcomeKey(first);
    if (needs.findIndex((n) => n.key === key) >= NEEDS_VISIBLE) setAllNeeds(true);
    setGoTo({ key });
  };
  useEffect(() => {
    const row = goTo ? document.getElementById(needRowId(goTo.key)) : null;
    if (!row) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
    row.focus({ preventScroll: true });
  }, [goTo]);

  return (
    <div style={{ display: "grid", gap: 36, fontFamily: FONT.sans, color: t.ink1 }}>
      <div style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15 }}>
            {new Date(nowMs).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })}
          </h1>
          <Button t={t} variant="quiet" size="sm" busy={busy} onClick={() => void load()}>
            {busy ? "Loading" : "Refresh"}
          </Button>
        </div>
        {err ? <Line t={t} tone="bad">{err}</Line> : null}
        {status ? <Status t={t} s={status} onNotMarked={openNotMarked} /> : busy ? <Line t={t}>Loading today…</Line> : null}
        {feed?.feeNotice ? <Line t={t} tone="bad">{feed.feeNotice}</Line> : null}
        {notice ? (
          <div role="status" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", borderRadius: RADIUS.cell, background: t.sunk, fontSize: FS.base, lineHeight: 1.5 }}>
            <span style={{ flex: 1 }}>{notice}</span>
            <Button t={t} variant="quiet" size="sm" onClick={() => setNotice("")}>Close</Button>
          </div>
        ) : null}
      </div>

      {feed ? (
        <>
          <SalesNotInMeta t={t} sales={feed.salesNotInMeta ?? []} />
          <Section t={t} title="Calls" count={calls.length}>
            <Calls t={t} calls={calls} nowMs={nowMs} />
          </Section>
          <Section t={t} title="Needs you" count={needs.length}>
            <Needs t={t} needs={needs} all={allNeeds} setAll={setAllNeeds} onAnswered={answer} hooks={hooks} nowMs={nowMs} />
          </Section>
          <Section t={t} title="Leads, last 7 days" count={leads.length}>
            {feed.bandCutoffs ? (
              <p style={{ margin: "0 0 8px", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>{bandLine(feed.bandCutoffs)}</p>
            ) : null}
            <Leads t={t} leads={leads} nowMs={nowMs} />
          </Section>
        </>
      ) : null}
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function Line({ t, tone, children }: { t: Tokens; tone?: "bad"; children: React.ReactNode }) {
  return (
    <p role={tone === "bad" ? "alert" : undefined} style={{ margin: 0, fontSize: FS.base, lineHeight: 1.5, color: tone === "bad" ? t.clay : t.ink2 }}>
      {children}
    </p>
  );
}

function Section({ t, title, count, children }: { t: Tokens; title: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-label={title} style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <h2 style={{ margin: 0, display: "flex", alignItems: "baseline", gap: 10, fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2 }}>
        {title}
        {count > 0 ? <span style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 500, color: t.ink2, fontVariantNumeric: "tabular-nums" }}>{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** A list on one card, rows split by hairlines. */
function List({ t, label, children }: { t: Tokens; label: string; children: React.ReactNode }) {
  return (
    <ul
      role="list"
      aria-label={label}
      style={{ listStyle: "none", margin: 0, padding: 0, background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card,
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, overflow: "hidden" }}
    >
      {children}
    </ul>
  );
}

const rowStyle = (t: Tokens, first: boolean): React.CSSProperties => ({ padding: "16px 20px", borderTop: first ? 0 : `1px solid ${t.hairline}` });

function Empty({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return <p style={{ margin: 0, padding: "18px 20px", borderRadius: RADIUS.card, background: t.sunk, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>{children}</p>;
}

// ── Status line ─────────────────────────────────────────────────────────────

function Status({ t, s, onNotMarked }: { t: Tokens; s: StatusLine; onNotMarked: () => void }) {
  const figure = (value: string, label: string, bad = false) => (
    <span style={{ whiteSpace: "nowrap" }}>
      <b style={{ fontWeight: 700, color: bad ? t.clay : t.ink1, fontVariantNumeric: "tabular-nums" }}>{value}</b>{" "}
      <span style={{ color: bad ? t.clay : t.ink2 }}>{label}</span>
    </span>
  );
  const notMarked = figure(s.notMarked === null ? "—" : String(s.notMarked), s.notMarked === 1 ? "call not marked" : "calls not marked", !!s.notMarked);
  const dot = s.health === null ? t.ink3 : s.health.ok ? t.won : t.clay;
  const healthWords = s.health === null ? "No health report yet" : s.health.ok ? "Everything is running" : s.health.reasons.join(" · ") || "Something needs a look";
  return (
    <div style={{ display: "grid", gap: 8, fontSize: FS.md, lineHeight: 1.5 }}>
      <p className="aaj-status" style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: "4px 18px" }}>
        {figure(s.callsToday === null ? "—" : String(s.callsToday), s.callsToday === 1 ? "call today" : "calls today")}
        {/* No spend yesterday means the ads stopped: said in red. */}
        {figure(rupees(s.adSpendYesterday), "ads yesterday", s.adSpendYesterday === 0)}
        {figure(s.clients ? `${s.clients.closed} of ${s.clients.ceiling}` : "—", "clients this month")}
        {figure(rupees(s.collectedThisMonth), "collected this month")}
        {/* The padding is the tap height; the margin takes it back, so the line keeps its height. */}
        {s.notMarked ? (
          <button type="button" onClick={onNotMarked} style={{ margin: "-10px 0", padding: "10px 0", border: 0, background: "transparent", font: "inherit", cursor: "pointer",
            textDecoration: "underline", textDecorationColor: t.clay, textUnderlineOffset: 4 }}>
            {notMarked}
          </button>
        ) : notMarked}
      </p>
      <p style={{ margin: 0, display: "flex", alignItems: "baseline", gap: 8, fontSize: FS.base, color: s.health && !s.health.ok ? t.clay : t.ink2 }}>
        <span aria-hidden="true" style={{ flex: "none", width: 9, height: 9, borderRadius: RADIUS.chip, background: dot, transform: "translateY(-1px)" }} />
        <span>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>Health: </span>
          {healthWords}
        </span>
      </p>
    </div>
  );
}

// ── Calls ───────────────────────────────────────────────────────────────────

function Calls({ t, calls, nowMs }: { t: Tokens; calls: AajCard[]; nowMs: number }) {
  if (calls.length === 0) return <Empty t={t}>No calls today or tomorrow.</Empty>;
  // The red button is the next call of today; every other call gets the plain one.
  const next = calls.find((c) => dayLabel(Date.parse(c.callAt ?? ""), nowMs) === "Today")?.key;
  return (
    <List t={t} label="Calls today and tomorrow">
      {calls.map((c, i) => {
        const at = Date.parse(c.callAt ?? "");
        return (
          <li key={c.key} className="aaj-call" style={rowStyle(t, i === 0)}>
            <div style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              <div style={{ fontSize: FS.md, fontWeight: 700, lineHeight: 1.3 }}>{istClock(at)}</div>
              <div style={{ fontSize: FS.sm, lineHeight: 1.4, color: t.ink2 }}>{dayLabel(at, nowMs)}</div>
            </div>
            <div style={{ display: "grid", gap: 8, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px 12px", flexWrap: "wrap" }}>
                <span style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.25, overflowWrap: "anywhere" }}>{c.name || "No name"}</span>
                <ScoreChip t={t} score={c.score} band={c.lead?.band} parts={c.lead?.parts} />
              </div>
              <StartWithQuestion stored={c.answers?.pattern} />
              {/* Her money answer from the quiz, in her words (owner, 28-Dec-2026). */}
              {c.answers?.budget ? <div style={{ fontSize: FS.sm, lineHeight: 1.4, color: t.ink2 }}>Can invest: {c.answers.budget}</div> : null}
              <CallPrep t={t} card={c} />
              <StepChips t={t} steps={callChips(c)} ariaLabel={`What is ready for the call with ${c.name || "her"}`} />
            </div>
            <div className="aaj-go">
              <Button t={t} variant={c.key === next ? "primary" : "secondary"} size="sm" fullWidth href={`/admin/root-cause?for=${encodeURIComponent(c.key)}`}>
                Open call
              </Button>
            </div>
          </li>
        );
      })}
    </List>
  );
}

// ── Needs you ───────────────────────────────────────────────────────────────

/** A Needs you row's element id, for the status line's "not marked" button. */
const needRowId = (key: string) => `need-${key}`;

/** `needs` are the open ones: an item answered in this visit has already left. */
function Needs({ t, needs, all, setAll, onAnswered, hooks, nowMs }: {
  t: Tokens; needs: Need[]; all: boolean; setAll: (all: boolean) => void; onAnswered: (key: string) => void; hooks: CardHooks; nowMs: number;
}) {
  if (needs.length === 0) return <Empty t={t}>Nothing needs you. The system has everything else.</Empty>;
  const shown = all ? needs : needs.slice(0, NEEDS_VISIBLE);
  const sales = shown.flatMap((n) => (n.kind === "sale" ? [n.sale] : []));
  const rows = shown.filter((n) => n.kind !== "sale");
  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* The sale cards bring their own top margin; the grid gap already spaces them. */}
      {sales.length ? <div style={{ marginTop: -24 }}><ConfirmSales t={t} hooks={hooks} nowMs={nowMs} sales={sales} /></div> : null}
      {rows.length ? (
        <List t={t} label="Waiting on you">
          {rows.map((n, i) => (
            // Focus can be moved to a row; its ring sits inside, as the list clips its edges.
            <li key={n.key} id={needRowId(n.key)} tabIndex={-1} style={{ ...rowStyle(t, i === 0), outlineOffset: -3 }}>
              {n.kind === "outcome" ? (
                <OutcomeItem t={t} card={n.card} hooks={hooks} nowMs={nowMs} onAnswered={() => onAnswered(n.key)} />
              ) : n.kind === "price" ? (
                <PriceItem t={t} need={n} hooks={hooks} onAnswered={() => onAnswered(n.key)} />
              ) : n.kind === "send" ? (
                <SendItem t={t} need={n} hooks={hooks} onAnswered={() => onAnswered(n.key)} />
              ) : n.kind === "fee" ? (
                <FeeItem t={t} fee={n.fee} hooks={hooks} onAnswered={() => onAnswered(n.key)} />
              ) : n.kind === "question" ? (
                <AskItem t={t} title={`${n.name || "She"} asked something only you can answer`} why={n.why} links={[{ label: "Open chat", href: sameSite(n.chat) ?? "/inbox" }]} />
              ) : n.kind === "report" ? (
                <AskItem t={t} title={`${n.name ? `${n.name}'s` : "Her"} report needs a check`} why={n.why}
                  links={[...(sameSite(n.reportUrl) ? [{ label: "Open report", href: sameSite(n.reportUrl) as string }] : []), { label: "Open chat", href: sameSite(n.chat) ?? "/inbox" }]} />
              ) : null}
            </li>
          ))}
        </List>
      ) : null}
      {needs.length > NEEDS_VISIBLE ? (
        <div>
          <Button t={t} variant="quiet" size="sm" ariaExpanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${needs.length - NEEDS_VISIBLE} more`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const itemTitle = (t: Tokens): React.CSSProperties => ({ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.3, color: t.ink1 });
const itemWhy = (t: Tokens): React.CSSProperties => ({ margin: "4px 0 0", fontSize: FS.base, lineHeight: 1.5, color: t.ink2 });
const buttonRow: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 12 };

/**
 * A call that nobody has marked (./aaj-model needsOf says when it is asked). Joined and No-show are
 * the old card's "Did she join?" with nothing ticked: the same route, the
 * same body (./desk-post). A joined call sends CallHeld from that route.
 */
function OutcomeItem({ t, card, hooks, nowMs, onAnswered }: { t: Tokens; card: AajCard; hooks: CardHooks; nowMs: number; onAnswered: () => void }) {
  const once = useOnce();
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  const [err, setErr] = useState("");
  const [paidOpen, setPaidOpen] = useState(false);
  const at = Date.parse(card.callAt ?? "");
  const save = (attended: boolean) =>
    once("outcome", async () => {
      setBusy(attended ? "yes" : "no");
      setErr("");
      try {
        const r = await deskPost(hooks.adminKey, "/api/admin/call-outcome", callOutcomeBody(card, attended));
        const j = (await r.json().catch(() => ({}))) as { reason?: string; error?: string };
        if (!r.ok) throw new Error(j.reason || j.error || `HTTP ${r.status}`);
        hooks.onNotice?.(attended ? `Saved: ${card.name || "she"} attended.` : `Saved: ${card.name || "she"} did not join.`);
        hooks.onChanged();
        onAnswered();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy("");
      }
    });
  return (
    <div>
      <div style={itemTitle(t)}>Did {card.name || "she"} join?</div>
      <p style={itemWhy(t)}>
        Call {Number.isFinite(at) ? `${dayWord(at, nowMs)} at ${istClock(at)}` : "time not known"}. No recording or mark says she joined.
      </p>
      <div style={buttonRow}>
        <Button t={t} variant="secondary" size="sm" busy={busy === "yes"} disabled={busy === "no"} onClick={() => void save(true)}>Joined</Button>
        <Button t={t} variant="secondary" size="sm" busy={busy === "no"} disabled={busy === "yes"} onClick={() => void save(false)}>No-show</Button>
        {card.fee?.missedOrderId ? (
          <FeeTap t={t} label="I missed this call" body={{ action: "he_missed", orderId: card.fee.missedOrderId }} name={card.name} hooks={hooks} variant="secondary" />
        ) : null}
        {card.paidAsk ? (
          <Button t={t} variant="quiet" size="sm" ariaExpanded={paidOpen} onClick={() => setPaidOpen((x) => !x)}>
            {paidOpen ? "Close" : "She paid? Record it"}
          </Button>
        ) : null}
      </div>
      {err ? <div style={{ marginTop: 8 }}><Line t={t} tone="bad">{err}</Line></div> : null}
      {paidOpen && card.paidAsk ? (
        <div style={{ marginTop: 14, padding: 16, borderRadius: RADIUS.cell, background: t.sunk }}>
          <PaidControl t={t} ask={card.paidAsk} hooks={hooks} nowMs={nowMs} callFacts={!card.paidAsk.unmarked} />
        </div>
      ) : null}
    </div>
  );
}

/** Her roadmap waits for its price. One tap on a tier sends it. */
function PriceItem({ t, need, hooks, onAnswered }: { t: Tokens; need: Extract<Need, { kind: "price" }>; hooks: CardHooks; onAnswered: () => void }) {
  const once = useOnce();
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const url = need.post.url.startsWith("/api/admin/") ? need.post.url : null;
  const pick = (amount: number) =>
    once("price", async () => {
      if (!url) return;
      setBusy(amount);
      setErr("");
      try {
        const r = await deskPost(hooks.adminKey, url, { ...need.post.body, tier: amount });
        const j = (await r.json().catch(() => ({}))) as { reason?: string; error?: string };
        if (!r.ok) throw new Error(j.reason || j.error || `HTTP ${r.status}`);
        hooks.onNotice?.(`Saved: ${rupees(amount)} for ${need.name || "her"}.`);
        hooks.onChanged();
        onAnswered();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy(0);
      }
    });
  return (
    <div>
      <div style={itemTitle(t)}>Price for {need.name || "her"}</div>
      <p style={itemWhy(t)}>{need.why}{need.said ? ` She heard ${rupees(need.said)}.` : ""}</p>
      <div style={buttonRow}>
        {need.tiers.map((amount) => (
          <Button key={amount} t={t} variant="secondary" size="sm" busy={busy === amount} disabled={!url || (busy !== 0 && busy !== amount)} onClick={() => void pick(amount)}>
            {rupees(amount)}
          </Button>
        ))}
      </div>
      {err ? <div style={{ marginTop: 8 }}><Line t={t} tone="bad">{err}</Line></div> : null}
    </div>
  );
}

/** Her plan is priced but cannot go by itself: he sends it from his phone, then says so. */
function SendItem({ t, need, hooks, onAnswered }: { t: Tokens; need: Extract<Need, { kind: "send" }>; hooks: CardHooks; onAnswered: () => void }) {
  const once = useOnce();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const url = need.post.url.startsWith("/api/admin/") ? need.post.url : null;
  const wa = waOnly(need.wa);
  const sent = () =>
    once("sent", async () => {
      if (!url) return;
      setBusy(true);
      setErr("");
      try {
        const r = await deskPost(hooks.adminKey, url, need.post.body);
        const j = (await r.json().catch(() => ({}))) as { reason?: string; error?: string };
        if (!r.ok) throw new Error(j.reason || j.error || `HTTP ${r.status}`);
        hooks.onNotice?.(`Saved: plan sent to ${need.name || "her"} by hand.`);
        hooks.onChanged();
        onAnswered();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy(false);
      }
    });
  return (
    <div>
      <div style={itemTitle(t)}>{need.name ? `Send ${need.name} her plan` : "Send her plan"}</div>
      <p style={itemWhy(t)}>{need.why}</p>
      <div style={buttonRow}>
        {wa ? <Button t={t} variant="secondary" size="sm" href={wa} target="_blank">Open WhatsApp</Button> : null}
        <Button t={t} variant="secondary" size="sm" busy={busy} disabled={!url} onClick={() => void sent()}>Sent by hand</Button>
      </div>
      {err ? <div style={{ marginTop: 8 }}><Line t={t} tone="bad">{err}</Line></div> : null}
    </div>
  );
}

function AskItem({ t, title, why, links }: { t: Tokens; title: string; why: string; links: { label: string; href: string }[] }) {
  return (
    <div>
      <div style={itemTitle(t)}>{title}</div>
      {why ? <p style={itemWhy(t)}>{why}</p> : null}
      <div style={buttonRow}>
        {links.map((l) => (
          <Button key={l.label} t={t} variant="secondary" size="sm" href={l.href}>{l.label}</Button>
        ))}
      </div>
    </div>
  );
}

// ── Leads ───────────────────────────────────────────────────────────────────

function Leads({ t, leads, nowMs }: { t: Tokens; leads: AajLead[]; nowMs: number }) {
  const [all, setAll] = useState(false);
  if (leads.length === 0) return <Empty t={t}>No new leads in the last 7 days.</Empty>;
  const shown = all ? leads : leads.slice(0, LEADS_VISIBLE);
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <List t={t} label="Leads from the last 7 days">
        {shown.map((l, i) => {
          const at = Date.parse(l.firstLeadAt ?? "");
          return (
            <li key={l.key} className="aaj-lead" style={{ ...rowStyle(t, i === 0), padding: "12px 20px" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: FS.md, fontWeight: 600, lineHeight: 1.35, overflowWrap: "anywhere" }}>{l.name || "No name"}</div>
                <div style={{ fontSize: FS.sm, lineHeight: 1.4, color: t.ink2, fontVariantNumeric: "tabular-nums" }}>
                  {Number.isFinite(at) ? `${dayLabel(at, nowMs)}, ${istClock(at)}` : ""}
                </div>
              </div>
              <ScoreChip t={t} score={l.score} band={l.lead?.band} parts={l.lead?.parts} />
              <StepChips t={t} steps={leadChips(l)} ariaLabel={`Where ${l.name || "she"} has got to`} />
            </li>
          );
        })}
      </List>
      {leads.length > LEADS_VISIBLE ? (
        <div>
          <Button t={t} variant="quiet" size="sm" ariaExpanded={all} onClick={() => setAll((x) => !x)}>
            {all ? "Show fewer" : `Show all ${leads.length}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

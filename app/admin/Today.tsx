"use client";

/**
 * /admin → Today. The only screen worth opening between calls.
 *
 * The owner, 10-Nov-2026: "from client coming to consultation call I want
 * everything one click button to automate, keep flow clean easy to
 * understand, better colour, buttons, graph/chart for representation". He
 * approved these parts. Since the desk's /decode look they render in this
 * order, top to bottom: a hero line counting what needs him today, the four
 * tiles (1), the payments to confirm, the overdue (0), new ideal clients,
 * Do now (3), Done today, then the drop-off chart (2) and the rest (4).
 *
 * A card's Done or Skip (JourneyCard) takes it off the to-do lists at once
 * and, for Done, adds it to Done today; Undo puts it back.
 *
 *   0. Anything overdue that is his to do: a summary past its 30 minutes. It
 *      sits above every card list, on a clay tint, because it is the one thing on this
 *      screen with a clock that has already run out.
 *   1. Four tiles: calls today, summaries to send, follow-ups due, paid this
 *      week. The first three are counts of the cards below; the fourth is
 *      lib/metrics' wins. This screen computes no business number itself.
 *   2. This week: where clients drop off. Lead → Confirmed → Report → Call →
 *      Summary → Paid, from the today feed. A bar filters the cards to it.
 *   3. Do now: one card per woman (lib/next-action, ./JourneyCard), with ONE
 *      button for the next thing to do. The four lists this screen used to
 *      be (Mark your calls, Calls in the next 24 hours, Needs me now, Did she
 *      pay?) are her card's inline controls now, so a woman can no longer sit
 *      in three of them at once with three sets of buttons.
 *   4. What has not changed: what he misses most on calls, the headline
 *      numbers for the shared range, the decision-maker rate, what
 *      acquisition costs, whether the automation delivered, capacity against
 *      the seven-client ceiling, and the switches (automation, payment links).
 *
 * Laptop-first at up to 880px wide, and still one column at 375px.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DecisionBadge } from "@/lib/decision-maker";
import { DM_PRESENCE_TARGET_PCT, formatDmPresence, type PresenceRate } from "@/lib/dm-presence";
import type { Summary, ChecklistSummary } from "@/lib/metrics";
import { showConnectCard, type DriveStatus, type SavedReport } from "@/lib/admin-actions";
import { inDropBar, type ClientCard, type DropKey, type FunnelBar } from "@/lib/next-action";
import { isFreshIdeal } from "@/lib/ideal-client-fresh";
import { pollBannerText, type PollStatus } from "@/lib/poll-health";
import { useRange, RANGE_CHOICES, rangeLabel, pct } from "./useMetrics";
import { LIGHT, DARK, FONT, FS, RADIUS, type Tokens } from "./tokens";
import { inkOf } from "./RowTools";
import ConnectDrive from "./ConnectDrive";
import JourneyCard, { type CardHooks } from "./JourneyCard";
import { ConfirmSales, SalesNotInMeta } from "./ConfirmSaleCard";
import type { ConfirmSale, SaleNotInMeta } from "@/lib/confirm-sale";
import { FeeCards } from "./CallFee";
import type { FeeDeskCard } from "@/lib/fee-desk";
import { Button } from "./ui/Button";
import { StageFunnel } from "./charts/StageFunnel";
import { AutomationToggles } from "./AutomationToggles";
import { MetaTestCard } from "./MetaTestCard";
import { PaymentLinksCard } from "./PaymentLinksCard";
import { RetentionCard } from "./RetentionCard";
import { markOwnerDevice } from "./adminKey";
import { ThyroWellInviteTest } from "./ThyroWellInvite";
import { Count, DayProgress, DailyLine, MonthStrip, NextCallChip, SaleMoment } from "./Momentum";
import { dailyLine, istDayKey, saleJump } from "@/lib/desk-momentum";
import { doneWordsOf } from "@/lib/desk-done";

type Data = {
  generatedAt: string;
  /** Drive bridge status, folded into the feed; null when it could not be read. */
  drive?: DriveStatus | null;
  /** When the timed messages last ran; null when that could not be read. */
  poll?: PollStatus | null;
  /** One sentence per template Meta moved to another category (lib/wa-template-category). */
  templateNotices?: string[];
  window: { days: number };
  acquisition: {
    spend: number | null;
    /** lib/metrics' `booked` for the range: what the ads optimise for (Schedule). */
    bookedCalls: number; programmeCloses: number;
    contracted: number; collected: number; costPerBookedCall: number | null;
    costPerProgrammeClient: number | null; spendAvailable: boolean;
    /** When the cached ad spend was fetched (hourly refresh). */
    spendAsOf?: string | null;
  };
  /** The one needs-action list (lib/journey): each item carries her card. */
  queue: { name: string; phone: string; kind: string; waitMin: number; overdue: boolean; report?: SavedReport; card?: ClientCard | null }[];
  needsAction: { count: number; overdue: number };
  callsToday: { name: string; phone: string; when: string; bookingUid: string; badge?: DecisionBadge; report?: SavedReport; card?: ClientCard | null }[];
  dmPresence?: PresenceRate;
  health: {
    sent24: number; failed24: number; byTemplate: { name: string; sent: number; last: string }[];
    templates30d?: { name: string; sent: number; failed: number; capped: number }[];
  };
  capacity: { closed: number; ceiling: number };
  caveats: string[];
  metrics: Summary;
  checklist: ChecklistSummary;
  /** One card per woman on this screen, sorted by urgency (lib/next-action). */
  cards?: ClientCard[];
  cardCounts?: { callsToday: number; summariesToSend: number; followUpsDue: number };
  dropFunnel?: { days: number; bars: FunnelBar[] };
  week?: { won: number; revenue: number };
  /** Past calls nobody marked: all time, test identities left out (lib/metrics). */
  callsWithoutOutcome?: number;
  /** The part of callsWithoutOutcome from the last 7 days. */
  callsWithoutOutcomeWeek?: number;
  /** What was marked done today (IST), newest first (lib/desk-done). */
  doneToday?: { key: string; name: string; what: string; at: number }[];
  /** Which slice of them is on this screen: 14 days, or the catch-up view. */
  markView?: { days: number; catchUp: boolean };
  /** Cashfree payments of a programme amount waiting for his answer (lib/pay-asks). */
  confirmSales?: ConfirmSale[];
  salesNotInMeta?: SaleNotInMeta[];
  /** What needs him about the call fee (lib/fee-desk), and one line when the fees could not be read. */
  feeCards?: FeeDeskCard[];
  feeNotice?: string;
};

/** "14:07" today, "13 Sep 14:07" otherwise — IST, the coach's clock. */
function asOfLabel(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "unknown";
  const opts: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false };
  const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  return day(t) === day(new Date())
    ? t.toLocaleTimeString("en-IN", opts)
    : `${t.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })} ${t.toLocaleTimeString("en-IN", opts)}`;
}

/** How far back "Show older calls to mark" reaches. The server caps it (lib/metrics). */
const CATCH_UP_MARK_DAYS = 90;

const inr = (n: number | null) => (n === null ? "—" : "₹" + n.toLocaleString("en-IN"));

/** Do now items due for longer than this sit under "Show N older than a week". */
const OLDER_AFTER_MS = 7 * 86_400_000;

/** Where the template notices he closed are kept, as a JSON array of the lines. */
const CLOSED_NOTICES_KEY = "desk-closed-notices";

/** A Done or Skip pressed in this visit, kept until the feed shows it. */
type LocalClear = { how: "done" | "skip"; name: string; item: string; phone: string; at: number };

const last10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);
const firstName = (name: string) => name.split(" ")[0] || name;

/** "2:05 pm", IST. */
const istClock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

/**
 * GET /api/admin/drive-setup, or null when it could not be read. Unknown is
 * not "disconnected": a failed read leaves the Connect card hidden rather than
 * nagging him about a set-up that may be fine.
 */
async function readDriveStatus(adminKey: string): Promise<DriveStatus | null> {
  try {
    const r = await fetch("/api/admin/drive-setup", { headers: { "x-admin-key": adminKey }, cache: "no-store" });
    return r.ok ? ((await r.json()) as DriveStatus) : null;
  } catch {
    return null;
  }
}

/** The biggest single drop between two bars, for the sentence under the chart. */
function worstDrop(bars: FunnelBar[]): { label: string; lost: number; from: number } | null {
  let worst: { label: string; lost: number; from: number } | null = null;
  for (let i = 1; i < bars.length; i++) {
    const lost = bars[i - 1].count - bars[i].count;
    if (lost > 0 && (!worst || lost > worst.lost)) worst = { label: bars[i].label, lost, from: bars[i - 1].count };
  }
  return worst;
}

export default function Today({ adminKey, dark = false }: { adminKey: string; dark?: boolean }) {
  const t = (dark ? DARK : LIGHT) as unknown as Tokens;
  const N = inkOf(dark);
  // Shared with Pipeline and Analytics: one range, the same numbers everywhere.
  const [days, setDays] = useRange();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  // 0 = the ordinary 14 days. The catch-up link sets it, to finish older calls in one sitting.
  const [markDays, setMarkDays] = useState(0);
  // The sale moment: revenue this week as last seen in this visit, and the rise to celebrate.
  const lastRevenue = useRef<number | null>(null);
  const [sale, setSale] = useState<number | null>(null);
  const endSale = useCallback(() => setSale(null), []);
  // Cards that left the list since the last load fold away with a tick.
  const lastCards = useRef<Map<string, string> | null>(null);
  const [leaving, setLeaving] = useState<{ key: string; name: string }[]>([]);

  const load = useCallback(async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch(`/api/admin/today?days=${days}${markDays ? `&markDays=${markDays}` : ""}`, { headers: { "x-admin-key": adminKey }, cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      markOwnerDevice();
      const next = (await r.json()) as Data;
      const rise = saleJump(lastRevenue.current, next.week?.revenue);
      lastRevenue.current = typeof next.week?.revenue === "number" ? next.week.revenue : lastRevenue.current;
      if (rise) setSale(rise);
      const keys = new Map((next.cards ?? []).filter((c) => c.primary || c.secondary.length).map((c) => [c.key, c.name] as const));
      if (lastCards.current) {
        const gone = [...lastCards.current].filter(([k]) => !keys.has(k)).map(([key, name]) => ({ key, name: name.split(" ")[0] || name }));
        if (gone.length) {
          setLeaving(gone);
          setTimeout(() => setLeaving([]), 2600);
        }
      }
      lastCards.current = keys;
      setD(next);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [days, adminKey, markDays]);

  // load() flips the button to "Syncing…" before it fetches, on purpose: the
  // first paint and every range change should say a fetch is under way.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  // A press that changed her card reloads the feed, once, a moment later:
  // three quick sends are one reload, not three Sheets reads.
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => { void load(); }, 2500);
  }, [load]);
  useEffect(() => () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); }, []);

  // The clock the cards count down against. Ticked by state, not read during
  // render, so two cards on one screen never disagree about what "now" is.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Whether the bridge to his Drive is set up at all, read from config and
  // never by calling the script, so the Connect card shows only while it is
  // needed. A card whose Drive button meets a script that refuses the stored
  // pairing brings the card back (showConnectCard): every hint for that
  // failure tells him to use the card, so the card has to be there.
  // A fresh read wins (right after he connects); otherwise the status that came
  // in the today feed. Derived, not copied into state by an effect.
  const [driveFresh, setDriveFresh] = useState<DriveStatus | null>(null);
  const [bridgeCode, setBridgeCode] = useState("");
  const [driveJustConnected, setDriveJustConnected] = useState(false);
  const loadDrive = useCallback(() => {
    void readDriveStatus(adminKey).then((s) => { if (s) setDriveFresh(s); });
  }, [adminKey]);
  // The status rides in the today feed (one request on load, not two); the
  // separate read stays for the moment right after he connects.
  const drive = driveFresh ?? d?.drive ?? null;
  const onBridgeResult = useCallback((code: string) => {
    setBridgeCode(code);
    if (code) setDriveJustConnected(false);
  }, []);

  // Done and Skip pressed in this visit, by card key, so the card leaves the
  // list at once instead of after the reload. The item key is kept too: once
  // her card moves on to its next item, that new item shows again.
  const [clearedLocal, setClearedLocal] = useState<Map<string, LocalClear>>(() => new Map());
  // The last Done or Skip, offered back with an Undo button.
  const [undo, setUndo] = useState<(LocalClear & { key: string }) | null>(null);
  const onCleared = useCallback((c: ClientCard, how: "done" | "skip") => {
    const entry: LocalClear = { how, name: c.name, item: c.itemKey, phone: c.phone, at: Date.now() };
    setClearedLocal((prev) => new Map(prev).set(c.key, entry));
    setUndo({ ...entry, key: c.key });
  }, []);
  const undoClear = useCallback(async () => {
    if (!undo) return;
    const u = undo;
    setUndo(null);
    try {
      await fetch("/api/admin/journey-mark", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": adminKey },
        body: JSON.stringify({ phone: u.phone, kind: u.how === "done" ? "desk_done" : "desk_skip", item: u.item, undo: true }),
      });
    } catch {
      // The reload below shows whether the mark is still there.
    }
    setClearedLocal((prev) => {
      const next = new Map(prev);
      next.delete(u.key);
      return next;
    });
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    void load();
  }, [undo, adminKey, load]);

  const hooks: CardHooks = useMemo(
    () => ({ adminKey, onChanged: scheduleReload, onNotice: setNotice, onBridgeResult, desk: true, onCleared }),
    [adminKey, scheduleReload, onBridgeResult, onCleared],
  );

  // Template notices he closed stay closed on this device.
  const [closedNotices, setClosedNotices] = useState<string[]>([]);
  // Read once after the first paint: localStorage does not exist on the server.
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(CLOSED_NOTICES_KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (Array.isArray(saved)) setClosedNotices(saved.filter((x): x is string => typeof x === "string"));
    } catch {
      // Unreadable storage: every notice shows.
    }
  }, []);
  const closeNotice = (line: string) => {
    const next = closedNotices.includes(line) ? closedNotices : [...closedNotices, line];
    setClosedNotices(next);
    try { localStorage.setItem(CLOSED_NOTICES_KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
  };

  // A funnel bar narrows the cards to the women in it.
  const [bar, setBar] = useState<DropKey | null>(null);
  const [showWaiting, setShowWaiting] = useState(false);
  const [showOlder, setShowOlder] = useState(false);

  const cards = d?.cards ?? [];
  const generated = Date.parse(d?.generatedAt ?? "") || nowMs;
  const week = { from: generated - 7 * 86_400_000, to: generated + 1 };
  const catchUp = !!d?.markView?.catchUp;
  // Marked done or skipped, on the server or in this visit: off every to-do list.
  const isCleared = (c: ClientCard) => !!c.cleared || (!!c.itemKey && clearedLocal.get(c.key)?.item === c.itemKey);
  const active = cards.filter((c) => !isCleared(c));
  const hasAction = (c: ClientCard) => !!c.primary || c.secondary.length > 0;
  // New ideal-client bookings (lib/ideal-client-stamp) with a button to press.
  const isIdealFresh = (c: ClientCard) => !c.primary?.danger && !!c.primary && !!c.ideal && isFreshIdeal(c.ideal.at, generated);
  // Due for more than a week before this feed was built.
  const isOlder = (c: ClientCard) => {
    const since = Date.parse(c.dueSince ?? "");
    return Number.isFinite(since) && since < generated - OLDER_AFTER_MS;
  };
  const shown = bar ? active.filter((c) => inDropBar(c, bar, week)) : active;
  const overdue = shown.filter((c) => c.primary?.danger);
  // Pulled above everything but the overdue, so the coach messages her first.
  const idealNow = shown.filter(isIdealFresh);
  const doNow = shown.filter((c) => !c.primary?.danger && !isIdealFresh(c) && hasAction(c));
  const doNowRecent = doNow.filter((c) => !isOlder(c));
  const doNowOlder = doNow.filter(isOlder);
  // The catch-up view shows the older ones inline.
  const doNowShown = catchUp ? doNow : doNowRecent;
  const waiting = shown.filter((c) => !isIdealFresh(c) && !hasAction(c));
  // Cards on the lists above that have waited over 6 hours (lib/journey's queue).
  const overSixKeys = new Set((d?.queue ?? []).filter((q) => q.overdue && q.card).map((q) => q.card!.key));
  const listed = [...overdue, ...idealNow, ...doNowShown];
  const overSix = listed.filter((c) => overSixKeys.has(c.key)).length;

  // Done today: the feed's list, plus Done presses from this visit it does not show yet.
  const serverDone = d?.doneToday ?? [];
  const today = istDayKey(nowMs);
  const localDone = [...clearedLocal]
    .filter(([, v]) => v.how === "done" && istDayKey(v.at) === today)
    .filter(([, v]) => !serverDone.some((s) => last10(s.key.split(":")[0]) === last10(v.phone) && s.what === doneWordsOf(v.item)))
    .map(([k, v]) => ({ key: `local:${k}:${v.item}`, name: v.name, what: doneWordsOf(v.item), at: v.at }));
  const doneToday = [...localDone, ...serverDone].sort((x, y) => y.at - x.at);
  const bars = d?.dropFunnel?.bars ?? [];
  const drop = worstDrop(bars);
  const checksMissed = d?.checklist.checks.slice(0, 3) ?? [];

  // White cards on the cream ground, lifted by a soft shadow made from the theme's own tokens.
  const lift = `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`;
  const page: React.CSSProperties = { background: t.paper, color: t.ink1, minHeight: "100vh", padding: "0 0 64px", fontFamily: FONT.sans };
  const inner: React.CSSProperties = { maxWidth: 880, margin: "0 auto", padding: "0 20px" };
  const box: React.CSSProperties = { background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: 24, boxShadow: lift };
  const heading: React.CSSProperties = { fontFamily: FONT.serif, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1 };
  const kicker: React.CSSProperties = { fontSize: FS.sm, color: t.ink2, fontWeight: 500, lineHeight: 1.4 };
  const h6: React.CSSProperties = { ...heading, fontSize: FS.lg, margin: "40px 0 12px" };
  const sectionHead: React.CSSProperties = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, margin: "40px 0 12px", flexWrap: "wrap" };
  // Tinted bands: clay for "needs you", amber for a caution. Flat, no shadow.
  const alarm: React.CSSProperties = { background: t.clayTint, borderColor: t.clayTint, color: t.clay, boxShadow: "none", padding: "14px 20px" };
  const caution: React.CSSProperties = { background: t.amberTint, borderColor: t.amberTint, color: t.amber, boxShadow: "none", padding: "14px 20px" };
  const dot = (c: string): React.CSSProperties => ({ width: 10, height: 10, borderRadius: RADIUS.chip, background: c, flex: "none" });
  const stack: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 };
  // Large figures on one card, split by hairlines: the 1px gaps show the hairline behind them.
  const figures: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 1, background: t.hairline, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, overflow: "hidden", boxShadow: lift };
  const figure = (basis: number, ground: string = t.card): React.CSSProperties => ({ flex: `1 1 ${basis}px`, background: ground, padding: "20px 24px" });

  const a = d?.acquisition;
  const dmp = d?.dmPresence;
  // The red line when the timed messages have stopped (lib/poll-health).
  const pollBanner = pollBannerText(d?.poll);

  const card = (c: ClientCard) => (
    <JourneyCard key={c.key} t={t} ink={N} card={c} hooks={hooks} nowMs={nowMs} missedMost={checksMissed} />
  );

  const counts = d?.cardCounts;
  const overdueSummaries = cards.filter((c) => c.primary?.id === "summary" && c.primary.danger).length;
  const tiles: { label: string; value: string; sub: string; tone?: string }[] = [
    { label: "Calls today", value: counts ? String(counts.callsToday) : "…", sub: "on your calendar" },
    {
      label: "Summaries to send", value: counts ? String(counts.summariesToSend) : "…",
      sub: overdueSummaries ? `${overdueSummaries} past 30 minutes` : "30 minutes after each call",
      tone: overdueSummaries ? t.clay : undefined,
    },
    { label: "Follow-ups due", value: counts ? String(counts.followUpsDue) : "…", sub: "day 1, 3 and 7" },
    {
      label: "Paid this week", value: d?.week ? String(d.week.won) : "…",
      sub: d?.week ? (d.week.revenue > 0 ? `${inr(d.week.revenue)} collected` : "no programme sales") : "",
      tone: d?.week && d.week.won > 0 ? t.won : undefined,
    },
  ];


  // The hero line: every card not yet done with something to do (the overdue,
  // a fresh ideal booking, Do now), counted before any funnel bar narrows them,
  // plus each payment waiting to be confirmed. Do now items older than a week
  // are left out.
  const needsYou = active.filter((c) => hasAction(c) && (!!c.primary?.danger || isIdealFresh(c) || !isOlder(c))).length
    + (d?.confirmSales?.length ?? 0) + (d?.feeCards?.length ?? 0);
  // The bar counts the same things as Done today and the to-do list: done out of done + still to do.
  const progress = d ? { done: doneToday.length, total: doneToday.length + needsYou } : null;
  const allClear = !!d && needsYou === 0;

  return (
    <div style={page}>
      <div style={inner}>
        <header className="desk-rise desk-rise-1 desk-sweep" style={{ padding: "32px 0 4px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
              <div style={{ ...heading, fontSize: FS.lg }}>Today</div>
              <div style={{ fontSize: FS.md, color: t.ink2, fontWeight: 500 }}>
                {new Date(nowMs).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
              </div>
            </div>
            <Button t={t} variant="secondary" size="sm" busy={busy} onClick={() => { setNowMs(Date.now()); void load(); void loadDrive(); }}>
              {busy ? "Syncing…" : "Refresh"}
            </Button>
          </div>
          <p className={allClear ? "desk-clear" : undefined} style={{ ...heading, margin: "14px 0 0", fontSize: `clamp(${FS.x3}px, 4.6vw, ${FS.x4}px)`, letterSpacing: "-0.02em", lineHeight: 1.15, color: allClear ? t.won : t.ink1 }}>
            {!d ? "…" : needsYou > 0 ? (
              <>
                <span className="desk-mark"><Count value={needsYou} /></span> {needsYou === 1 ? "thing needs" : "things need"} you today
                {doneToday.length > 0 ? (
                  <span style={{ fontSize: FS.md, color: t.won, fontWeight: 600, letterSpacing: 0 }}> · {doneToday.length} done</span>
                ) : null}
              </>
            ) : progress && progress.total > 0 ? "All clear. Nothing needs you right now." : "Nothing needs you right now"}
          </p>
          {d ? (
            <div style={{ marginTop: 16 }}>
              <NextCallChip t={t} calls={d.callsToday} />
            </div>
          ) : null}
          {progress ? <DayProgress t={t} done={progress.done} total={progress.total} /> : null}
          <DailyLine t={t} line={dailyLine(istDayKey(nowMs))} />
        </header>

        {/* 1 — Four tiles. Counts of the cards below, and lib/metrics' wins. */}
        <div className="desk-rise desk-rise-2" style={{ ...figures, marginTop: 24 }}>
          {tiles.map((x) => (
            <div key={x.label} style={figure(150, x.tone === t.clay ? t.clayTint : t.card)}>
              <div style={kicker}>{x.label}</div>
              <div style={{ ...heading, fontSize: FS.x3, letterSpacing: "-0.02em", marginTop: 6, color: x.tone ?? t.ink1 }}>{/^\d+$/.test(x.value) ? <Count value={Number(x.value)} /> : x.value}</div>
              <div style={{ fontSize: FS.xs, color: t.ink2, marginTop: 4, lineHeight: 1.4 }}>{x.sub}</div>
            </div>
          ))}
        </div>

        {d ? (
          <MonthStrip t={t} closed={d.capacity.closed} ceiling={d.capacity.ceiling}
            month={new Date(nowMs).toLocaleDateString("en-IN", { month: "long" })}
            weekRevenue={d.week ? d.week.revenue : null} />
        ) : null}

        {err && <div style={{ ...box, ...alarm, marginTop: 16, fontSize: FS.md }}>Could not load: {err}</div>}
        {pollBanner && (
          <div role="alert" style={{ ...box, ...alarm, marginTop: 16, fontSize: FS.md, fontWeight: 600 }}>{pollBanner}</div>
        )}
        {(d?.templateNotices ?? []).map((line) => (
          closedNotices.includes(line) ? null : (
            <div key={line} role="status" style={{ ...box, ...caution, marginTop: 16, fontSize: FS.base, lineHeight: 1.5, display: "flex", gap: 12, alignItems: "center" }}>
              <span style={{ flex: 1 }}>{line}</span>
              <Button t={t} variant="quiet" size="sm" ariaLabel="Close this notice" onClick={() => closeNotice(line)}>Close</Button>
            </div>
          )
        ))}
        {undo && (
          <div role="status" style={{ ...box, marginTop: 16, padding: "14px 20px", fontSize: FS.base, lineHeight: 1.5, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ flex: 1 }}>{firstName(undo.name)}: {undo.how === "done" ? "moved to Done today." : "skipped for now."}</span>
            <Button t={t} variant="secondary" size="sm" onClick={() => { void undoClear(); }}>Undo</Button>
            <Button t={t} variant="quiet" size="sm" ariaLabel="Dismiss" onClick={() => setUndo(null)}>Close</Button>
          </div>
        )}
        {notice && (
          <div style={{ ...box, ...caution, marginTop: 16, fontSize: FS.base, lineHeight: 1.5, display: "flex", gap: 12, alignItems: "center" }}>
            <span style={{ flex: 1 }}>{notice}</span>
            <Button t={t} variant="quiet" size="sm" ariaLabel="Dismiss" onClick={() => setNotice("")}>Close</Button>
          </div>
        )}

        {/* Before everything else on the screen, because every Drive button
            below depends on it. Gone the moment it has done its job. */}
        {driveJustConnected ? (
          <div style={{ ...box, marginTop: 16, padding: "14px 20px", fontSize: FS.base, fontWeight: 600, color: t.won, display: "flex", alignItems: "center", gap: 10 }}>
            <span aria-hidden="true" style={dot(t.won)} />
            Google Drive connected
          </div>
        ) : drive && showConnectCard(drive, bridgeCode) ? (
          <ConnectDrive adminKey={adminKey} ink={N} status={drive}
            onConnected={() => { setDriveJustConnected(true); setBridgeCode(""); void loadDrive(); }} />
        ) : null}

        <SalesNotInMeta t={t} sales={d?.salesNotInMeta ?? []} />
        {/* Money that arrived and is not yet a recorded sale: one card per payment. */}
        <ConfirmSales t={t} hooks={hooks} nowMs={nowMs} sales={d?.confirmSales ?? []} />
        {/* The call fee: one card for each case that needs him. */}
        {d?.feeNotice ? <div role="status" style={{ ...box, ...caution, marginTop: 16, fontSize: FS.base, lineHeight: 1.5 }}>{d.feeNotice}</div> : null}
        <FeeCards t={t} hooks={hooks} cards={d?.feeCards ?? []} />

        {/* 0 — Overdue: impossible to miss, and the button is right there. */}
        {overdue.length > 0 && (
          <section aria-label="Overdue" className="desk-rise desk-rise-3" style={{ marginTop: 24, background: t.clayTint, borderRadius: RADIUS.card, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: t.clay, fontSize: FS.md, fontWeight: 600, lineHeight: 1.4, margin: "4px 4px 14px" }}>
              <span aria-hidden="true" style={dot(t.clay)} />
              <span>Overdue · {overdue.length} {overdue.length === 1 ? "summary" : "summaries"} past 30 minutes</span>
            </div>
            <div style={stack}>{overdue.map(card)}</div>
          </section>
        )}

        {/* 0b — New ideal clients: budget, urgency, metro and the decision all
            fit. Only cards with a button to press; her card and its button are here. */}
        {idealNow.length > 0 && (
          <section aria-label="New ideal clients" className="desk-rise desk-rise-4" style={{ marginTop: 24 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: t.won, fontSize: FS.md, fontWeight: 600, lineHeight: 1.4, margin: "0 4px 14px" }}>
              <span aria-hidden="true" style={dot(t.won)} />
              <span>{idealNow.length === 1 ? "New ideal client · message her first" : "New ideal clients · message them first"}</span>
            </div>
            <div style={stack}>{idealNow.map(card)}</div>
          </section>
        )}

        {/* 3 — Do now: one card per woman; the red button is the thing to do. */}
        <div className="desk-rise desk-rise-5">
          <div style={sectionHead}>
            <span style={{ ...heading, fontSize: FS.xl }}>Do now</span>
            {d ? (
              <span style={{ fontSize: FS.sm, color: t.ink2 }}>
                {listed.length} to do
                {overSix > 0 ? <span style={{ color: t.clay, fontWeight: 600 }}> · {overSix} waiting over 6 hr</span> : null}
              </span>
            ) : null}
          </div>
          {d && typeof d.callsWithoutOutcome === "number" ? (() => {
            // This week's calls in red; the older ones are a count and the catch-up button.
            const weekCalls = d.callsWithoutOutcomeWeek ?? 0;
            const olderCalls = Math.max(0, d.callsWithoutOutcome - weekCalls);
            return (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, fontSize: FS.sm, color: t.ink2, flexWrap: "wrap" }}>
                <span style={{ color: weekCalls > 0 ? t.clay : t.ink2, fontWeight: weekCalls > 0 ? 600 : 400 }}>
                  {weekCalls > 0 ? `This week: ${weekCalls} ${weekCalls === 1 ? "call needs" : "calls need"} an outcome.` : "Every call this week has an outcome."}
                </span>
                {olderCalls > 0 && !catchUp ? (
                  <>
                    <span>{olderCalls} older without one</span>
                    <Button t={t} variant="quiet" size="sm" onClick={() => setMarkDays(CATCH_UP_MARK_DAYS)}>Show older calls to mark</Button>
                  </>
                ) : null}
              </div>
            );
          })() : null}
          {bar ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, fontSize: FS.sm, color: t.ink2, flexWrap: "wrap" }}>
              <span>Showing the women at {bars.find((b) => b.key === bar)?.label ?? bar} or further who are on this screen.</span>
              <Button t={t} variant="quiet" size="sm" onClick={() => setBar(null)}>Show all</Button>
            </div>
          ) : null}
          {d && doNowShown.length === 0 && overdue.length === 0 && idealNow.length === 0 && (
            <div style={{ ...box, color: t.ink2, fontSize: FS.md }}>{bar ? "Nobody in that bar needs you right now." : "Nothing waiting on you. Rare — enjoy it."}</div>
          )}
          {leaving.length > 0 ? (
            <div style={{ ...stack, marginBottom: 16 }}>
              {leaving.map((x) => (
                <div key={x.key} className="desk-fold" role="status" style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", borderRadius: RADIUS.card, background: t.card, border: `1px solid ${t.won}`, color: t.won, fontSize: FS.md, fontWeight: 600 }}>
                  <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true" style={{ flex: "none" }}>
                    <circle cx="12" cy="12" r="11" fill="currentColor" />
                    <path className="desk-draw" d="M7 12.5l3.2 3.2L17 9" fill="none" stroke={t.card} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>{x.name} · done</span>
                </div>
              ))}
            </div>
          ) : null}
          <div style={stack}>{doNowShown.map(card)}</div>

          {doNowOlder.length > 0 && !catchUp && (
            <div style={{ marginTop: 16 }}>
              <Button t={t} variant="quiet" size="sm" onClick={() => setShowOlder((v) => !v)}>
                {showOlder ? `Hide ${doNowOlder.length} older than a week` : `Show ${doNowOlder.length} older than a week`}
              </Button>
              {showOlder ? <div style={{ ...stack, marginTop: 12 }}>{doNowOlder.map(card)}</div> : null}
            </div>
          )}

          {waiting.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <Button t={t} variant="quiet" size="sm" onClick={() => setShowWaiting((v) => !v)}>
                {showWaiting ? "Hide" : "Show"} {waiting.length} with nothing to do yet
              </Button>
              {showWaiting ? <div style={{ ...stack, marginTop: 12 }}>{waiting.map(card)}</div> : null}
            </div>
          )}
        </div>

        {/* Done today: what was marked done since midnight (IST), newest first. */}
        {d && doneToday.length > 0 ? (
          <section aria-label="Done today">
            <div style={{ ...sectionHead, justifyContent: "flex-start", alignItems: "center", gap: 10 }}>
              <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true" style={{ flex: "none", color: t.won }}>
                <circle cx="12" cy="12" r="11" fill="currentColor" />
                <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke={t.card} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span style={{ ...heading, fontSize: FS.xl, color: t.won }}>Done today · {doneToday.length}</span>
            </div>
            <div style={{ ...box, padding: "4px 24px" }}>
              {doneToday.map((x, i) => (
                <div key={x.key} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, padding: "12px 0", borderTop: i ? `1px solid ${t.hairline}` : "none", fontSize: FS.base, lineHeight: 1.4 }}>
                  <span style={{ overflowWrap: "anywhere" }}>{x.name} · {x.what}</span>
                  <span style={{ flex: "none", fontSize: FS.xs, color: t.ink2 }}>{istClock(x.at)}</span>
                </div>
              ))}
            </div>
          </section>
        ) : d && active.some(hasAction) ? (
          <div style={{ marginTop: 24, fontSize: FS.sm, color: t.ink2 }}>Nothing marked done yet today.</div>
        ) : null}

        {/* 2 — Where this week's women stop. A bar filters the cards above to them. */}
        <div style={{ ...box, marginTop: 40 }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
            <h2 style={{ ...heading, margin: 0, fontSize: FS.xl }}>This week: where clients drop off</h2>
            <span style={{ fontSize: FS.xs, color: t.ink2 }}>last 7 days · tap a bar</span>
          </div>
          {d ? (
            <StageFunnel t={t} stages={bars} ariaLabel="This week: where clients drop off"
              onSelect={(key) => setBar((b) => (b === key ? null : (key as DropKey)))} />
          ) : (
            <div style={{ fontSize: FS.base, color: t.ink2 }}>…</div>
          )}
          <p style={{ margin: "16px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
            Women who came in over the last 7 days, by the furthest step each reached.
            {drop ? <> The biggest loss: <strong style={{ color: t.ink1 }}>{drop.lost} of {drop.from}</strong> never reached {drop.label}.</> : null}
          </p>
        </div>

        {/* 4 — What you miss most on calls: what to change tomorrow. */}
        {d?.checklist && d.checklist.callsScored > 0 && (
          <div style={{ ...box, marginTop: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ ...heading, fontSize: FS.lg }}>What you miss most on calls</span>
              <span style={{ fontSize: FS.base, color: t.amber, fontWeight: 700, background: t.amberTint, borderRadius: RADIUS.chip, padding: "4px 12px" }}>
                {d.checklist.avgMisses}/10 missed per call
              </span>
            </div>
            <ol style={{ margin: "16px 0 0", paddingLeft: 20, display: "grid", gap: 8 }}>
              {d.checklist.checks.slice(0, 3).map((c) => (
                <li key={c.key} style={{ fontSize: FS.md, lineHeight: 1.5 }}>
                  {c.label} <span style={{ color: t.ink2, fontSize: FS.sm }}>· missed {c.missed} of {c.total}</span>
                </li>
              ))}
            </ol>
            <div style={{ fontSize: FS.xs, color: t.ink2, marginTop: 12, lineHeight: 1.5 }}>
              From {d.checklist.callsScored} scored call{d.checklist.callsScored === 1 ? "" : "s"}. Tick the checklist after each call to keep this true.
            </div>
          </div>
        )}

        {/* Headline numbers. From lib/metrics, over the shared range. */}
        <div style={{ ...sectionHead, alignItems: "center" }}>
          <span style={{ ...heading, fontSize: FS.xl }}>Numbers</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {RANGE_CHOICES.map((w) => (
              <Button key={w} t={t} size="sm" variant={days === w ? "primary" : "secondary"} onClick={() => setDays(w)}>
                {rangeLabel(w)}
              </Button>
            ))}
          </div>
        </div>
        {(() => {
          const m = d?.metrics;
          const numberTiles: { label: string; value: string; sub: string; tone?: string }[] = [
            { label: "Leads", value: m ? String(m.leads) : "…", sub: m ? `${pct(m.leadToBooked)} booked` : "" },
            { label: "Booked", value: m ? String(m.booked) : "…", sub: m ? `${m.cancelled} cancelled` : "" },
            {
              label: "Show-up rate", value: m ? pct(m.showUpRate) : "…",
              sub: m ? `${m.attended} came · ${m.noShow} no-show${m.attendanceUnknown ? ` · ${m.attendanceUnknown} unknown` : ""}` : "",
              tone: m && m.showUpRate !== null && m.showUpRate < 0.6 ? t.amber : undefined,
            },
            { label: "Won", value: m ? String(m.won) : "…", sub: m ? (m.revenue > 0 ? `${inr(m.revenue)} collected` : "no programme sales") : "", tone: m && m.won > 0 ? t.won : undefined },
            // lib/metrics' consultFees: any payment of ₹299 or less — the old
            // consult fee, or a ₹1 test, which can still arrive. Undated on
            // purpose: a test after 28-Nov lands here too.
            { label: "Old fees & tests", value: m ? String(m.consultFees.count) : "…", sub: m ? `${inr(m.consultFees.amount)} · ₹299 or less · not revenue` : "" },
          ];
          return (
            <div style={figures}>
              {numberTiles.map((x) => (
                <div key={x.label} style={figure(140)}>
                  <div style={kicker}>{x.label}</div>
                  <div style={{ ...heading, fontSize: FS.x2, letterSpacing: "-0.02em", marginTop: 6, color: x.tone ?? t.ink1 }}>{x.value}</div>
                  <div style={{ fontSize: FS.xs, color: t.ink2, marginTop: 4, lineHeight: 1.4 }}>{x.sub}</div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* The one number this screen is trying to move. Shown as an em dash,
            never 0%, until something has actually been marked. */}
        <div style={{ ...box, marginTop: 16, padding: "16px 24px",
          display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span style={{ fontSize: FS.base, fontWeight: 600,
            color: dmp && dmp.pct !== null && dmp.pct >= DM_PRESENCE_TARGET_PCT ? t.won : t.ink1 }}>
            {dmp ? formatDmPresence(dmp) : "Decision-maker present: …"}
          </span>
          <span style={{ fontSize: FS.xs, color: t.ink2 }}>
            {dmp && dmp.unmarked > 0
              ? `${dmp.unmarked} held call${dmp.unmarked === 1 ? "" : "s"} not marked · target ${DM_PRESENCE_TARGET_PCT}%`
              : `target ${DM_PRESENCE_TARGET_PCT}%`}
          </span>
        </div>

        {/* Acquisition */}
        <div style={sectionHead}>
          <span style={{ ...heading, fontSize: FS.xl }}>Acquisition cost</span>
          <span style={{ fontSize: FS.sm, color: t.ink2 }}>
            {rangeLabel(days)} · same range as above
            {d?.acquisition.spendAsOf ? ` · ad spend as of ${asOfLabel(d.acquisition.spendAsOf)}` : ""}
          </span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 16 }}>
          <div style={box}>
            <div style={kicker}>Cost per booked call</div>
            <div style={{ ...heading, fontSize: FS.x3, letterSpacing: "-0.02em", marginTop: 8 }}>
              {inr(a?.costPerBookedCall ?? null)}
            </div>
            <div style={{ fontSize: FS.sm, color: t.ink2, marginTop: 8 }}>
              {a?.bookedCalls ?? 0} booked · {a?.spendAvailable ? inr(Math.round(a.spend ?? 0)) : "spend n/a"} spend
            </div>
            <div style={{ height: 1, background: t.hairline, margin: "16px 0 12px" }} />
            {/* No target until the owner sets one: the old "under ₹1,500" was a
                target for ₹299 payers, not for free bookings. */}
            <div style={{ fontSize: FS.xs, color: t.ink2 }}>What the ads optimise for · no target set yet</div>
          </div>
          <div style={box}>
            <div style={kicker}>Cost per programme client</div>
            <div style={{ ...heading, fontSize: FS.x3, letterSpacing: "-0.02em", marginTop: 8 }}>
              {inr(a?.costPerProgrammeClient ?? null)}
            </div>
            <div style={{ fontSize: FS.sm, color: t.ink2, marginTop: 8 }}>
              {a?.programmeCloses ?? 0} closes · {inr(a?.contracted ?? 0)} contracted
              {(a?.collected ?? 0) > 0 && (a?.collected ?? 0) !== (a?.contracted ?? 0)
                ? ` · ${inr(a?.collected ?? 0)} collected` : ""}
            </div>
            <div style={{ height: 1, background: t.hairline, margin: "16px 0 12px" }} />
            <div style={{ fontSize: FS.xs, color: t.ink2 }}>
              {(a?.programmeCloses ?? 0) === 0 ? "No closes in window — too young to judge" : "Against ₹15,000–40,000 per client"}
            </div>
          </div>
        </div>

        {/* Automation health */}
        <div style={h6}>Automation health · 24h</div>
        <div style={box}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={dot((d?.health.failed24 ?? 0) > 0 ? t.clay : (d?.health.sent24 ?? 0) > 0 ? t.won : t.ink3)} />
            <span style={{ fontSize: FS.md, fontWeight: 500 }}>
              {d ? `${d.health.sent24} delivered · ${d.health.failed24} failed` : "…"}
            </span>
          </div>
          {(d?.health.failed24 ?? 0) > 0 && (
            <div style={{ fontSize: FS.sm, color: t.clay, background: t.clayTint, borderRadius: RADIUS.cell, padding: "10px 14px", marginTop: 12, lineHeight: 1.5 }}>
              Failures are usually Meta&rsquo;s marketing frequency cap. The message was sent and never arrived.
            </div>
          )}
          <div style={{ marginTop: 16, display: "flex", flexDirection: "column" }}>
            {d?.health.byTemplate.map((x) => (
              <div key={x.name} style={{ display: "flex", justifyContent: "space-between", fontSize: FS.sm, color: t.ink2, gap: 12, padding: "8px 0", borderTop: `1px solid ${t.hairline}` }}>
                <span style={{ overflowWrap: "anywhere" }}>{x.name}</span><span style={{ fontFamily: FONT.mono, color: t.ink1 }}>{x.sent}</span>
              </div>
            ))}
          </div>
          {(d?.health.templates30d ?? []).some((x) => x.failed > 0) && (
            <div style={{ marginTop: 16, display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: FS.sm, color: t.ink3, fontWeight: 500, paddingBottom: 8 }}>Last 30 days · sent · capped by Meta · other failures</div>
              {(d?.health.templates30d ?? []).filter((x) => x.failed > 0).map((x) => (
                <div key={x.name} style={{ display: "flex", justifyContent: "space-between", fontSize: FS.sm, color: t.ink2, gap: 12, padding: "8px 0", borderTop: `1px solid ${t.hairline}` }}>
                  <span style={{ overflowWrap: "anywhere" }}>{x.name}</span>
                  <span style={{ flex: "none", fontFamily: FONT.mono }}>{x.sent} · <span style={{ color: x.capped ? t.clay : t.ink2 }}>{x.capped}</span> · {x.failed - x.capped}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* The switches: what may go by itself, and the links the follow-ups carry. */}
        <div style={h6}>Settings</div>
        {/* Mounted on demand: each card reads its own settings, and two more
            requests on every load cost cold-start CPU for something he opens
            rarely. */}
        {showSettings ? (
          <div id="payment-links" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 16 }}>
            <div style={{ minWidth: 0 }}><AutomationToggles t={t} apiKey={adminKey} /></div>
            <div style={{ minWidth: 0 }}><MetaTestCard t={t} apiKey={adminKey} /></div>
            <div style={{ minWidth: 0 }}><PaymentLinksCard t={t} apiKey={adminKey} /></div>
            <div style={box}><RetentionCard t={t} apiKey={adminKey} /></div>
            {/* AutomationToggles, MetaTestCard and PaymentLinksCard are cards of their own; Retention still sits in one here. */}
            {/* Shows only while THYROWELL_INVITE is "owner": his own test of the invite. */}
            <ThyroWellInviteTest t={t} adminKey={adminKey} nowMs={nowMs} box={box} />
          </div>
        ) : (
          <Button t={t} variant="secondary" size="md" onClick={() => setShowSettings(true)}>
            Open settings: automatic messages and payment links
          </Button>
        )}

        {d?.caveats?.length ? (
          <div style={{ marginTop: 24, fontSize: FS.xs, color: t.ink2, lineHeight: 1.6 }}>
            {d.caveats.map((c) => <div key={c}>· {c}</div>)}
          </div>
        ) : null}
      </div>
      {sale !== null ? <SaleMoment t={t} amount={sale} onDone={endSale} /> : null}
    </div>
  );
}

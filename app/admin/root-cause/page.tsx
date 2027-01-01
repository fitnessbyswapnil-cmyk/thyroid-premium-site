"use client";

/**
 * /admin/root-cause — the Root Cause consultation for one booked woman: a cover
 * with what she told us, then five steps (lib/root-cause) the owner reveals one
 * at a time while sharing his screen on the call, and saves as a PDF to send
 * her afterwards. Step 3, the Root Cause Map, links each sign she ticked to the
 * numbered root it comes from and ends on "1 + 2 + … = the handbrake".
 *
 * Built from her quiz answers (the newest full set on her rows), and from her
 * report's numbers once the reader has verified them (/api/admin/report-markers).
 * Until then, step 2 says it is waiting and the map comes from her answers.
 * The signs in step 1 are ticked live on the call; nothing is saved.
 *
 * The page lists the calls of the next 2 days; ?for=<card key> opens one.
 * "Start presenting" hides everything but step 1; → or Space shows the next
 * step, ← goes back, Esc stops. The call sheet and the buttons never print.
 * Her money answer on the call sheet stays folded until the owner opens it, and
 * folds again each time he presents.
 *
 * Nothing is sent from here, and nothing is written.
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { ClientCard } from "@/lib/next-action";
import { buildFlow, moneyLine, ROOTS, type Marker, type MarkerRow } from "@/lib/root-cause";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { BodyMap } from "./BodyMap";
import { readAdminKey } from "../adminKey";
import { StartWithQuestion } from "../StartWithQuestion";
import { FONT } from "../tokens";

const RED = "#B01030";
const WINE = "#4F0716";
const CREAM = "#FBF7F0";
const SAND = "#F3EEDD";
const WASH = "#F5E6E2";
const INK = "#22090F";
const INK2 = "#5B4E48";
const INK3 = "#7A6D66";
const LINE = "#E6DACB";
const GREEN = "#1B7F52";
const AMBER = "#A85A0B";
const YELLOW = "#FFD75E";
const STEPS = 5;

const firstName = (name: string) => {
  const f = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
};

/** A small drawn up or down arrow for a value above or below its range. */
const Dir = ({ d }: { d: "low" | "high" }) => (
  <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
    <path d={d === "high" ? "M5 11V1.5M1.5 5L5 1.5 8.5 5" : "M5 1v9.5M1.5 7L5 10.5 8.5 7"} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Check = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2 6.4l2.6 2.6L10 3.4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Tick = ({ on }: { on: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="7.2" fill={on ? GREEN : "none"} stroke={on ? GREEN : INK3} strokeWidth="1.4" strokeDasharray={on ? undefined : "2.4 2"} />
    {on ? <path d="M4.6 8.2l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /> : null}
  </svg>
);

const CSS = `
  .rc { font-family: ${FONT.sans}; color: ${INK}; font-variant-numeric: tabular-nums; }
  .rc ::selection { background: ${WASH}; color: ${WINE}; }
  .rc button:focus-visible, .rc a:focus-visible { outline: 3px solid ${RED}; outline-offset: 3px; }
  .rc-flow { max-width: 1080px; margin: 0 auto; padding: 32px 28px 150px; }

  .rc-cover { background: #fff; border: 1px solid ${LINE}; border-radius: 28px; padding: 30px 34px 28px; box-shadow: 0 18px 40px -28px rgba(79,7,22,.35); margin-bottom: 44px; }
  .rc-cover-top { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-bottom: 20px; border-bottom: 1px solid ${LINE}; }
  .rc-cover-top img { width: 56px; height: 56px; border-radius: 50%; object-fit: cover; border: 2px solid ${RED}; }
  .rc-who b { display: block; font: 700 18px/1.2 ${FONT.serif}; }
  .rc-who span { font-size: 14px; color: ${INK2}; }
  .rc-stamp { margin-left: auto; text-align: right; font-size: 14px; color: ${INK2}; line-height: 1.4; }
  .rc-stamp b { display: block; font: 700 15px ${FONT.serif}; color: ${RED}; }
  .rc-hero { font: 700 46px/1.08 ${FONT.serif}; margin: 26px 0 10px; letter-spacing: -.02em; text-wrap: balance; max-width: 820px; }
  .rc-hero mark { background: linear-gradient(transparent 58%, ${YELLOW} 58% 92%, transparent 92%); color: inherit; padding: 0 2px; }
  .rc-sub { font-size: 18px; color: ${INK2}; margin: 0 0 22px; max-width: 62ch; line-height: 1.5; }
  .rc-tell { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
  .rc-tell div { background: ${SAND}; border-radius: 16px; padding: 12px 16px; }
  .rc-tell span { display: block; font-size: 13.5px; color: ${INK2}; margin-bottom: 3px; }
  .rc-tell b { font: 600 17px/1.35 ${FONT.serif}; color: ${WINE}; }

  .rc-step { position: relative; padding-left: 84px; margin-bottom: 52px; }
  .rc-step::before { content: ""; position: absolute; left: 29px; top: 70px; bottom: -48px; width: 2px; background: repeating-linear-gradient(${LINE} 0 7px, transparent 7px 13px); }
  .rc-step:last-of-type::before { display: none; }
  .rc-badge { position: absolute; left: 0; top: 0; width: 60px; height: 60px; border-radius: 50%; background: ${WINE}; color: #fff; font: 700 24px/60px ${FONT.serif}; text-align: center; box-shadow: 0 0 0 7px ${CREAM}, 0 10px 22px -12px rgba(79,7,22,.6); }
  .rc-title { font: 700 32px/1.15 ${FONT.serif}; margin: 10px 0 20px; letter-spacing: -.01em; text-wrap: balance; }
  .rc-panel { background: #fff; border: 1px solid ${LINE}; border-radius: 22px; padding: 20px 24px; }

  .rc-chips { display: flex; flex-wrap: wrap; gap: 10px; }
  .rc-chip { font: 500 17px ${FONT.serif}; border-radius: 999px; padding: 11px 18px; border: 1.5px dashed ${LINE}; color: ${INK2}; background: #fff; cursor: pointer; transition: background-color .25s, border-color .25s, color .25s, transform .25s cubic-bezier(.2,.8,.2,1); display: inline-flex; align-items: center; gap: 8px; }
  .rc-chip:hover { border-color: ${RED}; }
  .rc-chip[aria-pressed="true"] { border: 1.5px solid ${RED}; background: ${WASH}; color: ${RED}; transform: translateY(-1px); }
  .rc-chip svg { flex: none; }
  .rc-tally { margin-top: 18px; font: 600 18px ${FONT.serif}; color: ${WINE}; }
  .rc-tally b { color: ${RED}; font-size: 26px; }

  .rc-report { display: grid; gap: 16px; }
  .rc-report .rc-map { padding: 18px 10px 16px; }
  .rc-legend { justify-content: center; }
  .rc-bodymap { width: 100%; height: auto; display: block; }
  .rc-pulse { animation: rcPulse 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes rcPulse { 0%, 100% { opacity: .12; transform: scale(.85); } 50% { opacity: .28; transform: scale(1.15); } }
  .rc-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 13px; color: ${INK2}; margin-top: 8px; }
  .rc-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
  .rc-count { display: flex; align-items: baseline; gap: 14px; margin-bottom: 16px; }
  .rc-count .big { white-space: nowrap; font: 700 66px/1 ${FONT.serif}; color: ${RED}; letter-spacing: -.02em; }
  .rc-count .big small { font-size: 26px; color: ${INK2}; }
  .rc-count p { margin: 0; font-size: 16px; color: ${INK2}; line-height: 1.45; }
  .rc-grp + .rc-grp { padding-top: 4px; }
  .rc-grp h5 { font: 700 15px ${FONT.serif}; margin: 0 0 6px; display: flex; align-items: center; gap: 8px; }
  .rc-grp h5 i { width: 10px; height: 10px; border-radius: 50%; }
  .rc-mrow { display: grid; grid-template-columns: 1fr 70px 74px; gap: 10px; align-items: center; padding: 7px 0; font-size: 15px; }
  .rc-mrow .v { font: 600 16px ${FONT.serif}; display: inline-flex; justify-content: flex-end; align-items: center; gap: 4px; }
  .rc-groups { columns: 2; column-gap: 34px; }
  .rc-groups .rc-grp { break-inside: avoid; padding-bottom: 12px; }
  .rc-mini { position: relative; height: 8px; border-radius: 99px; background: linear-gradient(90deg, ${WASH} 0 22%, #E3F1E9 22% 78%, ${WASH} 78% 100%); }
  .rc-mini.one { background: ${SAND}; }
  .rc-mini i { position: absolute; top: 50%; width: 13px; height: 13px; border-radius: 50%; transform: translate(-50%, -50%); border: 2px solid #fff; outline: 1px solid rgba(34,9,15,.18); }
  .rc-wait { font: 500 19px/1.5 ${FONT.serif}; color: ${WINE}; margin: 0 0 12px; }
  .rc-wait + p { margin: 0; font-size: 15px; color: ${INK2}; line-height: 1.5; }

  .rc-mapgrid { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 16px; align-items: start; }
  .rc-mapgrid.solo { grid-template-columns: 1fr; }
  .rc-feel { background: #fff; border: 1px solid ${LINE}; border-radius: 20px; padding: 16px 18px; }
  .rc-feel h4, .rc-roots-h { font: 700 16px ${FONT.serif}; color: ${WINE}; margin: 0 0 4px; }
  .rc-feel ul { list-style: none; margin: 0; padding: 0; }
  .rc-feel li { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid ${LINE}; font: 500 16px/1.3 ${FONT.serif}; }
  .rc-feel li:last-child { border-bottom: 0; }
  .rc-feel li span:last-child { display: inline-flex; gap: 4px; flex: none; }
  .rc-dot { display: inline-block; width: 22px; height: 22px; border-radius: 50%; background: var(--c); color: #fff; font: 700 12px/22px ${FONT.serif}; text-align: center; flex: none; }
  .rc-roots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
  .rc-roots.one { grid-template-columns: 1fr; }
  .rc-root { background: #fff; border: 1px solid ${LINE}; border-left: 5px solid var(--c); border-radius: 18px; padding: 16px 18px 15px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 10px 24px -22px rgba(34,9,15,.5); }
  .rc-root h4 { margin: 0; display: flex; align-items: center; gap: 10px; font: 700 20px/1.2 ${FONT.serif}; color: ${INK}; }
  .rc-root h4 .rc-dot { width: 28px; height: 28px; line-height: 28px; font-size: 14px; }
  .rc-tags { display: flex; flex-wrap: wrap; gap: 6px; }
  .rc-tag { font: 600 14px ${FONT.sans}; background: ${WASH}; color: ${RED}; border-radius: 999px; padding: 4px 11px; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
  .rc-tag.told { background: ${SAND}; color: ${WINE}; }
  .rc-tag small { font-weight: 500; font-size: 13px; }
  .rc-root p { margin: 0; font-size: 15.5px; line-height: 1.5; color: ${INK2}; }
  .rc-root .beh { margin-top: auto; padding-top: 10px; border-top: 1px solid ${LINE}; font-size: 14.5px; line-height: 1.45; }
  .rc-root .beh b { color: ${WINE}; }

  .rc-bar { margin-top: 16px; background: ${WINE}; color: #fff; border-radius: 24px; padding: 22px 26px 24px; position: relative; overflow: hidden; }
  .rc-bar::after { content: ""; position: absolute; right: -70px; top: -70px; width: 220px; height: 220px; border-radius: 50%; border: 36px solid rgba(255,255,255,.05); }
  .rc-bar .q { font: 500 17px ${FONT.serif}; color: #F2C9D0; margin-bottom: 12px; }
  .rc-eq { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; position: relative; z-index: 1; }
  .rc-eq .p { background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.2); border-radius: 999px; padding: 7px 14px 7px 8px; font: 600 16px ${FONT.serif}; display: inline-flex; align-items: center; gap: 8px; }
  .rc-eq .p .rc-dot { box-shadow: 0 0 0 2px rgba(255,255,255,.85); }
  .rc-eq .op { font: 700 22px/1 ${FONT.serif}; color: #F2C9D0; }
  .rc-eq .res { background: ${YELLOW}; color: ${WINE}; border-radius: 999px; padding: 9px 18px; font: 700 19px ${FONT.serif}; }
  .rc-bar .solo { font: 700 30px/1.22 ${FONT.serif}; max-width: 30ch; text-wrap: balance; position: relative; z-index: 1; }

  .rc-pairs { display: grid; gap: 0; }
  .rc-pair { display: grid; grid-template-columns: minmax(0, 1fr) 36px minmax(0, 1.4fr); align-items: center; gap: 10px; padding: 16px 0; border-bottom: 1px solid ${LINE}; }
  .rc-pair:last-child { border-bottom: 0; }
  .rc-pair .l { font: 600 18px ${FONT.serif}; }
  .rc-pair .ar { color: ${RED}; display: flex; justify-content: center; }
  .rc-pair .r { font-size: 16px; color: ${INK2}; line-height: 1.45; }

  .rc-pillars { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
  .rc-pil { border-radius: 22px; padding: 20px 20px 22px; border: 1px solid var(--b); background: var(--w); }
  .rc-pil .num { font: 700 44px/1 ${FONT.serif}; color: var(--c); }
  .rc-pil b { display: block; font: 700 22px/1.2 ${FONT.serif}; margin-top: 10px; color: ${INK}; }
  .rc-pil p { margin: 8px 0 0; font-size: 15.5px; line-height: 1.5; color: ${INK2}; }
  .rc-close { margin-top: 22px; font: 600 20px ${FONT.serif}; color: ${WINE}; text-align: center; }

  .rc-sign { display: flex; align-items: center; gap: 14px; justify-content: center; margin-top: 46px; padding-top: 24px; border-top: 1px solid ${LINE}; }
  .rc-sign img { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; }
  .rc-sign b { display: block; font: 700 16px ${FONT.serif}; }
  .rc-sign span { font-size: 13px; color: ${INK3}; }
  .rc-foot { text-align: center; font-size: 12.5px; color: ${INK3}; margin-top: 14px; }

  .rc-ctrl { position: fixed; right: 22px; bottom: 22px; display: flex; gap: 8px; z-index: 10; align-items: center; background: rgba(251,247,240,.92); padding: 8px; border-radius: 999px; border: 1px solid ${LINE}; box-shadow: 0 12px 30px -16px rgba(34,9,15,.45); }
  .rc-ctrl .pos { font: 600 13px ${FONT.sans}; color: ${INK2}; padding: 0 8px; }
  .rc-step.rc-in { animation: rcRise .6s cubic-bezier(.16,1,.3,1); }
  @keyframes rcRise { from { opacity: 0; transform: translateY(28px); filter: blur(4px); } to { opacity: 1; transform: none; filter: none; } }
  @media (prefers-reduced-motion: reduce) { .rc-step.rc-in, .rc-pulse { animation: none; } .rc-chip { transition: none; } }

  @media screen and (max-width: 760px) {
    .rc-flow { padding: 20px 16px 130px; }
    .rc-cover { padding: 22px 20px; }
    .rc-stamp { margin-left: 0; text-align: left; }
    .rc-hero { font-size: 32px; }
    .rc-step { padding-left: 0; padding-top: 70px; }
    .rc-step::before { display: none; }
    .rc-title { font-size: 26px; }
    .rc-report, .rc-pillars, .rc-mapgrid, .rc-roots { grid-template-columns: 1fr; }
    .rc-groups { columns: 1; }
    .rc-pair { grid-template-columns: 1fr; gap: 4px; }
    .rc-pair .ar { display: none; }
    .rc-bar { padding: 20px 18px 22px; }
    .rc-bar .solo { font-size: 24px; }
  }
  @page { size: A4; margin: 11mm; }
  @media print {
    .no-print { display: none !important; }
    html, body { background: #fff !important; }
    .rc { background: #fff !important; }
    .rc-flow { padding: 0; max-width: none; }
    .rc-cover { box-shadow: none; margin-bottom: 26px; }
    .rc-step { display: block !important; margin-bottom: 30px; padding-left: 74px; animation: none !important; }
    .rc-step::before { display: none; }
    .rc-badge { box-shadow: none; width: 52px; height: 52px; line-height: 52px; font-size: 21px; }
    .rc-title { break-after: avoid; margin-top: 8px; }
    .rc-panel, .rc-chips, .rc-map, .rc-grp, .rc-feel, .rc-root, .rc-bar, .rc-pair, .rc-pil, .rc-cover { break-inside: avoid; }
    .rc-root, .rc-cover { box-shadow: none; }
    .rc-step[data-step="3"] { break-before: page; }
    .rc-mapgrid { grid-template-columns: 1fr; }
    .rc-feel ul { columns: 2; column-gap: 28px; }
    .rc-feel li { break-inside: avoid; }
    .rc-hero { font-size: 34px; } .rc-title { font-size: 24px; } .rc-count .big { font-size: 50px; } .rc-bar .solo { font-size: 24px; }
    .rc-chip:not([aria-pressed="true"]) { display: none; }
    .rc-pulse { animation: none; }
    .rc * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
`;

export default function RootCausePage() {
  const [key, setKey] = useState("");
  const [cards, setCards] = useState<ClientCard[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState("");
  const [feels, setFeels] = useState<string[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [shown, setShown] = useState(STEPS);

  // The key and ?for= live in this browser, which the server render cannot see.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKey(readAdminKey());
    setPick(new URLSearchParams(window.location.search).get("for") ?? "");
  }, []);

  useEffect(() => {
    if (!key) return;
    (async () => {
      const r = await fetch("/api/admin/today?days=30", { headers: { "x-admin-key": key } });
      if (!r.ok) { setErr(r.status === 401 ? "Open /admin and sign in first." : `The desk did not load (HTTP ${r.status}).`); return; }
      const j = (await r.json()) as { cards?: ClientCard[] };
      setCards(j.cards ?? []);
      setLoadedAt(Date.now());
    })().catch(() => setErr("The desk did not load. Check the connection."));
  }, [key]);

  const calls = useMemo(() => {
    const now = loadedAt;
    return (cards ?? [])
      .filter((c) => c.bookingUid && c.callAt)
      .filter((c) => { const t = Date.parse(c.callAt); return Number.isFinite(t) && t > now - 2 * 3600_000 && t < now + 2 * 86_400_000; })
      .sort((a, b) => Date.parse(a.callAt) - Date.parse(b.callAt));
  }, [cards, loadedAt]);
  const card = calls.find((c) => c.key === pick) ?? null;

  // Her report's numbers once the reader has verified them (/api/admin/report-markers).
  const [read, setRead] = useState<{ phone: string; markers: Marker[] } | null>(null);
  const phone = card?.phone ?? "";
  useEffect(() => {
    if (!key || !phone) return;
    let live = true;
    fetch(`/api/admin/report-markers?phone=${encodeURIComponent(phone)}`, { headers: { "x-admin-key": key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { status?: string; markers?: Marker[] } | null) => {
        if (live && j?.status === "verified" && Array.isArray(j.markers)) setRead({ phone, markers: j.markers });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [key, phone]);
  const markers = read && read.phone === phone ? read.markers : undefined;

  const flow = useMemo(() => card
    ? buildFlow({ name: firstName(card.name), answers: card.answers, markers, reportState: card.report || card.reportPending ? "waiting" : "none", feels })
    : null, [card, feels, markers]);

  const open = (k: string) => {
    setPick(k);
    setFeels([]);
    setPresenting(false);
    setShown(STEPS);
    window.history.replaceState(null, "", k ? `?for=${encodeURIComponent(k)}` : window.location.pathname);
  };

  const go = useCallback((n: number) => {
    const next = Math.max(1, Math.min(STEPS, n));
    setShown(next);
    requestAnimationFrame(() => document.querySelector(`[data-step="${next}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }, []);

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(shown + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(shown - 1); }
      else if (e.key === "Escape") { setPresenting(false); setShown(STEPS); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, shown, go]);

  const btn = (primary: boolean): React.CSSProperties => ({ minHeight: 44, padding: "0 18px", borderRadius: 999, border: primary ? 0 : `1px solid ${LINE}`, background: primary ? RED : "#fff", color: primary ? "#fff" : INK, fontWeight: 600, fontSize: 15, cursor: "pointer", fontFamily: FONT.sans });
  const toggle = (label: string) => setFeels((f) => (f.includes(label) ? f.filter((x) => x !== label) : [...f, label]));
  const visible = (n: number) => !presenting || n <= shown;
  const signs = feels.length;
  const dot = (n: number) => ({ "--c": flow?.map.find((c) => c.n === n)?.color ?? INK3 }) as React.CSSProperties;
  const mini = (m: MarkerRow) => {
    if (m.low === null || m.high === null || m.high <= m.low) return <div className="rc-mini one" />;
    const x = Math.max(4, Math.min(96, 22 + ((m.value - m.low) / (m.high - m.low)) * 56));
    return <div className="rc-mini"><i style={{ left: `${x}%`, background: m.status === "ok" ? GREEN : RED }} /></div>;
  };
  const step = (n: number, title: string, body: React.ReactNode) =>
    visible(n) ? (
      <section key={n} data-step={n} className={`rc-step${presenting && n === shown ? " rc-in" : ""}`}>
        <div className="rc-badge">{n}</div>
        <div className="rc-title">{title}</div>
        {body}
      </section>
    ) : null;

  return (
    <div className="rc" style={{ background: CREAM, minHeight: "100vh" }}>
      <style>{CSS}</style>

      {!presenting ? (
        <div className="no-print" style={{ maxWidth: 980, margin: "0 auto", padding: "24px 24px 0" }}>
          <h1 style={{ fontSize: 26, margin: "0 0 6px" }}>Root Cause consultation</h1>
          <p style={{ margin: "0 0 14px", color: INK2 }}>Pick a call. Share your screen at the Flash Back and press Start presenting; → shows the next step.</p>
          {err ? <p role="alert" style={{ color: RED }}>{err}</p> : null}
          {cards === null && !err ? <p>Loading the calls…</p> : null}
          {cards !== null && !calls.length ? <p>No calls in the next 2 days.</p> : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {calls.map((c) => (
              <button key={c.key} type="button" onClick={() => open(c.key)} style={{ ...btn(false), borderColor: c.key === pick ? RED : LINE, borderWidth: c.key === pick ? 2 : 1 }}>
                {firstName(c.name)} · {new Date(c.callAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" })}
              </button>
            ))}
          </div>
          {flow && card ? (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
                <button type="button" style={btn(true)} onClick={() => { setPresenting(true); setShown(1); window.scrollTo(0, 0); }}>Start presenting</button>
                <button type="button" style={btn(false)} onClick={() => window.print()}>Save as PDF</button>
                {card.report ? <a href={card.report.url} target="_blank" rel="noreferrer" style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Open her report</a> : null}
              </div>
              <div style={{ background: "#FBEEDD", borderRadius: 14, padding: "12px 18px", marginTop: 14 }}>
                <StartWithQuestion stored={card.answers?.pattern} say />
                <b style={{ fontFamily: FONT.serif }}>Your call sheet (only you see this)</b>
                <ol style={{ margin: "6px 0 0", paddingLeft: 20, fontSize: 14, lineHeight: 1.55 }}>{flow.callSheet.map((s, i) => (
                  <li key={i}>{s === moneyLine(card.answers) ? (
                    <details key={card.key}><summary style={{ cursor: "pointer" }}>Open this once you are not sharing your screen.</summary>{s}</details>
                  ) : s}</li>
                ))}</ol>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {flow && card ? (
        <div className="rc-flow">
          <header className="rc-cover">
            <div className="rc-cover-top">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={COACH_IMAGE} alt={COACH_NAME} />
              <div className="rc-who"><b>{COACH_NAME}</b><span>Thyroid Fat-Loss Coach</span></div>
              <div className="rc-stamp"><b>Private consultation</b>{new Date(card.callAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" })}</div>
            </div>
            <h1 className="rc-hero">{flow.name}, let&apos;s find what is <mark>really holding your weight</mark></h1>
            <p className="rc-sub">Your answers, the signs you live with and your blood report, put together step by step.</p>
            {flow.facts.length ? (
              <div className="rc-tell">{flow.facts.map((f) => <div key={f.label}><span>You told me · {f.label.toLowerCase()}</span><b>{f.value}</b></div>)}</div>
            ) : null}
          </header>

          {step(1, "The signs you live with every day",
            <>
              <div className="rc-chips">{flow.symptoms.map((s) => (
                <button key={s.label} type="button" className="rc-chip" aria-pressed={s.on} onClick={() => toggle(s.label)}><Tick on={s.on} />{s.label}</button>
              ))}</div>
              {signs ? <div className="rc-tally"><b>{signs}</b> of {flow.symptoms.length} signs. Your body has been telling you for a while.</div> : null}
            </>)}

          {step(2, "What your body and your report show",
            <div className="rc-report">
              <div className="rc-panel rc-map">
                <BodyMap zones={flow.zones} />
                <div className="rc-legend"><span><i style={{ background: RED }} />Holding your weight</span><span><i style={{ background: GREEN }} />In the healthy range</span><span><i style={{ background: "#B9ADA1" }} />Not checked yet</span></div>
              </div>
              <div className="rc-panel">
                {flow.report.state === "read" ? (
                  <>
                    <div className="rc-count"><div className="big">{flow.report.bad}<small> of {flow.report.total}</small></div><p>markers sit outside the healthy range printed on your own lab report.</p></div>
                    <div className="rc-groups">{flow.report.groups.map((g) => (
                      <div key={g.root} className="rc-grp">
                        <h5><i style={{ background: ROOTS[g.root].color }} />{ROOTS[g.root].name}</h5>
                        {g.rows.map((m) => (
                          <div key={m.name} className="rc-mrow">
                            <span>{m.name}</span>{mini(m)}
                            <span className="v" style={{ color: m.status === "ok" ? GREEN : RED }}>{m.value} {m.status === "ok" ? <Check /> : <Dir d={m.status} />}</span>
                          </div>
                        ))}
                      </div>
                    ))}</div>
                  </>
                ) : (
                  <>
                    <p className="rc-wait">{flow.report.state === "waiting"
                      ? "Your report has reached me. We will go through it together, line by line."
                      : "Your blood report fills in the rest of this map."}</p>
                    <p>Every marker is checked against the healthy range printed on your own lab report. The grey places light up red or green once it is read.</p>
                  </>
                )}
              </div>
            </div>)}

          {step(3, "Your root cause map",
            <>
              {flow.map.length ? (
                <div className={`rc-mapgrid${flow.felt.length ? "" : " solo"}`}>
                  {flow.felt.length ? (
                    <div className="rc-feel">
                      <h4>What you feel</h4>
                      <ul>{flow.felt.map((x) => (
                        <li key={x.label}><span>{x.label}</span><span>{x.nums.map((n) => <i key={n} className="rc-dot" style={dot(n)}>{n}</i>)}</span></li>
                      ))}</ul>
                    </div>
                  ) : null}
                  <div className={`rc-roots${flow.map.length === 1 ? " one" : ""}`}>
                    {flow.map.map((c) => (
                      <div key={c.id} className="rc-root" style={{ "--c": c.color } as React.CSSProperties}>
                        <h4><i className="rc-dot">{c.n}</i>{c.name}</h4>
                        <div className="rc-tags">{c.tags.map((t) => (
                          <span key={t.label} className={`rc-tag${t.dir ? "" : " told"}`}>{t.label}{t.dir ? <><Dir d={t.dir} /><small>{t.dir}</small></> : null}</span>
                        ))}</div>
                        <p>{c.why}</p>
                        {c.feels.length ? <div className="beh">This is behind your <b>{c.feels.map((f) => f.toLowerCase()).join(", ")}</b>.</div> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="rc-bar">
                <div className="q">Why is {flow.name}&apos;s weight stuck? Not willpower.</div>
                {flow.map.length ? (
                  <div className="rc-eq">
                    {flow.map.map((c, i) => (
                      <Fragment key={c.id}>
                        {i ? <span className="op" aria-hidden="true">+</span> : null}
                        <span className="p"><i className="rc-dot" style={{ "--c": c.color } as React.CSSProperties}>{c.n}</i>{c.name}</span>
                      </Fragment>
                    ))}
                    <span className="op" aria-hidden="true">=</span>
                    <span className="res">The handbrake on your metabolism</span>
                  </div>
                ) : <div className="solo">{flow.verdict.replace(/^Not willpower\. /, "")}</div>}
              </div>
            </>)}

          {step(4, "Why it has not worked so far",
            <div className="rc-panel rc-pairs">{flow.pairs.map(([l, r]) => (
              <div key={l} className="rc-pair"><div className="l">{l}</div><div className="ar"><svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><path d="M1 7h18M13 1l7 6-7 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></div><div className="r">{r}</div></div>
            ))}</div>)}

          {step(5, "The way out, in this order",
            <>
              <div className="rc-pillars">{flow.pillars.map((p, i) => (
                <div key={p.name} className="rc-pil" style={{ "--c": [RED, AMBER, GREEN][i], "--w": [WASH, "#FBEEDC", "#E7F2EB"][i], "--b": ["#E1A9B0", "#EBC795", "#A9D3BB"][i] } as React.CSSProperties}>
                  <div className="num">{i + 1}</div><b>{p.name}</b><p>{p.text}</p>
                </div>
              ))}</div>
              <div className="rc-close">When the root is fixed, the weight starts responding again.</div>
            </>)}

          <div className="rc-sign">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={COACH_IMAGE} alt="" />
            <div><b>{COACH_NAME}</b><span>Thyroid Fat-Loss Coach · 100+ thyroid women coached</span></div>
          </div>
          <div className="rc-foot">A coaching view of your answers and your report, not a medical diagnosis. Your doctor manages your medication.</div>
        </div>
      ) : null}

      {presenting ? (
        <div className="rc-ctrl no-print">
          <span className="pos">Step {shown} of {STEPS}</span>
          <button type="button" style={btn(false)} onClick={() => go(shown - 1)}>Back</button>
          <button type="button" style={btn(true)} onClick={() => go(shown + 1)}>{shown >= STEPS ? "Done" : "Next step"}</button>
          <button type="button" style={btn(false)} onClick={() => { setPresenting(false); setShown(STEPS); }}>Exit</button>
        </div>
      ) : null}
    </div>
  );
}

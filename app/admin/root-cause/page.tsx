"use client";

/**
 * /admin/root-cause — the Root Cause consultation for one booked woman: eight
 * steps (lib/root-cause) the owner reveals one at a time while sharing his
 * screen on the call, and saves as a PDF to send her afterwards.
 *
 * Built from her quiz answers (the newest full set on her rows). Until her
 * report has been read, step 3 says it is waiting and the chain comes from her
 * answers. The signs in step 2 are ticked live on the call; nothing is saved.
 *
 * The page lists the calls of the next 2 days; ?for=<card key> opens one.
 * "Start presenting" hides everything but step 1; → or Space shows the next
 * step, ← goes back, Esc stops. The call sheet and the buttons never print.
 *
 * Nothing is sent from here, and nothing is written.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClientCard } from "@/lib/next-action";
import { buildFlow, ROOTS, type ChainNode, type MarkerRow } from "@/lib/root-cause";
import { readAdminKey } from "../adminKey";
import { FONT } from "../tokens";

const RED = "#B01030";
const WINE = "#4A1426";
const CREAM = "#FBF6EE";
const SAND = "#F3EADB";
const INK = "#1E1A17";
const INK2 = "#5B524B";
const INK3 = "#8C8178";
const LINE = "#E4D8C6";
const GREEN = "#2E7D4F";
const STEPS = 8;

const firstName = (name: string) => {
  const f = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
};

const CSS = `
  .rc { font-family: ${FONT.sans}; color: ${INK}; }
  .rc h1, .rc .P { font-family: ${FONT.serif}; }
  .rc-flow { max-width: 980px; margin: 0 auto; padding: 28px 24px 140px; }
  .rc-brand { display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: space-between; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: ${INK3}; font-weight: 600; }
  .rc-brand b { color: ${RED}; }
  .rc-hero { font: 700 42px/1.08 ${FONT.serif}; margin: 14px 0 6px; letter-spacing: -.015em; }
  .rc-hero span { color: ${RED}; }
  .rc-sub { font-size: 17px; color: ${INK2}; margin: 0 0 26px; }
  .rc-step { position: relative; padding-left: 78px; margin-bottom: 26px; }
  .rc-step::before { content: ""; position: absolute; left: 27px; top: 58px; bottom: -30px; width: 3px; background: repeating-linear-gradient(${LINE} 0 8px, transparent 8px 14px); }
  .rc-step:last-of-type::before { display: none; }
  .rc-badge { position: absolute; left: 0; top: 0; width: 58px; height: 58px; border-radius: 50%; background: ${WINE}; color: #fff; font: 700 24px/58px ${FONT.serif}; text-align: center; box-shadow: 0 0 0 6px ${CREAM}; }
  .rc-kicker { font: 700 12px ${FONT.sans}; letter-spacing: .16em; text-transform: uppercase; color: ${RED}; padding-top: 4px; }
  .rc-title { font: 700 30px/1.15 ${FONT.serif}; margin: 4px 0 14px; }
  .rc-box { background: #fff; border: 1px solid ${LINE}; border-radius: 20px; padding: 18px 22px; font-size: 16px; line-height: 1.5; }
  .rc-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
  .rc-fact { background: #fff; border: 1px solid ${LINE}; border-radius: 16px; padding: 14px 16px; }
  .rc-fact small { display: block; font: 700 11px ${FONT.sans}; letter-spacing: .12em; text-transform: uppercase; color: ${INK3}; margin-bottom: 4px; }
  .rc-fact b { font: 600 18px/1.3 ${FONT.serif}; color: ${WINE}; }
  .rc-chips { display: flex; flex-wrap: wrap; gap: 10px; }
  .rc-chip { font: 500 17px ${FONT.serif}; border-radius: 999px; padding: 10px 18px; border: 2px dashed ${LINE}; color: ${INK3}; background: #fff; cursor: pointer; transition: all .25s; }
  .rc-chip[aria-pressed="true"] { border: 2px solid ${RED}; background: #FBE7EA; color: ${RED}; }
  .rc-chip[aria-pressed="true"]::before { content: "✓ "; }
  .rc-count { display: flex; align-items: baseline; gap: 14px; margin-bottom: 14px; }
  .rc-count .big { font: 700 64px/1 ${FONT.serif}; color: ${RED}; }
  .rc-count .big small { font-size: 26px; color: ${INK2}; }
  .rc-count p { margin: 0; font-size: 17px; color: ${INK2}; }
  .rc-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
  .rc-grp { background: #fff; border: 1px solid ${LINE}; border-radius: 16px; padding: 12px 16px; }
  .rc-grp h5 { font: 700 15px ${FONT.serif}; margin: 0 0 6px; }
  .rc-mrow { display: grid; grid-template-columns: 1fr 84px 86px; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px dashed ${LINE}; font-size: 15px; }
  .rc-mrow:last-child { border-bottom: 0; }
  .rc-mrow .v { font: 600 16px ${FONT.serif}; text-align: right; }
  .rc-mini { position: relative; height: 9px; border-radius: 99px; background: linear-gradient(90deg, #FBE7EA 0 22%, #E5F2EA 22% 78%, #FBE7EA 78% 100%); }
  .rc-mini.one { background: ${SAND}; }
  .rc-mini i { position: absolute; top: 50%; width: 13px; height: 13px; border-radius: 50%; transform: translate(-50%, -50%); border: 2px solid #fff; outline: 1px solid rgba(0,0,0,.15); }
  .rc-chain { display: flex; flex-direction: column; align-items: center; }
  .rc-lane { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; width: 100%; }
  .rc-node { background: #fff; border: 2px solid var(--c, ${LINE}); border-radius: 16px; padding: 12px 16px; text-align: center; min-width: 200px; max-width: 300px; flex: 1; }
  .rc-node .t { font: 700 17px/1.25 ${FONT.serif}; color: var(--c, ${INK}); }
  .rc-node .d { font-size: 14px; color: ${INK2}; margin-top: 4px; line-height: 1.4; }
  .rc-node .n { display: inline-block; margin-top: 6px; font: 600 13px ${FONT.sans}; background: #FBE7EA; color: ${RED}; border-radius: 999px; padding: 3px 10px; }
  .rc-node.tail { --c: ${WINE}; max-width: 540px; }
  .rc-node.end { background: ${WINE}; border-color: ${WINE}; max-width: 620px; }
  .rc-node.end .t { color: #fff; font-size: 20px; }
  .rc-node.end .d { color: rgba(255,255,255,.82); }
  .rc-arrow { font: 700 30px/1 ${FONT.serif}; color: ${INK3}; margin: 6px 0; }
  .rc-verdict { background: ${WINE}; color: #fff; border-radius: 22px; padding: 26px 28px; }
  .rc-verdict .q { font: 500 16px ${FONT.serif}; opacity: .78; }
  .rc-verdict .a { font: 700 29px/1.25 ${FONT.serif}; margin-top: 6px; }
  .rc-pairs { display: grid; gap: 10px; }
  .rc-pair { display: grid; grid-template-columns: 1fr 40px 1.3fr; align-items: center; gap: 8px; background: #fff; border: 1px solid ${LINE}; border-radius: 16px; padding: 14px 18px; }
  .rc-pair .l { font: 600 17px ${FONT.serif}; }
  .rc-pair .ar { font: 700 22px ${FONT.serif}; color: ${RED}; text-align: center; }
  .rc-pair .r { font-size: 16px; color: ${INK2}; line-height: 1.4; }
  .rc-years, .rc-pillars { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .rc-yr, .rc-pil { background: #fff; border: 1px solid ${LINE}; border-radius: 16px; padding: 14px 16px; }
  .rc-yr small, .rc-pil small { font: 700 12px ${FONT.sans}; letter-spacing: .12em; text-transform: uppercase; color: var(--c, ${RED}); }
  .rc-yr p, .rc-pil p { margin: 6px 0 0; font-size: 15.5px; line-height: 1.45; color: ${INK2}; }
  .rc-pil { border-top: 6px solid var(--c); }
  .rc-pil b { display: block; font: 700 22px ${FONT.serif}; margin-top: 4px; color: ${INK}; }
  .rc-close { margin-top: 14px; text-align: center; font: 600 19px ${FONT.serif}; color: ${WINE}; }
  .rc-foot { text-align: center; font-size: 12px; color: ${INK3}; margin-top: 30px; }
  .rc-ctrl { position: fixed; right: 22px; bottom: 22px; display: flex; gap: 8px; z-index: 10; }
  .rc-ctrl button { box-shadow: 0 4px 14px rgba(0,0,0,.15); }
  .rc-step.rc-in { animation: rcRise .55s cubic-bezier(.2,.8,.2,1); }
  @keyframes rcRise { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .rc-step.rc-in { animation: none; } }
  @media (max-width: 700px) { .rc-years, .rc-pillars { grid-template-columns: 1fr; } .rc-pair { grid-template-columns: 1fr; } .rc-pair .ar { display: none; } .rc-hero { font-size: 32px; } }
  @page { size: A4; margin: 12mm; }
  @media print {
    .no-print { display: none !important; }
    html, body { background: #fff !important; }
    .rc-flow { padding: 0; max-width: none; }
    .rc-step { display: block !important; break-inside: avoid; margin-bottom: 16px; animation: none !important; }
    .rc-hero { font-size: 32px; } .rc-title { font-size: 22px; } .rc-count .big { font-size: 48px; } .rc-verdict .a { font-size: 23px; }
    .rc-chip:not([aria-pressed="true"]) { display: none; }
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

  const flow = useMemo(() => card
    ? buildFlow({ name: firstName(card.name), answers: card.answers, reportState: card.report || card.reportPending ? "waiting" : "none", feels })
    : null, [card, feels]);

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

  const mini = (m: MarkerRow) => {
    if (m.low === null || m.high === null || m.high <= m.low) return <div className="rc-mini one" />;
    const x = Math.max(4, Math.min(96, 22 + ((m.value - m.low) / (m.high - m.low)) * 56));
    return <div className="rc-mini"><i style={{ left: `${x}%`, background: m.status === "ok" ? GREEN : RED }} /></div>;
  };
  const node = (n: ChainNode, cls: string, i: number) => (
    <div key={i} className={`rc-node ${cls}`} style={n.root ? ({ "--c": ROOTS[n.root].color } as React.CSSProperties) : undefined}>
      <div className="t">{n.title}</div>
      <div className="d">{n.text}</div>
      {n.tags.length ? <div className="n">{n.tags.join(" · ")}</div> : null}
    </div>
  );
  const step = (n: number, kicker: string, title: string, body: React.ReactNode) =>
    visible(n) ? (
      <section key={n} data-step={n} className={`rc-step${presenting && n === shown ? " rc-in" : ""}`}>
        <div className="rc-badge">{n}</div>
        <div className="rc-kicker">{kicker}</div>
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
                <b style={{ fontFamily: FONT.serif }}>Your call sheet (only you see this)</b>
                <ol style={{ margin: "6px 0 0", paddingLeft: 20, fontSize: 14, lineHeight: 1.55 }}>{flow.callSheet.map((s, i) => <li key={i}>{s}</li>)}</ol>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {flow ? (
        <div className="rc-flow">
          <div className="rc-brand"><span><b>Swapnil Umbarkar</b> · Thyroid Fat-Loss Coach</span><span>Private consultation</span></div>
          <div className="rc-hero">{flow.name}, let&apos;s find <span>what is really holding your weight</span></div>
          <p className="rc-sub">Your answers, your signs and your blood report, put together step by step.</p>

          {step(1, "Where you are today", "Your starting point",
            <div className="rc-facts">{flow.facts.map((f) => <div key={f.label} className="rc-fact"><small>{f.label}</small><b>{f.value}</b></div>)}</div>)}

          {step(2, "What your body is telling you", "The signs you live with every day",
            <div className="rc-chips">{flow.symptoms.map((s) => (
              <button key={s.label} type="button" className="rc-chip" aria-pressed={s.on} onClick={() => toggle(s.label)}>{s.label}</button>
            ))}</div>)}

          {step(3, "What your report shows", "Your blood report, read line by line",
            flow.report.state === "read" ? (
              <>
                <div className="rc-count"><div className="big">{flow.report.bad}<small> of {flow.report.total}</small></div><p>markers are outside the healthy range printed on your own lab report.</p></div>
                <div className="rc-groups">{flow.report.groups.map((g) => (
                  <div key={g.root} className="rc-grp" style={{ borderTop: `5px solid ${ROOTS[g.root].color}` }}>
                    <h5>{ROOTS[g.root].name}</h5>
                    {g.rows.map((m) => (
                      <div key={m.name} className="rc-mrow">
                        <span>{m.name}</span>{mini(m)}
                        <span className="v" style={{ color: m.status === "ok" ? GREEN : RED }}>{m.value}{m.status === "ok" ? " ✓" : m.status === "low" ? " ↓" : " ↑"}</span>
                      </div>
                    ))}
                  </div>
                ))}</div>
              </>
            ) : (
              <div className="rc-box">{flow.report.state === "waiting"
                ? "Your report has reached me. We will go through it together, line by line."
                : "Once you send your thyroid report, every marker goes on this page, checked against your lab's own range."}</div>
            ))}

          {step(4, "Connecting the dots", "How it all links together",
            <div className="rc-chain">
              {flow.chain.map((lane, i) => (
                <div key={i} style={{ display: "contents" }}>
                  {i ? <div className="rc-arrow">↓</div> : null}
                  <div className="rc-lane">{lane.map((n, j) => node(n, "", j))}</div>
                </div>
              ))}
              {flow.tail.map((n, i) => (
                <div key={`t${i}`} style={{ display: "contents" }}>
                  {flow.chain.length || i ? <div className="rc-arrow">↓</div> : null}
                  {node(n, i === flow.tail.length - 1 ? "tail end" : "tail", i)}
                </div>
              ))}
            </div>)}

          {step(5, "Your root cause", "In one line",
            <div className="rc-verdict"><div className="q">Why is {flow.name}&apos;s weight stuck?</div><div className="a">{flow.verdict}</div></div>)}

          {step(6, "Why it has not worked so far", "It was never your fault",
            <div className="rc-pairs">{flow.pairs.map(([l, r]) => <div key={l} className="rc-pair"><div className="l">{l}</div><div className="ar">→</div><div className="r">{r}</div></div>)}</div>)}

          {step(7, "If nothing changes", "Where this road goes",
            <div className="rc-years">{flow.future.map(([w, t]) => <div key={w} className="rc-yr"><small>{w}</small><p>{t}</p></div>)}</div>)}

          {step(8, "The way out", "Three pillars, in this order",
            <>
              <div className="rc-pillars">{flow.pillars.map((p, i) => (
                <div key={p.name} className="rc-pil" style={{ "--c": [RED, "#C46A12", GREEN][i] } as React.CSSProperties}>
                  <small>Pillar {i + 1}</small><b>{p.name}</b><p>{p.text}</p>
                </div>
              ))}</div>
              <div className="rc-close">When the root is fixed, the weight starts responding again.</div>
            </>)}

          <div className="rc-foot">A coaching view of your answers and your report, not a medical diagnosis. Your doctor manages your medication.</div>
        </div>
      ) : null}

      {presenting ? (
        <div className="rc-ctrl no-print">
          <button type="button" style={btn(false)} onClick={() => go(shown - 1)}>← Back</button>
          <button type="button" style={btn(true)} onClick={() => go(shown + 1)}>{shown >= STEPS ? "Done" : "Next step →"}</button>
          <button type="button" style={btn(false)} onClick={() => { setPresenting(false); setShown(STEPS); }}>Exit</button>
        </div>
      ) : null}
    </div>
  );
}

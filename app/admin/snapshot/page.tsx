"use client";

/**
 * /admin/snapshot — "Before our call": a three-page PDF for one booked woman,
 * made from her quiz answers only (lib/call-snapshot), with her call's date,
 * time and Google Meet link. The owner opens it, checks it, and presses
 * "Save as PDF" (the browser's print), then sends the file to her himself.
 *
 * The page lists the calls of the next 2 days; ?for=<card key> opens one. Her
 * Meet link comes from her own Cal.com booking (/api/admin/booking-link), and
 * is printed only when that booking's phone and first name match hers; the
 * check is shown above the pages and is not printed. Her money answer is shown
 * there too, for the owner only.
 *
 * Nothing is sent from here, and nothing is written. Owner key only: the
 * booking lookup refuses the Duet key.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClientCard } from "@/lib/next-action";
import { CALL_CHECKLIST, callWhen, questionsFor, sharesDecision, signsOf, startWith, storyNameFor, toldOf } from "@/lib/call-snapshot";
import { moneyLine } from "@/lib/root-cause";
import { WALL } from "@/app/components/TransformationWall";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { COACHING_LINE } from "@/app/decode/ScoreReport";
import { readAdminKey } from "../adminKey";
import { StartWithQuestion } from "../StartWithQuestion";
import { FONT } from "../tokens";

const RED = "#B01030";
const WASH = "#F5E6E2";
const CREAM = "#FBF7F0";
const INK = "#22090F";
const INK2 = "#5B4E48";
const LINE = "#E8DDD3";
const GREEN = "#1B7F52";
const MARK = "#FFD75E";

type Link = { state: "idle" | "loading" } | { state: "ok"; meetUrl: string; startMs: number } | { state: "no"; reason: string };

const first = (name: string) => {
  const f = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
};

export default function SnapshotPage() {
  const [key, setKey] = useState("");
  const [cards, setCards] = useState<ClientCard[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState("");
  const [link, setLink] = useState<Link>({ state: "idle" });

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

  const loadLink = useCallback(async (c: ClientCard) => {
    setLink({ state: "loading" });
    const q = new URLSearchParams({ uid: c.bookingUid, phone: c.phone, name: c.name });
    try {
      const r = await fetch(`/api/admin/booking-link?${q}`, { headers: { "x-admin-key": key } });
      const j = (await r.json()) as { ok?: boolean; meetUrl?: string; startMs?: number; reason?: string };
      if (r.ok && j.ok && j.meetUrl) setLink({ state: "ok", meetUrl: j.meetUrl, startMs: Number(j.startMs) });
      else setLink({ state: "no", reason: j.reason || `HTTP ${r.status}` });
    } catch {
      setLink({ state: "no", reason: "Cal.com could not be reached." });
    }
  }, [key]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (card) void loadLink(card);
  }, [card, loadLink]);

  const open = (k: string) => {
    setPick(k);
    window.history.replaceState(null, "", k ? `?for=${encodeURIComponent(k)}` : window.location.pathname);
  };

  const bar: React.CSSProperties = { maxWidth: 820, margin: "0 auto", padding: "24px 20px", fontFamily: FONT.sans, color: INK };
  const btn = (primary: boolean): React.CSSProperties => ({ minHeight: 44, padding: "0 18px", borderRadius: 999, border: primary ? 0 : `1px solid ${LINE}`, background: primary ? RED : "#fff", color: primary ? "#fff" : INK, fontWeight: 600, fontSize: 15, cursor: "pointer" });

  return (
    <div style={{ background: "#EFE8DE", minHeight: "100vh" }}>
      <style>{`
        @page { size: A4; margin: 0; }
        @media print {
          .no-print { display: none !important; }
          body, html { background: #fff !important; }
          .sheet { margin: 0 !important; box-shadow: none !important; break-after: page; }
          .sheet:last-child { break-after: auto; }
        }
        .sheet { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      `}</style>

      <div className="no-print" style={bar}>
        <h1 style={{ fontFamily: FONT.serif, fontSize: 26, margin: "0 0 6px" }}>Before our call: snapshot PDF</h1>
        <p style={{ margin: "0 0 16px", color: INK2 }}>Pick a call, check the three pages, then press Save as PDF and send the file to her.</p>
        {err ? <p role="alert" style={{ color: RED }}>{err}</p> : null}
        {cards === null && !err ? <p>Loading the calls…</p> : null}
        {cards !== null && calls.length === 0 ? <p>No calls in the next 2 days.</p> : null}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {calls.map((c) => {
            const w = callWhen(Date.parse(c.callAt));
            return (
              <button key={c.key} type="button" onClick={() => open(c.key)} style={{ ...btn(false), borderColor: c.key === pick ? RED : LINE, borderWidth: c.key === pick ? 2 : 1 }}>
                {c.name || "(no name)"} · {w.day.split(",")[0]} {w.time}
              </button>
            );
          })}
        </div>
        {card ? (
          <div style={{ marginTop: 16, padding: 14, borderRadius: 12, background: "#fff", border: `1px solid ${LINE}` }}>
            <StartWithQuestion stored={card.answers?.pattern} say />
            {link.state === "loading" ? <p style={{ margin: 0 }}>Checking her booking on Cal.com…</p> : null}
            {link.state === "ok" ? (
              <p style={{ margin: 0, color: GREEN, fontWeight: 600 }}>
                ✓ Checked: this Meet link is from {first(card.name)}&apos;s own booking (her phone and first name match). {link.meetUrl}
              </p>
            ) : null}
            {link.state === "no" ? (
              <p style={{ margin: 0, color: RED, fontWeight: 600 }}>
                ✕ No Meet link on the PDF: {link.reason} The PDF says the link will come on WhatsApp.
              </p>
            ) : null}
            {link.state === "ok" && Number.isFinite(link.startMs) && Math.abs(link.startMs - Date.parse(card.callAt)) > 60_000 ? (
              <p style={{ margin: "8px 0 0", color: RED, fontWeight: 600 }}>
                ⚠ Her booking on Cal.com is at {callWhen(link.startMs).day}, {callWhen(link.startMs).time}, but the desk shows {callWhen(Date.parse(card.callAt)).day}, {callWhen(Date.parse(card.callAt)).time}. The PDF uses her booking&apos;s time.
              </p>
            ) : null}
            {!card.answers ? <p style={{ margin: "8px 0 0", color: RED }}>Her quiz answers are not on file, so pages 1 and 2 stay general.</p> : null}
            {moneyLine(card.answers) ? <p style={{ margin: "8px 0 0" }}>{moneyLine(card.answers)} (only you see this, it is not in the PDF)</p> : null}
            <button type="button" style={{ ...btn(true), marginTop: 12 }} disabled={link.state === "loading"} onClick={() => window.print()}>
              Save as PDF
            </button>
          </div>
        ) : null}
      </div>

      {card ? <Snapshot card={card} link={link} /> : null}
    </div>
  );
}

function Snapshot({ card, link }: { card: ClientCard; link: Link }) {
  const a = card.answers ?? null;
  const name = first(card.name) || "there";
  const startMs = link.state === "ok" && Number.isFinite(link.startMs) ? link.startMs : Date.parse(card.callAt);
  const when = callWhen(startMs);
  const meet = link.state === "ok" ? link.meetUrl : "";
  const asked = startWith(a?.pattern);
  const told = toldOf(a);
  const signs = signsOf(a, 4);
  const story = WALL.find((w) => w.name === storyNameFor(a)) ?? WALL[0];
  const qs = questionsFor(a);

  const sheet: React.CSSProperties = {
    width: "210mm", height: "297mm", margin: "0 auto 24px", background: CREAM, boxShadow: "0 8px 30px rgba(34,9,15,.12)",
    padding: "16mm 16mm 14mm", boxSizing: "border-box", display: "flex", flexDirection: "column", fontFamily: FONT.sans, color: INK, overflow: "hidden",
  };
  const h = (size: number): React.CSSProperties => ({ fontFamily: FONT.serif, fontWeight: 700, fontSize: size, lineHeight: 1.15, margin: 0, letterSpacing: "-0.01em" });
  const eyebrow: React.CSSProperties = { fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase", color: RED, fontWeight: 700, margin: 0 };

  const brand = (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10mm" }}>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 9, height: 9, borderRadius: 9, background: RED, display: "inline-block" }} /> Heal Thyroid with Swapnil
      </p>
      <p style={{ margin: 0, fontSize: 11, color: INK2 }}>Prepared for {name}</p>
    </div>
  );
  const foot = (n: number) => (
    <div style={{ marginTop: "auto", paddingTop: "6mm", borderTop: `1px solid ${LINE}`, display: "flex", justifyContent: "space-between", fontSize: 10, color: INK2 }}>
      <span>{COACHING_LINE}</span>
      <span>{n} / 3</span>
    </div>
  );
  const join = (big: boolean) =>
    meet ? (
      <a href={meet} style={{ display: "inline-block", background: RED, color: "#fff", textDecoration: "none", fontWeight: 700, fontSize: big ? 17 : 14, padding: big ? "13px 26px" : "10px 20px", borderRadius: 999 }}>
        Join here on Google Meet →
      </a>
    ) : (
      <p style={{ margin: 0, fontWeight: 600 }}>Your Google Meet link will come on WhatsApp before the call.</p>
    );

  return (
    <div>
      {/* 1 — her call, and what she told me */}
      <section className="sheet" style={sheet}>
        {brand}
        <p style={eyebrow}>Before our call</p>
        <h1 style={{ ...h(38), margin: "4mm 0 8mm" }}>
          {name}, I have read <span style={{ background: `linear-gradient(transparent 62%, ${MARK} 62%)` }}>your answers.</span>
        </h1>

        {asked ? (
          <div data-clarity-mask="true" style={{ background: WASH, borderRadius: 14, padding: "4mm 6mm", marginBottom: "6mm" }}>
            <p style={{ margin: 0, fontSize: 12, color: INK2 }}>We start with your question:</p>
            <p style={{ ...h(20), margin: "1mm 0" }}>{asked.ask}</p>
            <p style={{ margin: 0, fontSize: 13, color: INK2 }}>{asked.say}</p>
          </div>
        ) : null}

        <div style={{ background: "#fff", borderRadius: 18, padding: "8mm", boxShadow: "0 10px 30px -18px rgba(34,9,15,.35)", borderTop: `5px solid ${RED}` }}>
          <p style={{ ...eyebrow, color: INK2 }}>Your 1-to-1 call with me</p>
          <p style={{ ...h(26), margin: "3mm 0 1mm" }}>{when.day || "Your booked day"}</p>
          <p style={{ fontSize: 20, fontWeight: 600, margin: "0 0 6mm", color: RED }}>{when.time ? `${when.time} · 60 minutes` : "60 minutes"}</p>
          {join(true)}
          {meet ? <p style={{ margin: "3mm 0 0", fontSize: 11, color: INK2, wordBreak: "break-all" }}>{meet}</p> : null}
        </div>

        {told.length ? (
          <div style={{ marginTop: "10mm" }}>
            <p style={{ ...eyebrow, marginBottom: "4mm" }}>What you told me</p>
            {told.map((t) => (
              <div key={t.label} style={{ display: "flex", gap: 16, padding: "3.2mm 0", borderBottom: `1px solid ${LINE}` }}>
                <span style={{ width: "42mm", flexShrink: 0, color: INK2, fontSize: 13 }}>{t.label}</span>
                <span style={{ fontWeight: 600, fontSize: 15 }}>{t.value}</span>
              </div>
            ))}
          </div>
        ) : null}

        <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: "10mm" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={COACH_IMAGE} alt={COACH_NAME} style={{ width: 54, height: 54, borderRadius: 54, objectFit: "cover", border: `2px solid ${RED}` }} />
          <div>
            <p style={{ margin: 0, fontWeight: 700 }}>{COACH_NAME}</p>
            <p style={{ margin: 0, fontSize: 12, color: INK2 }}>Thyroid fat-loss coach · 100+ thyroid women coached · I work alongside your doctor</p>
          </div>
        </div>
        {foot(1)}
      </section>

      {/* 2 — the signs, and a woman like her */}
      <section className="sheet" style={sheet}>
        {brand}
        <p style={eyebrow}>What I noticed</p>
        <h2 style={{ ...h(30), margin: "3mm 0 7mm" }}>
          {signs.length ? `${signs.length === 1 ? "One sign" : `${["", "", "Two", "Three", "Four"][signs.length]} signs`} in your answers` : "What I will look at with you"}
        </h2>
        {signs.map((s, i) => (
          <div key={s.label} style={{ display: "flex", gap: 14, alignItems: "flex-start", marginBottom: "5mm" }}>
            <span style={{ flexShrink: 0, width: 30, height: 30, borderRadius: 30, background: WASH, color: RED, fontWeight: 700, display: "grid", placeItems: "center", fontSize: 14 }}>{i + 1}</span>
            <div>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 16 }}>{s.label}</p>
              <p style={{ margin: "1mm 0 0", color: INK2, fontSize: 13 }}>{s.why}</p>
            </div>
          </div>
        ))}
        <div style={{ background: INK, color: CREAM, borderRadius: 16, padding: "6mm 7mm", margin: "2mm 0 9mm" }}>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.45 }}>
            What is <strong style={{ color: MARK }}>behind</strong> these, and <strong style={{ color: MARK }}>what to change first</strong>, is what I will show you on our call.
          </p>
        </div>

        <p style={{ ...eyebrow, marginBottom: "4mm" }}>A woman like you</p>
        <div style={{ display: "flex", gap: "6mm", background: "#fff", borderRadius: 18, padding: "5mm", boxShadow: "0 10px 30px -18px rgba(34,9,15,.35)" }}>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            {[["Before", story.before], ["After", story.after]].map(([label, src]) => (
              <figure key={label} style={{ margin: 0, position: "relative" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={`${story.name}, ${label.toLowerCase()}`} style={{ width: "33mm", height: "52mm", objectFit: "cover", borderRadius: 10, display: "block" }} />
                <figcaption style={{ position: "absolute", left: 6, bottom: 6, background: label === "After" ? GREEN : INK, color: "#fff", fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 999 }}>{label}</figcaption>
              </figure>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{story.name}, {story.age}</p>
            <p style={{ margin: "0 0 3mm", color: INK2, fontSize: 13 }}>{story.occupation} · {story.condition}</p>
            <p style={{ ...h(28), color: GREEN, margin: 0 }}>{story.from} → {story.to}</p>
            <p style={{ margin: "1mm 0 3mm", fontSize: 13, color: INK2 }}>{story.kg} in 90 days</p>
            <p style={{ margin: 0, fontSize: 14, fontStyle: "italic" }}>{story.story}</p>
          </div>
        </div>
        {foot(2)}
      </section>

      {/* 3 — how the call goes, what to have ready */}
      <section className="sheet" style={sheet}>
        {brand}
        <p style={eyebrow}>Our 60 minutes</p>
        <h2 style={{ ...h(30), margin: "3mm 0 7mm" }}>How our call will go</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4mm", marginBottom: "9mm" }}>
          {[
            ["Your story", "What you have tried, and what it has cost you."],
            ["Your blocker", "What is really keeping your weight stuck."],
            ["Your plan", "What to change first, in plain words."],
            ["Your next step", "How I can help, if it makes sense to you."],
          ].map(([t, d], i) => (
            <div key={t} style={{ background: "#fff", borderRadius: 14, padding: "5mm" }}>
              <p style={{ margin: 0, color: RED, fontWeight: 700, fontSize: 12 }}>{i + 1}</p>
              <p style={{ margin: "1mm 0", fontWeight: 700, fontSize: 15 }}>{t}</p>
              <p style={{ margin: 0, color: INK2, fontSize: 12.5 }}>{d}</p>
            </div>
          ))}
        </div>

        <p style={{ ...eyebrow, marginBottom: "4mm" }}>Please have ready</p>
        {CALL_CHECKLIST.map((x) => (
          <p key={x} style={{ margin: "0 0 3mm", fontSize: 15, display: "flex", gap: 10 }}>
            <span style={{ color: GREEN, fontWeight: 700 }}>✓</span> {x}
          </p>
        ))}
        {sharesDecision(a) ? (
          <p style={{ margin: "1mm 0 0", fontSize: 15, display: "flex", gap: 10 }}>
            <span style={{ color: GREEN, fontWeight: 700 }}>✓</span> If someone decides with you, ask them to join for the last 10 minutes
          </p>
        ) : null}

        <p style={{ ...eyebrow, margin: "9mm 0 4mm" }}>Think about these before we talk</p>
        {qs.map((q, i) => (
          <p key={q} style={{ margin: "0 0 3mm", fontSize: 15, fontWeight: 600 }}>{i + 1}. {q}</p>
        ))}

        <div style={{ marginTop: "8mm", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, background: WASH, borderRadius: 16, padding: "6mm 7mm" }}>
          <div>
            <p style={{ margin: 0, fontSize: 16 }}>See you {when.day ? `on ${when.day}` : "soon"}{when.time ? ` at ${when.time}` : ""}.</p>
            <p style={{ margin: "1mm 0 0", fontFamily: FONT.serif, fontWeight: 700, fontSize: 20 }}>Swapnil</p>
          </div>
          {join(false)}
        </div>
        {foot(3)}
      </section>
    </div>
  );
}

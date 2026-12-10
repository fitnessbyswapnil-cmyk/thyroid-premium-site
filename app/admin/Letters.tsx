"use client";

/**
 * Letters — a new client's onboarding letter, start to finish.
 *
 *   1. Load her by phone: her quiz answers and every payment reference stored
 *      against her come in, each reference checked with Cashfree.
 *   2. He edits anything: details, programme, payments, balance, dates, note.
 *   3. Make PDF: the letter is printed and saved in her Drive folder.
 *   4. Send from Gmail: the PDF goes to her email from his own Gmail, after he
 *      confirms the address.
 *
 * The preview on the right is the letter itself (lib/onboarding-letter-html),
 * the same HTML the PDF renderer prints, so what he sees is what she gets.
 *
 * The draft is kept in this browser only, one per client phone. A PDF made
 * from an earlier draft cannot be sent: any edit after Make PDF asks for a new
 * PDF first, so the email never carries a letter that disagrees with the form.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./ui/Button";
import { DARK, FONT, FS, LIGHT, RADIUS, type Tokens } from "./tokens";
import {
  PROGRAMME_PRESETS,
  autoTimeline,
  buildLetter,
  emptyLetterInput,
  letterEmail,
  letterFileName,
  letterId,
  rupees,
  type LetterInput,
  type LetterPayment,
} from "@/lib/onboarding-letter";
import { onboardingLetterHtml } from "@/lib/onboarding-letter-html";

const DRAFT_PREFIX = "letter_draft_";
const SENDER_NAME = "Swapnil Umbarkar";
const A4_PX = 794; // 210 mm at 96 dpi
const A4_H_PX = 1123; // 297 mm at 96 dpi
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Today's calendar date in India, YYYY-MM-DD. */
function istToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

const digits10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);

type Made = { pdfUrl: string; fileId: string; fileName: string; letterId: string; stamp: string };
type Sent = { at: number; from: string };
type Msg = { tone: "ok" | "warn" | "bad"; text: string } | null;

export default function Letters({ adminKey, dark }: { adminKey: string; dark: boolean }) {
  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;
  const [input, setInput] = useState<LetterInput>(() => emptyLetterInput(istToday()));
  const [lookupPhone, setLookupPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadMsg, setLoadMsg] = useState<Msg>(null);
  const [refEntry, setRefEntry] = useState("");
  const [refBusy, setRefBusy] = useState(false);
  const [refMsg, setRefMsg] = useState<Msg>(null);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [makeMsg, setMakeMsg] = useState<Msg>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [sendMsg, setSendMsg] = useState<Msg>(null);
  const sendingRef = useRef(false);

  const api = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(path, { ...init, headers: { "content-type": "application/json", "x-admin-key": adminKey, ...(init?.headers ?? {}) } });
      const body = await res.json().catch(() => ({}));
      return { status: res.status, body: body as Record<string, unknown> };
    },
    [adminKey],
  );

  const { model, errors, warnings } = useMemo(() => buildLetter(input), [input]);
  const html = useMemo(() => onboardingLetterHtml(model), [model]);
  const stamp = useMemo(() => JSON.stringify(input), [input]);
  const phone10 = digits10(input.client.phone);
  const id = phone10.length === 10 && input.programme.startDate ? letterId(phone10, input.programme.startDate) : "";
  const pdfIsCurrent = !!made && made.stamp === stamp;
  const auto = useMemo(() => (input.programme.startDate ? autoTimeline(input.programme.startDate, input.checkInWeekday) : null), [input.programme.startDate, input.checkInWeekday]);

  // The draft follows her phone number: saved on every edit, restored on load.
  useEffect(() => {
    if (phone10.length !== 10) return;
    try {
      localStorage.setItem(DRAFT_PREFIX + phone10, stamp);
    } catch {}
  }, [phone10, stamp]);

  // Whether this letter already went out, so a second send is a decision.
  useEffect(() => {
    if (!id) return;
    let live = true;
    api(`/api/admin/onboarding/send?ids=${encodeURIComponent(id)}`).then(({ status, body }) => {
      if (!live || status !== 200) return;
      const s = (body.status as Record<string, { sentAt?: number | null }> | undefined)?.[id];
      setSent(s?.sentAt ? { at: Number(s.sentAt), from: "" } : null);
    });
    return () => {
      live = false;
    };
  }, [id, api]);

  const set = (fn: (d: LetterInput) => LetterInput) => {
    setInput((d) => fn(structuredClone(d)));
    setConfirming(false);
  };

  async function load() {
    const p = digits10(lookupPhone);
    if (p.length !== 10) {
      setLoadMsg({ tone: "bad", text: "Type her 10-digit mobile number." });
      return;
    }
    setLoading(true);
    setLoadMsg(null);
    setMade(null);
    setSent(null);
    try {
      let base = emptyLetterInput(istToday());
      try {
        const saved = localStorage.getItem(DRAFT_PREFIX + p);
        if (saved) base = { ...base, ...(JSON.parse(saved) as LetterInput) };
      } catch {}
      const { status, body } = await api(`/api/admin/onboarding/prefill?phone=${p}`);
      if (status !== 200) {
        setInput({ ...base, client: { ...base.client, phone: p } });
        setLoadMsg({ tone: "bad", text: status === 401 ? "Your admin key was refused. Log out and sign in again." : "Could not read the Leads sheet. Fill the letter in by hand, or try again." });
        return;
      }
      const client = body.client as LetterInput["client"];
      const fromSite = (body.payments as LetterPayment[]) ?? [];
      const checks = (body.checks as Record<string, string>) ?? {};
      const feeHint = Number(body.feeHint) || 0;
      const known = new Set(base.payments.map((x) => x.ref));
      const next: LetterInput = {
        ...base,
        client: {
          name: base.client.name || client.name,
          phone: client.phone || p,
          email: base.client.email || client.email,
          location: base.client.location || client.location,
        },
        programme: { ...base.programme, fee: base.programme.fee || feeHint },
        payments: [...base.payments, ...fromSite.filter((x) => !known.has(x.ref))],
        startingPoint: base.startingPoint.goal || base.startingPoint.stuck || base.startingPoint.tried || base.startingPoint.pattern ? base.startingPoint : (body.startingPoint as LetterInput["startingPoint"]),
      };
      setInput(next);
      const okCount = Object.values(checks).filter((c) => c === "ok").length;
      const refCount = Object.keys(checks).length;
      const parts = [
        body.found ? "Found her quiz." : "No quiz row for this number: fill her details in by hand.",
        refCount ? `${okCount} of ${refCount} payment${refCount === 1 ? "" : "s"} confirmed with Cashfree.` : "No payment stored against her yet: add the Cashfree reference below.",
      ];
      setLoadMsg({ tone: body.found && okCount === refCount ? "ok" : "warn", text: parts.join(" ") });
    } finally {
      setLoading(false);
    }
  }

  async function addRef() {
    const ref = refEntry.trim();
    if (!ref) return;
    if (input.payments.some((x) => x.ref === ref)) {
      setRefMsg({ tone: "warn", text: "That reference is already in the list." });
      return;
    }
    setRefBusy(true);
    setRefMsg(null);
    try {
      const { status, body } = await api(`/api/admin/onboarding/cashfree?ref=${encodeURIComponent(ref)}`);
      if (status === 503) return setRefMsg({ tone: "bad", text: String(body.hint ?? "Cashfree keys are not set on the worker.") });
      if (status === 400) return setRefMsg({ tone: "bad", text: "That does not look like a Cashfree reference." });
      if (status !== 200) return setRefMsg({ tone: "bad", text: "Cashfree did not answer. Try again in a minute." });
      if (body.ok !== true) {
        const code = String(body.code ?? "");
        return setRefMsg({ tone: "bad", text: code === "not_found" ? "Cashfree has no payment with that reference." : code === "not_paid" ? "Cashfree says that payment is not paid." : "Cashfree could not confirm it." });
      }
      const f = body.found as { ref: string; amount: number; date: string; email: string };
      set((d) => {
        d.payments.push({ ref: f.ref, date: f.date, amount: Math.round(f.amount), source: "cashfree", checked: true });
        if (!d.client.email && f.email) d.client.email = f.email;
        return d;
      });
      setRefEntry("");
      setRefMsg({ tone: "ok", text: `Added ${rupees(Math.round(f.amount))}, confirmed with Cashfree.` });
    } finally {
      setRefBusy(false);
    }
  }

  async function makePdf() {
    if (errors.length) return;
    setMaking(true);
    setMakeMsg(null);
    try {
      const { status, body } = await api("/api/admin/onboarding/pdf", { method: "POST", body: JSON.stringify({ input }) });
      if (status !== 200) {
        const list = Array.isArray(body.errors) ? ` ${(body.errors as string[]).join(" ")}` : "";
        setMakeMsg({ tone: "bad", text: `${String(body.hint ?? "The PDF could not be made.")}${list}` });
        return;
      }
      setMade({ pdfUrl: String(body.pdfUrl), fileId: String(body.fileId), fileName: String(body.fileName ?? letterFileName(model)), letterId: String(body.letterId ?? id), stamp });
      setMakeMsg({ tone: "ok", text: "PDF saved in her Drive folder." });
    } finally {
      setMaking(false);
    }
  }

  async function send() {
    if (!made || !pdfIsCurrent || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setSendMsg(null);
    try {
      const mail = letterEmail(model);
      const { status, body } = await api("/api/admin/onboarding/send", {
        method: "POST",
        body: JSON.stringify({
          letterId: made.letterId,
          phone: phone10,
          fileId: made.fileId,
          to: input.client.email.trim(),
          subject: mail.subject,
          textBody: mail.text,
          htmlBody: mail.html,
          name: SENDER_NAME,
          resend: !!sent,
        }),
      });
      if (status === 200) {
        setSent({ at: Number(body.sentAt) || Date.now(), from: String(body.from ?? "") });
        setConfirming(false);
        setSendMsg({ tone: "ok", text: `Sent to ${input.client.email.trim()}${body.from ? ` from ${String(body.from)}` : ""}.` });
        return;
      }
      if (status === 409 && body.error === "already_sent") {
        setSent({ at: Number(body.sentAt) || Date.now(), from: "" });
        setSendMsg({ tone: "warn", text: "This letter was already sent. Press Send again if you mean to." });
        return;
      }
      if (status === 409) {
        setSendMsg({ tone: "warn", text: "A send is already in progress. Wait a minute, then check your Gmail Sent folder." });
        return;
      }
      setSendMsg({ tone: "bad", text: String(body.hint ?? "Gmail did not send it. Nothing went out; try again.") });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const received = input.payments.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const balance = Math.max(0, (Number(input.programme.fee) || 0) - received);

  // ── Layout ───────────────────────────────────────────────────────────────
  const card: React.CSSProperties = { background: t.card, borderRadius: RADIUS.card, border: `1px solid ${t.hairline}`, padding: "22px 22px 24px", boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -20px ${t.shadow}` };
  const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", padding: "11px 14px", borderRadius: RADIUS.cell, border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1, fontSize: FS.md, fontFamily: FONT.sans };
  const label: React.CSSProperties = { display: "grid", gap: 6, fontSize: FS.sm, fontWeight: 600, color: t.ink2, fontFamily: FONT.sans };
  const h2: React.CSSProperties = { margin: "0 0 16px", fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.lg, color: t.ink1, letterSpacing: "-0.01em", display: "flex", alignItems: "baseline", gap: 10 };
  const num: React.CSSProperties = { fontFamily: FONT.mono, fontSize: FS.sm, color: t.ink3, fontWeight: 600 };
  const grid2: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 };
  const note = (m: Msg) =>
    m ? (
      <p role="status" style={{ margin: "12px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: m.tone === "ok" ? t.won : m.tone === "warn" ? t.amber : t.clay, fontFamily: FONT.sans }}>
        {m.text}
      </p>
    ) : null;

  return (
    <div className="desk-rise" style={{ display: "grid", gap: 24 }}>
      <header style={{ display: "grid", gap: 6 }}>
        <h1 style={{ margin: 0, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.x2, letterSpacing: "-0.02em", color: t.ink1 }}>Onboarding letter</h1>
        <p style={{ margin: 0, color: t.ink2, fontSize: FS.md, maxWidth: 640, lineHeight: 1.5 }}>
          Load her by phone, check the details, make the PDF, send it from your Gmail. The preview is exactly what she receives.
        </p>
      </header>

      <div className="letters-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0, 460px) minmax(0, 1fr)", gap: 28, alignItems: "start" }}>
        <div style={{ display: "grid", gap: 18 }}>
          {/* 1 · Find her */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>01</span> Find her
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void load();
              }}
              style={{ display: "flex", gap: 10, flexWrap: "wrap" }}
            >
              <input
                aria-label="Her mobile number"
                inputMode="numeric"
                placeholder="Her mobile number"
                value={lookupPhone}
                onChange={(e) => setLookupPhone(e.target.value)}
                style={{ ...field, flex: "1 1 180px", width: "auto" }}
              />
              <Button t={t} variant="primary" busy={loading} onClick={() => void load()}>
                Load
              </Button>
            </form>
            {note(loadMsg)}
          </section>

          {/* 2 · Client */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>02</span> Her details
            </h2>
            <div style={grid2}>
              <label style={label}>
                Full name
                <input style={field} value={input.client.name} onChange={(e) => set((d) => ((d.client.name = e.target.value), d))} />
              </label>
              <label style={label}>
                Email
                <input style={field} type="email" value={input.client.email} onChange={(e) => set((d) => ((d.client.email = e.target.value), d))} />
              </label>
              <label style={label}>
                Phone
                <input style={field} inputMode="tel" value={input.client.phone} onChange={(e) => set((d) => ((d.client.phone = e.target.value), d))} />
              </label>
              <label style={label}>
                Location
                <input style={field} value={input.client.location} onChange={(e) => set((d) => ((d.client.location = e.target.value), d))} />
              </label>
            </div>
          </section>

          {/* 3 · Programme */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>03</span> Programme
            </h2>
            <div style={{ display: "grid", gap: 14 }}>
              <label style={label}>
                Programme
                <select
                  style={field}
                  value={PROGRAMME_PRESETS.findIndex((p) => p.name === input.programme.name)}
                  onChange={(e) => {
                    const p = PROGRAMME_PRESETS[Number(e.target.value)];
                    if (p) set((d) => ((d.programme.name = p.name), (d.programme.months = p.months), d));
                  }}
                >
                  {PROGRAMME_PRESETS.map((p, i) => (
                    <option key={p.name} value={i}>
                      {p.name}
                    </option>
                  ))}
                  <option value={-1}>Other (type below)</option>
                </select>
              </label>
              <label style={label}>
                Name on the letter
                <input style={field} value={input.programme.name} onChange={(e) => set((d) => ((d.programme.name = e.target.value), d))} />
              </label>
              <div style={grid2}>
                <label style={label}>
                  Programme fee (₹)
                  <input style={field} inputMode="numeric" value={input.programme.fee || ""} onChange={(e) => set((d) => ((d.programme.fee = Number(e.target.value.replace(/\D/g, "")) || 0), d))} />
                </label>
                <label style={label}>
                  Length (months)
                  <input style={field} inputMode="numeric" value={input.programme.months || ""} onChange={(e) => set((d) => ((d.programme.months = Number(e.target.value.replace(/\D/g, "")) || 0), d))} />
                </label>
                <label style={label}>
                  Start date
                  <input style={field} type="date" value={input.programme.startDate} onChange={(e) => set((d) => ((d.programme.startDate = e.target.value), d))} />
                </label>
                <label style={label}>
                  Letter date
                  <input style={field} type="date" value={input.letterDate} onChange={(e) => set((d) => ((d.letterDate = e.target.value), d))} />
                </label>
              </div>
            </div>
          </section>

          {/* 4 · Payments */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>04</span> Payments
            </h2>
            <div style={{ display: "grid", gap: 10 }}>
              {input.payments.length === 0 ? <p style={{ margin: 0, color: t.ink2, fontSize: FS.sm }}>No payments yet.</p> : null}
              {input.payments.map((p, i) => (
                <div key={i} style={{ display: "grid", gap: 8, padding: 12, borderRadius: RADIUS.cell, background: t.sunk, border: `1px solid ${t.hairline}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: FS.xs, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: p.checked ? t.won : p.source === "manual" ? t.amber : t.ink3 }}>
                      {p.checked ? "✓ Checked with Cashfree" : p.source === "manual" ? "Entered by you" : "Recorded by the site, not checked"}
                    </span>
                    <Button t={t} variant="quiet" size="sm" onClick={() => set((d) => (d.payments.splice(i, 1), d))} ariaLabel={`Remove payment ${i + 1}`}>
                      Remove
                    </Button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 120px", gap: 8 }}>
                    <input aria-label="Reference" style={{ ...field, fontFamily: FONT.mono, fontSize: FS.sm }} value={p.ref} onChange={(e) => set((d) => ((d.payments[i].ref = e.target.value), (d.payments[i].checked = false), d))} />
                    <input aria-label="Amount in rupees" inputMode="numeric" style={field} value={p.amount || ""} onChange={(e) => set((d) => ((d.payments[i].amount = Number(e.target.value.replace(/\D/g, "")) || 0), (d.payments[i].checked = false), d))} />
                  </div>
                  <input aria-label="Date paid" type="date" style={field} value={p.date} onChange={(e) => set((d) => ((d.payments[i].date = e.target.value), (d.payments[i].checked = false), d))} />
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void addRef();
                }}
                style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}
              >
                <input aria-label="Cashfree reference" placeholder="Paste a Cashfree reference (CFPay_…)" value={refEntry} onChange={(e) => setRefEntry(e.target.value)} style={{ ...field, flex: "1 1 200px", width: "auto", fontFamily: FONT.mono, fontSize: FS.sm }} />
                <Button t={t} busy={refBusy} onClick={() => void addRef()}>
                  Check and add
                </Button>
              </form>
              {note(refMsg)}
              <div>
                <Button t={t} variant="quiet" size="sm" onClick={() => set((d) => (d.payments.push({ ref: "", date: istToday(), amount: 0, source: "manual", checked: false }), d))}>
                  + Add a payment by hand
                </Button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 2px 0", borderTop: `1px solid ${t.hairline}`, fontSize: FS.md }}>
                <span style={{ color: t.ink2 }}>Received</span>
                <strong style={{ color: t.ink1, fontFamily: FONT.mono }}>{rupees(received)}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "0 2px", fontSize: FS.md }}>
                <span style={{ color: t.ink2 }}>Balance</span>
                <strong style={{ color: balance > 0 ? t.clay : t.won, fontFamily: FONT.mono }}>{balance > 0 ? rupees(balance) : "Paid in full"}</strong>
              </div>
              {balance > 0 ? (
                <div style={grid2}>
                  <label style={label}>
                    Balance due by
                    <input style={field} type="date" value={input.balanceDueDate} onChange={(e) => set((d) => ((d.balanceDueDate = e.target.value), d))} />
                  </label>
                  <label style={label}>
                    Shown as
                    <input style={field} placeholder="Second instalment" value={input.balanceLabel} onChange={(e) => set((d) => ((d.balanceLabel = e.target.value), d))} />
                  </label>
                </div>
              ) : null}
            </div>
          </section>

          {/* 5 · What happens next */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>05</span> What happens next
            </h2>
            <div style={grid2}>
              <label style={label}>
                Check-in day
                <select style={field} value={input.checkInWeekday} onChange={(e) => set((d) => ((d.checkInWeekday = Number(e.target.value)), (d.firstCheckIn = ""), (d.firstReview = ""), d))}>
                  {WEEKDAYS.map((w, i) => (
                    <option key={w} value={i}>
                      {w}
                    </option>
                  ))}
                </select>
              </label>
              <label style={label}>
                First check-in
                <input style={field} type="date" value={input.firstCheckIn || auto?.firstCheckIn || ""} onChange={(e) => set((d) => ((d.firstCheckIn = e.target.value), d))} />
              </label>
              <label style={label}>
                First progress review
                <input style={field} type="date" value={input.firstReview || auto?.firstReview || ""} onChange={(e) => set((d) => ((d.firstReview = e.target.value), d))} />
              </label>
            </div>
          </section>

          {/* 6 · Starting point */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>06</span> Her starting point
            </h2>
            <label style={{ ...label, display: "flex", alignItems: "center", gap: 10, marginBottom: 14, color: t.ink1 }}>
              <input type="checkbox" checked={input.startingPoint.show} onChange={(e) => set((d) => ((d.startingPoint.show = e.target.checked), d))} style={{ width: 18, height: 18 }} />
              Show this box on the letter
            </label>
            <div style={{ display: "grid", gap: 12, opacity: input.startingPoint.show ? 1 : 0.55 }}>
              {(
                [
                  ["goal", "Her goal"],
                  ["stuck", "Weight stuck for"],
                  ["tried", "What she has tried"],
                  ["pattern", "What happens when she tries"],
                ] as const
              ).map(([k, l]) => (
                <label key={k} style={label}>
                  {l}
                  <input style={field} value={input.startingPoint[k]} onChange={(e) => set((d) => ((d.startingPoint[k] = e.target.value), d))} />
                </label>
              ))}
            </div>
          </section>

          {/* 7 · Note */}
          <section style={card}>
            <h2 style={h2}>
              <span style={num}>07</span> A line from you <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, color: t.ink3 }}>optional</span>
            </h2>
            <textarea
              aria-label="Personal note"
              rows={3}
              placeholder="e.g. It was lovely speaking with you on Saturday. Let's get your energy back first."
              value={input.note}
              onChange={(e) => set((d) => ((d.note = e.target.value), d))}
              style={{ ...field, resize: "vertical", lineHeight: 1.5 }}
            />
          </section>

          {/* 8 · Make and send */}
          <section className="letters-actions" style={{ ...card, position: "sticky", bottom: 16, zIndex: 2, boxShadow: `0 2px 4px ${t.shadowSoft}, 0 22px 44px -18px ${t.shadow}` }}>
            {errors.length ? (
              <ul style={{ margin: "0 0 14px", paddingLeft: 18, color: t.clay, fontSize: FS.sm, lineHeight: 1.6 }}>
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : warnings.length ? (
              <ul style={{ margin: "0 0 14px", paddingLeft: 18, color: t.amber, fontSize: FS.sm, lineHeight: 1.6 }}>
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <Button t={t} variant={pdfIsCurrent ? "secondary" : "primary"} busy={making} disabled={errors.length > 0} onClick={() => void makePdf()}>
                {made && !pdfIsCurrent ? "Make PDF again" : "Make PDF"}
              </Button>
              {made ? (
                <Button t={t} variant="quiet" href={made.pdfUrl} target="_blank">
                  Open PDF
                </Button>
              ) : null}
              <Button
                t={t}
                variant={pdfIsCurrent ? "primary" : "secondary"}
                disabled={!pdfIsCurrent || errors.length > 0}
                status={sent && !confirming && sendMsg?.tone === "ok" ? "sent" : undefined}
                onClick={() => setConfirming(true)}
              >
                {sent ? "Send again" : "Send from Gmail"}
              </Button>
            </div>
            {made && !pdfIsCurrent ? note({ tone: "warn", text: "You changed the letter after making the PDF. Make it again before sending." }) : note(makeMsg)}
            {sent && !sendMsg ? note({ tone: "warn", text: `Already sent on ${new Date(sent.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}.` }) : null}
            {confirming && pdfIsCurrent ? (
              <div role="dialog" aria-label="Confirm sending" style={{ marginTop: 16, padding: 16, borderRadius: RADIUS.cell, background: t.sunk, border: `1px solid ${t.hairline}`, display: "grid", gap: 8, fontSize: FS.sm, color: t.ink1 }}>
                <strong style={{ fontSize: FS.md }}>{sent ? "Send this letter again?" : "Send this letter?"}</strong>
                <span>
                  To: <strong>{input.client.email.trim()}</strong>
                </span>
                <span>From: your Gmail (the account your Drive script runs as)</span>
                <span>Subject: {letterEmail(model).subject}</span>
                <span>Attachment: {made?.fileName}</span>
                <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                  <Button t={t} variant="primary" busy={sending} onClick={() => void send()}>
                    {sent ? "Yes, send again" : "Yes, send it"}
                  </Button>
                  <Button t={t} variant="quiet" onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
            {note(sendMsg)}
          </section>
        </div>

        <LetterPreview html={html} t={t} />
      </div>
    </div>
  );
}

/** The letter at the width of its column: the A4 pages scaled down, scrolling with the page. */
function LetterPreview({ html, t }: { html: string; t: Tokens }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(A4_PX);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pages = Math.max(1, (html.match(/class="page(?:\s|")/g) ?? []).length);
  const scale = w / A4_PX;
  const height = pages * A4_H_PX;
  return (
    <div className="letters-preview" style={{ position: "sticky", top: 96, display: "grid", gap: 10 }}>
      <span style={{ fontSize: FS.xs, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: t.ink3 }}>Preview · what she receives</span>
      <div ref={box} style={{ width: "100%", height: height * scale, overflow: "hidden", borderRadius: RADIUS.cell, border: `1px solid ${t.hairline}`, boxShadow: `0 1px 2px ${t.shadowSoft}, 0 18px 40px -20px ${t.shadow}` }}>
        <iframe
          title="Letter preview"
          srcDoc={html}
          sandbox="allow-scripts"
          style={{ width: A4_PX, height, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", display: "block" }}
        />
      </div>
    </div>
  );
}

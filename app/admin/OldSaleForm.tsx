"use client";

/**
 * "Record an old sale" (Pipeline): a programme sale for a woman who may have
 * no row in the sheet at all. Phone, name, the full agreed price and the date
 * she paid. It posts to /api/admin/record-sale, which ALWAYS records only:
 * nothing is sent to Meta, whatever the date. A sale that should reach Meta is
 * entered on her card ("Did she pay?"). DATA-01. The words are lib/sale-words.
 */
import { useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";
import { useOnce } from "./RowTools";
import { paymentDateStatus, toDateInputValue } from "@/lib/payment-date";
import { SALE_WORDS, saleRefusalText, saleSavedText } from "@/lib/sale-words";
import type { CardHooks } from "./JourneyCard";

export function OldSaleForm({ t, hooks, nowMs }: { t: Tokens; hooks: CardHooks; nowMs: number }) {
  const once = useOnce();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");

  const save = () =>
    once("old-sale", async () => {
      setSaved("");
      const digits = phone.replace(/\D/g, "");
      const total = Number(amount.replace(/[^\d]/g, ""));
      // The same checks the server makes, said before the round trip.
      if (digits.length !== 10) return setErr(SALE_WORDS.oldSalePhone);
      if (!name.trim()) return setErr(SALE_WORDS.oldSaleName);
      if (!total) return setErr(SALE_WORDS.oldSaleAmount);
      // The start of the day he picked, in his own calendar: the same time the card's date field sends.
      const when = paymentDateStatus(paidOn, nowMs);
      if (!paidOn || !when.valid || when.ms === null) return setErr(SALE_WORDS.dateRequired);
      setSaving(true);
      setErr("");
      try {
        const r = await fetch("/api/admin/record-sale", {
          method: "POST",
          headers: { "content-type": "application/json", "x-admin-key": hooks.adminKey },
          body: JSON.stringify({ phone: digits, name: name.trim(), amount: total, paidAt: new Date(when.ms).toISOString() }),
        });
        const body = (await r.json().catch(() => ({}))) as { error?: string; meta?: { status?: string } };
        if (!r.ok) throw new Error(saleRefusalText(body.error) || `HTTP ${r.status}`);
        const said = saleSavedText(body.meta?.status);
        setSaved(said);
        if (said) hooks.onNotice?.(said);
        setPhone(""); setName(""); setAmount(""); setPaidOn("");
        hooks.onChanged();
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
    });

  const field: React.CSSProperties = {
    background: t.card, color: t.ink1, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell,
    minHeight: 46, padding: "10px 14px", fontSize: FS.md, lineHeight: 1.4, fontFamily: FONT.sans, width: "100%", boxSizing: "border-box",
  };
  const label: React.CSSProperties = { display: "grid", gap: 6, alignContent: "start", fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, color: t.ink2 };

  if (!open) {
    return (
      <div>
        <Button t={t} variant="quiet" size="sm" onClick={() => setOpen(true)}>{SALE_WORDS.oldSaleTitle}</Button>
      </div>
    );
  }
  return (
    <div style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: 24,
      boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}` }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1 }}>{SALE_WORDS.oldSaleTitle}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 16, marginTop: 18 }}>
        <label style={label}>
          {SALE_WORDS.oldSalePhoneLabel}
          <input type="tel" inputMode="numeric" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} style={field} />
        </label>
        <label style={label}>
          {SALE_WORDS.oldSaleNameLabel}
          <input type="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} style={field} />
        </label>
        <label style={label}>
          {SALE_WORDS.amountLabel}
          <input type="text" inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} style={field} />
          <span style={{ fontWeight: 400, lineHeight: 1.45 }}>{SALE_WORDS.amountHelp}</span>
        </label>
        <label style={label}>
          {SALE_WORDS.oldSaleDateLabel}
          <input type="date" value={paidOn} max={toDateInputValue(new Date(nowMs))} onChange={(e) => setPaidOn(e.target.value)} style={field} />
        </label>
      </div>
      <div style={{ display: "flex", gap: 12, marginTop: 20, alignItems: "center", flexWrap: "wrap" }}>
        <Button t={t} variant="primary" busy={saving} onClick={() => void save()}>{SALE_WORDS.oldSaleButton}</Button>
        <Button t={t} variant="quiet" size="sm" disabled={saving} onClick={() => { setOpen(false); setErr(""); setSaved(""); }}>Close</Button>
        {saved ? <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600, color: t.won }}>{saved}</span> : null}
      </div>
      {err ? <div style={{ marginTop: 10, fontFamily: FONT.sans, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{err}</div> : null}
    </div>
  );
}

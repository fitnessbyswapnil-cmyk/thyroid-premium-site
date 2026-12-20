"use client";

/**
 * His Cashfree payment link for each programme price, pasted once.
 *
 * A follow-up after a call carries the link for the price he quoted her, and
 * only that price (lib/payment-links payLinkFor). One row per price: paste,
 * Save. An empty box saved removes that price's link. The server checks every
 * link (https, a Cashfree address, not a test link, a form that charges this
 * price) and its reason is shown on the row, word for word.
 *
 * The rows come from the server's own list (GET .../payment-links `tiers`),
 * and only TYPES are imported from lib/payment-links, which reaches the D1
 * binding and must never be bundled for the browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PaymentLinks, TierKey } from "@/lib/payment-links";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";

type Reply = { links?: PaymentLinks; tiers?: number[]; stored?: boolean; hint?: string; error?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const label = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function PaymentLinksCard(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  const [tiers, setTiers] = useState<number[] | null>(null);
  const [links, setLinks] = useState<PaymentLinks>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [stored, setStored] = useState(true);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const inFlight = useRef(false);

  const key = useCallback(() => p.apiKey ?? readAdminKey(), [p.apiKey]);

  const take = (j: Reply) => {
    const next = j.links ?? {};
    setLinks(next);
    if (Array.isArray(j.tiers)) setTiers(j.tiers);
    return next;
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const r = await fetch("/api/admin/payment-links", { headers: { "x-admin-key": key() }, cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as Reply;
      if (!r.ok || !Array.isArray(j.tiers)) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      const next = j.links ?? {};
      setLinks(next);
      setTiers(j.tiers);
      setDrafts(Object.fromEntries(j.tiers.map((n) => [String(n), next[String(n) as TierKey] ?? ""])));
      setStored(j.stored !== false);
      setNote(j.stored === false ? j.hint ?? "" : "");
    } catch (e) {
      setLoadError(message(e));
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (tier: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(tier);
    setJustSaved(null);
    setErrors((prev) => ({ ...prev, [tier]: "" }));
    try {
      const r = await fetch("/api/admin/payment-links", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": key() },
        body: JSON.stringify({ amount: Number(tier), url: (drafts[tier] ?? "").trim() }),
      });
      const j = (await r.json().catch(() => ({}))) as Reply;
      if (!r.ok || !j.links) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      const next = take(j);
      setDrafts((prev) => ({ ...prev, [tier]: next[tier as TierKey] ?? "" }));
      setJustSaved(tier);
    } catch (e) {
      setErrors((prev) => ({ ...prev, [tier]: message(e) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  return (
    <section aria-label="Payment links" aria-busy={loading}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "24px 24px 20px",
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans, lineHeight: 1.5 }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1 }}>Payment links</div>
      <div style={{ fontSize: FS.md, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        Paste your Cashfree form or payment link for each price. A follow-up carries the link for the price you quoted her.
      </div>

      {loading && !tiers && <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>Reading your links…</div>}
      {loadError && (
        <div style={{ marginTop: 16, padding: "12px 16px", borderRadius: RADIUS.cell, background: t.clayTint,
          fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          The links could not be read ({loadError}).{" "}
          <button type="button" onClick={() => void load()} disabled={loading}
            style={{ display: "inline-flex", alignItems: "center", minHeight: 40, background: "transparent", border: 0, padding: "0 2px",
              color: t.teal, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
              cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
            Try again
          </button>
        </div>
      )}
      {note && (
        <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: RADIUS.cell, background: t.amberTint,
          fontSize: FS.sm, lineHeight: 1.5, color: t.amber }}>{note}</div>
      )}

      {tiers && (
        <ul style={{ listStyle: "none", margin: "16px 0 0", padding: 0 }}>
          {tiers.map((n) => {
            const tier = String(n);
            const saved = links[tier as TierKey] ?? "";
            const draft = drafts[tier] ?? "";
            const changed = draft.trim() !== saved;
            const removing = changed && !draft.trim();
            const saving = busy === tier;
            return (
              <li key={tier} style={{ borderTop: `1px solid ${t.hairline}`, padding: "16px 0" }}>
                <form onSubmit={(e) => { e.preventDefault(); if (changed) void save(tier); }}>
                  <label htmlFor={`paylink-${tier}`} style={{ display: "block", fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, color: t.ink2 }}>
                    {label(n)}
                  </label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 8 }}>
                    {/* 16px: iOS zooms the page into any smaller field on focus. */}
                    <input id={`paylink-${tier}`} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off"
                      autoComplete="off" spellCheck={false} enterKeyHint="done"
                      placeholder="https://payments.cashfree.com/forms/…"
                      value={draft} disabled={!stored}
                      aria-invalid={Boolean(errors[tier])}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDrafts((prev) => ({ ...prev, [tier]: v }));
                        setErrors((prev) => ({ ...prev, [tier]: "" }));
                        setJustSaved(null);
                      }}
                      style={{ flex: "1 1 220px", minWidth: 0, minHeight: 46, boxSizing: "border-box", padding: "10px 14px", borderRadius: RADIUS.cell,
                        border: `1px solid ${errors[tier] ? t.clay : t.ink3}`, background: t.card, color: t.ink1,
                        fontSize: 16, lineHeight: 1.4, fontFamily: "inherit" }} />
                    <button type="submit" disabled={!changed || saving || busy !== null || !stored} aria-busy={saving}
                      style={{ flex: "none", minHeight: 46, background: removing ? "transparent" : t.action, color: removing ? t.clay : t.onAction,
                        border: removing ? `1px solid ${t.clay}` : 0, borderRadius: RADIUS.chip, padding: "0 22px",
                        boxShadow: removing ? "none" : `0 6px 16px -8px ${t.shadow}`, fontFamily: FONT.sans,
                        fontSize: FS.base, fontWeight: 600, whiteSpace: "nowrap", cursor: saving ? "wait" : "pointer",
                        opacity: !changed || !stored || (busy !== null && !saving) ? 0.5 : 1 }}>
                      {saving ? "Saving…" : removing ? "Remove" : "Save"}
                    </button>
                  </div>
                </form>
                <div style={{ marginTop: 8, fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
                  {justSaved === tier && !changed ? (
                    <span style={{ color: t.won, fontWeight: 600 }}>{saved ? "Saved. " : "Removed. "}</span>
                  ) : null}
                  {saved ? (
                    <>
                      Follow-ups for {label(n)} carry this link.{" "}
                      {/* Inline colour and underline: globals.css resets every link to inherit. */}
                      <a href={saved} target="_blank" rel="noopener noreferrer"
                        style={{ color: t.teal, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
                        Open it
                      </a>
                    </>
                  ) : (
                    <>No link yet: a follow-up for {label(n)} goes without one.</>
                  )}
                </div>
                {errors[tier] && <div style={{ marginTop: 6, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{errors[tier]}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default PaymentLinksCard;

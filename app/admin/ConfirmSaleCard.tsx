"use client";

/**
 * "Confirm this sale" (Today, top of the screen): one card per Cashfree
 * payment of a programme amount that he has not answered. DATA-01, OPS-02.
 *
 * A payment with her lead row: the amount and the date come from the payment,
 * and "Yes, record the sale" posts to /api/admin/mark, the route every sale
 * goes through, with her row's lead id and last 4 phone digits
 * (lib/confirm-sale confirmSaleRequest). Nothing here talks to Meta. A payment
 * older than 7 days shows the tick ticked and locked, and is saved without
 * being sent. "Not a programme sale" hides the card for good. When the payment
 * itself already reached Meta (lib/payment-purchase) the card says so, and
 * "Yes" only records the sale on her row.
 *
 * A payment that matches no woman, or more than one: "Is this a sale?", with
 * the amount and the date, and a button to hide it once he has marked the sale
 * on her own card. No row is ever guessed.
 *
 * A payment 2 to 7 days old whose sale Meta does not have carries a red line,
 * and so does a recorded sale Meta never received (SalesNotInMeta).
 *
 * Which payments are listed is the server's (lib/pay-asks). The words are
 * lib/confirm-sale and lib/sale-words.
 */
import { useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";
import { useOnce } from "./RowTools";
import type { CardHooks } from "./JourneyCard";
import {
  CONFIRM_SALE_WORDS, NOT_A_SALE_KIND, PAYMENT_HANDLED_KIND,
  confirmSaleIsOld, confirmSaleLateLine, confirmSaleLine, confirmSaleRequest, saleNotInMetaLine, unmatchedPaymentLine,
  type ConfirmSale, type ConfirmSaleAnswer, type SaleNotInMeta,
} from "@/lib/confirm-sale";
import { saleRefusalText, saleSavedText } from "@/lib/sale-words";

type Shared = { t: Tokens; hooks: CardHooks; nowMs: number };
type Matched = Extract<ConfirmSale, { kind: "match" }>;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Store his answer so the card stays hidden. Throws when it was not stored. */
async function hide(adminKey: string, orderRef: string, answer: ConfirmSaleAnswer): Promise<void> {
  const r = await fetch("/api/admin/confirm-sale", {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin-key": adminKey },
    body: JSON.stringify({ orderRef, answer }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

/** The payment's amount as a large figure in the tinted head. The sentence below says it in full. */
const bigAmount = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function Frame({ t, title, amount, children }: { t: Tokens; title: string; amount: number; children: React.ReactNode }) {
  return (
    <div style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, overflow: "hidden",
      boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans }}>
      <div style={{ background: t.amberTint, padding: "18px 24px 16px" }}>
        <div style={{ fontSize: FS.sm, fontWeight: 600, lineHeight: 1.3, color: t.amber }}>{title}</div>
        <div aria-hidden="true" style={{ marginTop: 4, fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, letterSpacing: "-0.02em",
          lineHeight: 1.2, color: t.ink1, fontVariantNumeric: "tabular-nums" }}>
          {bigAmount(amount)}
        </div>
      </div>
      <div style={{ padding: "18px 24px 22px" }}>{children}</div>
    </div>
  );
}

const lineStyle = (t: Tokens): React.CSSProperties => ({ margin: 0, fontSize: FS.md, lineHeight: 1.5, color: t.ink1 });

/** The red line: Meta does not have this sale. Renders nothing when there is nothing to say. */
function LateLine({ t, text }: { t: Tokens; text: string }) {
  return text ? <div style={{ marginTop: 10, fontSize: FS.base, fontWeight: 600, lineHeight: 1.5, color: t.clay }}>{text}</div> : null;
}

function MatchedCard({ t, hooks, nowMs, sale }: Shared & { sale: Matched }) {
  const once = useOnce();
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  const [err, setErr] = useState("");
  const [gone, setGone] = useState(false);
  // The server refused the send as older than 7 days: the tick goes on and stays on.
  const [refusedOld, setRefusedOld] = useState(false);
  const old = refusedOld || confirmSaleIsOld(sale, nowMs);
  if (gone) return null;

  const yes = () =>
    once("answer", async () => {
      setBusy("yes");
      setErr("");
      try {
        const r = await fetch("/api/admin/mark", {
          method: "POST",
          headers: { "content-type": "application/json", "x-admin-key": hooks.adminKey },
          body: JSON.stringify(confirmSaleRequest(sale, old)),
        });
        const body = (await r.json().catch(() => ({}))) as { error?: string; meta?: { status?: string } };
        if (!r.ok) {
          // Nothing was saved. If the payment turned 7 days old while the page sat open, the tick is now on.
          if (body.error === "sale_too_old_for_meta") setRefusedOld(true);
          throw new Error(saleRefusalText(body.error) || `HTTP ${r.status}`);
        }
        // The server says what happened to the sale: saved only, or saved and sent.
        const said = saleSavedText(body.meta?.status);
        if (said) hooks.onNotice?.(said);
        setGone(true);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy("");
      }
    });

  const no = () =>
    once("answer", async () => {
      setBusy("no");
      setErr("");
      try {
        await hide(hooks.adminKey, sale.orderRef, NOT_A_SALE_KIND);
        setGone(true);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy("");
      }
    });

  return (
    <Frame t={t} title={CONFIRM_SALE_WORDS.title} amount={sale.amount}>
      <div style={lineStyle(t)}>{confirmSaleLine(sale)}</div>
      {sale.inMeta ? <div style={{ marginTop: 10, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>{CONFIRM_SALE_WORDS.inMeta}</div> : null}
      <LateLine t={t} text={confirmSaleLateLine(sale, nowMs)} />
      {old ? (
        <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, padding: "10px 14px", borderRadius: RADIUS.cell,
          background: t.sunk, fontSize: FS.base, lineHeight: 1.45, color: t.ink1 }}>
          <input type="checkbox" checked disabled readOnly style={{ width: 18, height: 18, flex: "none", accentColor: t.teal }} />
          <span>{CONFIRM_SALE_WORDS.tickOld}</span>
        </label>
      ) : null}
      <div style={{ display: "flex", gap: 12, marginTop: 18, flexWrap: "wrap" }}>
        <Button t={t} variant="primary" busy={busy === "yes"} disabled={busy === "no"} onClick={() => void yes()}>
          {CONFIRM_SALE_WORDS.yes}
        </Button>
        <Button t={t} variant="secondary" busy={busy === "no"} disabled={busy === "yes"} onClick={() => void no()}>
          {CONFIRM_SALE_WORDS.notASale}
        </Button>
      </div>
      {err ? <div style={{ marginTop: 10, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{err}</div> : null}
    </Frame>
  );
}

function UnmatchedCard({ t, hooks, nowMs, sale }: Shared & { sale: Extract<ConfirmSale, { kind: "unmatched" }> }) {
  const once = useOnce();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [gone, setGone] = useState(false);
  if (gone) return null;

  const done = () =>
    once("answer", async () => {
      setBusy(true);
      setErr("");
      try {
        await hide(hooks.adminKey, sale.orderRef, PAYMENT_HANDLED_KIND);
        setGone(true);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy(false);
      }
    });

  return (
    <Frame t={t} title={CONFIRM_SALE_WORDS.titleUnmatched} amount={sale.amount}>
      <div style={lineStyle(t)}>{unmatchedPaymentLine(sale)}</div>
      <LateLine t={t} text={confirmSaleLateLine(sale, nowMs)} />
      <div style={{ marginTop: 12 }}>
        <Button t={t} variant="quiet" size="sm" busy={busy} onClick={() => void done()}>
          {CONFIRM_SALE_WORDS.unmatchedDone}
        </Button>
      </div>
      {err ? <div style={{ marginTop: 10, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{err}</div> : null}
    </Frame>
  );
}

/** One red line for each recorded sale that Meta does not have. Renders nothing when there is none. */
export function SalesNotInMeta({ t, sales }: { t: Tokens; sales: readonly SaleNotInMeta[] }) {
  if (sales.length === 0) return null;
  return (
    <div role="status" style={{ marginTop: 24, padding: "14px 18px", borderRadius: RADIUS.card, background: t.clayTint, fontFamily: FONT.sans }}>
      {sales.map((sale, i) => (
        <div key={sale.row} style={{ marginTop: i ? 8 : 0, fontSize: FS.base, fontWeight: 600, lineHeight: 1.5, color: t.clay }}>{saleNotInMetaLine(sale)}</div>
      ))}
    </div>
  );
}

/** Every payment waiting for his answer, newest first. Renders nothing when there is none. */
export function ConfirmSales({ t, hooks, nowMs, sales }: Shared & { sales: readonly ConfirmSale[] }) {
  if (sales.length === 0) return null;
  return (
    <section aria-label={CONFIRM_SALE_WORDS.title} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, marginTop: 24 }}>
      {sales.map((sale) =>
        sale.kind === "match" ? (
          <MatchedCard key={sale.orderRef} t={t} hooks={hooks} nowMs={nowMs} sale={sale} />
        ) : (
          <UnmatchedCard key={sale.orderRef} t={t} hooks={hooks} nowMs={nowMs} sale={sale} />
        ),
      )}
    </section>
  );
}

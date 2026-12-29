"use client";

/**
 * The call fee on the desk (Aaj, Today and her card):
 *
 *   FeeItem / FeeCards  one case that needs him: what happened and its
 *                       buttons. Aaj draws FeeItem as a row of Needs you,
 *                       Today draws FeeCards under the sales to confirm.
 *   FeeTap              one button on her own card: "Let her book without the
 *                       fee", or "I missed this call".
 *   CallPrep            on a coming call: the fee behind it, her quiz score
 *                       and her quiz answers.
 *
 * The words, the buttons and what each one sends come with the feed
 * (lib/fee-desk). Every press posts to /api/admin/call-fee. He makes a refund
 * himself in Cashfree; "I refunded it" writes down that he did.
 */
import { useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button, type ButtonVariant } from "./ui/Button";
import { useOnce } from "./RowTools";
import { deskPost } from "./desk-post";
import type { CardHooks } from "./JourneyCard";
import type { FeeDeskCard, FeeTap as Tap } from "@/lib/fee-desk";
import type { ClientCard } from "@/lib/next-action";
import { answerLinesOf } from "@/lib/duet-desk";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Sends one tap at a time. `busy` is the label of the button in flight, `err` what the desk answered when it was not saved. */
function useTap(hooks: CardHooks, name: string, onSaved?: () => void) {
  const once = useOnce();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const tap = (label: string, body: Tap) =>
    once("fee", async () => {
      setBusy(label);
      setErr("");
      try {
        const r = await deskPost(hooks.adminKey, "/api/admin/call-fee", body);
        const j = (await r.json().catch(() => ({}))) as { hint?: string; error?: string };
        if (!r.ok) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
        hooks.onNotice?.(`Saved for ${name || "her"}: ${label}.`);
        hooks.onChanged();
        onSaved?.();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy("");
      }
    });
  return { busy, err, tap };
}

function Refused({ t, text }: { t: Tokens; text: string }) {
  return text ? <p role="alert" style={{ margin: "8px 0 0", fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>{text}</p> : null;
}

/** One case. `onAnswered` runs once a button was saved. */
export function FeeItem({ t, fee, hooks, onAnswered }: { t: Tokens; fee: FeeDeskCard; hooks: CardHooks; onAnswered: () => void }) {
  const { busy, err, tap } = useTap(hooks, fee.name, onAnswered);
  return (
    <div>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.3, color: t.ink1, overflowWrap: "anywhere" }}>
        {fee.name ? `${fee.name}: ${fee.title}` : fee.title}
      </div>
      <p style={{ margin: "4px 0 0", fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>{fee.why}</p>
      {fee.note ? <p style={{ margin: "4px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, overflowWrap: "anywhere" }}>{fee.note}</p> : null}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        {fee.wa.startsWith("https://wa.me/") ? <Button t={t} variant="secondary" size="sm" href={fee.wa} target="_blank">Open WhatsApp</Button> : null}
        {fee.buttons.map((b) => (
          <Button key={b.label} t={t} variant={b.main ? "primary" : "secondary"} size="sm" busy={busy === b.label} disabled={!!busy && busy !== b.label} onClick={() => void tap(b.label, b.body)}>
            {b.label}
          </Button>
        ))}
      </div>
      <Refused t={t} text={err} />
    </div>
  );
}

/** Every open case on Today, each on its own card. One answered in this visit leaves at once. */
export function FeeCards({ t, cards, hooks }: { t: Tokens; cards: FeeDeskCard[]; hooks: CardHooks }) {
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const open = cards.filter((c) => !answered.has(c.key));
  if (!open.length) return null;
  return (
    <section aria-label="Call fee" style={{ marginTop: 24, display: "grid", gap: 16 }}>
      {open.map((fee) => (
        <div key={fee.key} style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "18px 24px 22px",
          boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans }}>
          <FeeItem t={t} fee={fee} hooks={hooks} onAnswered={() => setAnswered((s) => new Set(s).add(fee.key))} />
        </div>
      ))}
    </section>
  );
}

/** One button on her own card. It stays, pressed, until the next load says what is true now. */
export function FeeTap({ t, label, body, name, hooks, variant }: { t: Tokens; label: string; body: Tap; name: string; hooks: CardHooks; variant: ButtonVariant }) {
  const [saved, setSaved] = useState(false);
  const { busy, err, tap } = useTap(hooks, name, () => setSaved(true));
  return (
    <span>
      <Button t={t} variant={variant} size="sm" busy={!!busy} disabled={saved} onClick={() => void tap(label, body)}>
        {label}
      </Button>
      <Refused t={t} text={err} />
    </span>
  );
}

/** The fee behind the call, her quiz score, and her answers one click away. Her money answer has its own line on the card. */
export function CallPrep({ t, card }: { t: Tokens; card: Pick<ClientCard, "fee" | "thyroidScore" | "answers"> }) {
  const facts = [card.fee?.text, card.thyroidScore ? `Quiz score: ${card.thyroidScore} of 100` : ""].filter(Boolean);
  const answers = answerLinesOf(card.answers ? { ...card.answers, budget: "" } : null);
  if (!facts.length && !answers.length) return null;
  return (
    <div style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
      {facts.map((f) => (
        <div key={f} style={card.fee?.kind === "none" && f === card.fee.text ? { color: t.clay, fontWeight: 600 } : undefined}>{f}</div>
      ))}
      {answers.length ? (
        <details>
          <summary style={{ cursor: "pointer" }}>Her quiz answers</summary>
          <dl style={{ margin: "4px 0 0", display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: "2px 12px" }}>
            {answers.map((a) => (
              <div key={a.label} style={{ display: "contents" }}>
                <dt>{a.label}</dt>
                <dd style={{ margin: 0, color: t.ink1, overflowWrap: "anywhere" }}>{a.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

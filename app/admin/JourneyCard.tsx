"use client";

/**
 * One woman, one card (lib/next-action): her name and where she is, the
 * steps strip, ONE primary button for the next thing to do, and "More" for
 * everything off the Confirm, Report, Call and Paid steps (lib/card-more).
 * Today and Pipeline both render this, so the two tabs
 * can never offer her different buttons.
 *
 * What the card decides is decided in lib/next-action, where it is tested;
 * this file only carries out the press. Three rules shape every press here:
 *
 *  - A message goes in ONE click by the path her thread allows (sendPath):
 *    her 24-hour window open → the business number (POST /api/admin/messages);
 *    shut, with the step's template approved → the template
 *    (/api/admin/send-template); otherwise WhatsApp opens on his phone with
 *    the words written. Both server paths write the messages log, which is
 *    what moves her card on. Nothing goes without his click.
 *  - A second tap while a send is in flight is dropped (useOnce). The kit's
 *    `busy` only blocks after a re-render, and a double tap would send her the
 *    same WhatsApp twice.
 *  - Anything that opens a tab opens it inside the tap, before any await, or
 *    the browser blocks it without a word.
 *
 * The inline controls that already were the action stay the action: "Did
 * she join?" with its ten checks, "Did she pay?" with its amounts and date.
 */
import { useState, type JSX } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button, type ButtonVariant } from "./ui/Button";
import { StatusPill } from "./ui/StatusPill";
import { ReportButton, ScoreChip } from "./ui/LeadExtras";
import { JourneySteps } from "./ui/JourneySteps";
import { PrecallTools } from "./PrecallTools";
import { StartWithQuestion } from "./StartWithQuestion";
import { DriveStatus, useDriveTools, useOnce, type DriveTools, type Ink } from "./RowTools";
import { ThyroWellInvite } from "./ThyroWellInvite";
import { saleRecorded } from "@/lib/thyrowell-invite-words";
import { inr, sameIstDay, sendPath, span, type CardAction, type ClientCard, type PaidAsk, type SendPlan } from "@/lib/next-action";
import { MORE_WORD, splitForMore } from "@/lib/card-more";
import { draftWaLink, firstName } from "@/lib/draft-message";
import { paymentDateStatus, toDateInputValue } from "@/lib/payment-date";
import { markRequestBody } from "@/lib/mark-identity";
import { SALE_WORDS, saleRefusalText, saleSavedText } from "@/lib/sale-words";
import { CONFIRM_SALE_WORDS } from "@/lib/confirm-sale";
import { NO_QUIZ_ROW_LABEL } from "@/lib/sale-place";
import { SCORECARD_KEYS, SCORECARD_LABEL, type ScorecardKey } from "@/lib/scorecard";
import { callOutcomeBody, deskPost as post } from "./desk-post";
import { CallPrep, FeeTap } from "./CallFee";

export type CardHooks = {
  adminKey: string;
  /** Her card changed on the server: reload the feed. */
  onChanged: () => void;
  /** A sentence worth showing at the top of the screen. */
  onNotice?: (m: string) => void;
  onBridgeResult?: (code: string) => void;
  /** Today: show Done and Skip on the card, and mark a primary send as done. */
  desk?: boolean;
  /** Today: her item was marked done or skipped on the server. */
  onCleared?: (card: ClientCard, how: "done" | "skip") => void;
};

type Props = {
  t: Tokens;
  ink: Ink;
  card: ClientCard;
  hooks: CardHooks;
  /** The clock, ticked by the screen, for the summary countdown. */
  nowMs: number;
  /** Today: the checks missed most often, said before a call. */
  missedMost?: { key: string; label: string }[];
  /** Pipeline: her details, under the card. */
  children?: React.ReactNode;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The click is the record (lib/journey-marks). A failure here costs the mark, never the message. */
const recordMark = (adminKey: string, phone: string, kind: string, url = "") =>
  post(adminKey, "/api/admin/journey-mark", { phone, kind, url }).catch(() => undefined);

function Note({ t, children, tone = "dim" }: { t: Tokens; children: React.ReactNode; tone?: "dim" | "bad" | "warn" }) {
  const color = tone === "bad" ? t.clay : tone === "warn" ? t.amber : t.ink2;
  return <div style={{ marginTop: 8, fontFamily: FONT.sans, fontSize: FS.sm, lineHeight: 1.5, color }}>{children}</div>;
}

/**
 * Today: after a primary send, her desk item is marked done on the server and
 * the screen is told. The mark is fire-and-forget: a failure costs the mark,
 * never the message.
 */
function markDeskDone(card: ClientCard, hooks: CardHooks, primary: boolean) {
  if (!primary || !hooks.desk || !card.itemKey || !card.phone) return;
  void post(hooks.adminKey, "/api/admin/journey-mark", { phone: card.phone, kind: "desk_done", item: card.itemKey }).catch(() => undefined);
  hooks.onCleared?.(card, "done");
}

// ── A message, in one click ─────────────────────────────────────────────────

function SendAction({ t, card, action, hooks, variant, full, primary }: { t: Tokens; card: ClientCard; action: CardAction; hooks: CardHooks; variant: ButtonVariant; full: boolean; primary: boolean }) {
  const once = useOnce();
  const [plan, setPlan] = useState<SendPlan>(action.send!);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"sent" | "failed" | undefined>();
  const [err, setErr] = useState("");
  const path = sendPath(plan);
  // "Send from your phone" when it opens his phone with her message written;
  // with no words to carry (Pipeline has no quiz draft), the verb stays.
  const label = path === "phone" && plan.text && !plan.phoneOnly ? "Send from your phone" : action.label;

  const send = () =>
    once("send", async () => {
      setErr("");
      if (path === "phone") {
        if (!plan.wa) {
          setErr("There is no phone number on her card.");
          return;
        }
        window.open(plan.wa, "_blank", "noopener");
        if (action.mark) await recordMark(hooks.adminKey, card.phone, action.mark);
        setStatus("sent");
        markDeskDone(card, hooks, primary);
        if (action.mark) hooks.onChanged();
        return;
      }
      setBusy(true);
      try {
        const r =
          path === "session"
            ? await post(hooks.adminKey, "/api/admin/messages", { phone: card.phone, text: plan.text })
            : await post(hooks.adminKey, "/api/admin/send-template", { phone: card.phone, template: plan.template!.name, params: plan.template!.params, bookingUid: card.bookingUid });
        const j = (await r.json().catch(() => ({}))) as { error?: string; hint?: string };
        if (!r.ok) {
          const m = String(j.hint || j.error || `HTTP ${r.status}`);
          // Her window shut after the card was built: the retry takes the next path.
          if (path === "session" && /window|24|re-?engag|131047/i.test(m)) {
            setPlan({ ...plan, windowOpen: false });
            setErr(plan.template ? "Her 24-hour window has shut. Press again to send the approved template." : "Her 24-hour window has shut. Press again to send it from your phone.");
          } else {
            // A bare code ("send_failed") says nothing to him; the sentence does.
            setErr(/^[a-z0-9_:]+$/i.test(m) ? `WhatsApp did not send it (${m}). Press again to retry.` : m);
          }
          setStatus("failed");
          return;
        }
        if (action.mark) await recordMark(hooks.adminKey, card.phone, action.mark);
        setStatus("sent");
        markDeskDone(card, hooks, primary);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
        setStatus("failed");
      } finally {
        setBusy(false);
      }
    });

  const how =
    status
      ? ""
      : path === "session"
        ? "Sends from the business number, inside her 24-hour window."
        : path === "template"
          ? "Her window is shut, so this sends the approved template."
          : plan.phoneOnly
            ? "Opens WhatsApp on your phone, with the words written."
            : plan.text
              ? "Her 24-hour window is shut, so this opens WhatsApp on your phone with the message written."
              : "Opens her chat on your phone.";
  return (
    <div>
      <Button t={t} variant={variant} fullWidth={full} busy={busy} status={status} onClick={() => void send()} ariaLabel={`${label}, ${card.name || "her"}`}>
        {busy ? "Sending…" : label}
      </Button>
      {full && how ? <Note t={t}>{how}</Note> : null}
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── Her summary: make it, look at it, send it ───────────────────────────────

function SummaryAction({ t, action, tools, full }: { t: Tokens; action: CardAction; tools: DriveTools; full: boolean }) {
  const s = tools.summary;
  const variant: ButtonVariant = action.danger ? "danger" : "primary";
  if (s?.phase === "ready") {
    if (s.sentAt) {
      return (
        <Button t={t} variant={variant} fullWidth={full} status="sent">
          Summary sent
        </Button>
      );
    }
    if (s.windowOpen) {
      return (
        <Button t={t} variant={variant} fullWidth={full} busy={tools.busy.send} onClick={() => void tools.sendSummary()}>
          {tools.busy.send ? "Sending…" : "Send to her"}
        </Button>
      );
    }
    return (
      <Button t={t} variant={variant} fullWidth={full} onClick={() => void tools.sendSummaryFromPhone()}>
        Send from your phone
      </Button>
    );
  }
  // Made earlier (after a reload): opening the PDF IS the review.
  if (action.pdfUrl) {
    return (
      <Button t={t} variant={variant} fullWidth={full} onClick={() => tools.reviewSummary(action.pdfUrl!, !!action.send?.windowOpen)}>
        {action.label}
      </Button>
    );
  }
  // Making it opens it, which is the review; the button then becomes the send.
  return (
    <Button t={t} variant={variant} fullWidth={full} busy={tools.busy.summary} onClick={() => void tools.makeSummary()}>
      {tools.busy.summary ? "Making her summary…" : action.label}
    </Button>
  );
}

// ── Thank-you (T's route), one tap after the call ───────────────────────────

function ThanksAction({ t, card, action, hooks, variant, full }: { t: Tokens; card: ClientCard; action: CardAction; hooks: CardHooks; variant: ButtonVariant; full: boolean }) {
  const once = useOnce();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"sent" | "failed" | undefined>();
  const [waText, setWaText] = useState("");
  const [err, setErr] = useState("");
  const press = () =>
    once("thanks", async () => {
      setErr("");
      if (waText) {
        const wa = draftWaLink(card.phone, waText);
        if (!wa) return;
        window.open(wa, "_blank", "noopener");
        await recordMark(hooks.adminKey, card.phone, "thank_you_sent");
        setStatus("sent");
        return;
      }
      setBusy(true);
      try {
        const r = await post(hooks.adminKey, "/api/admin/thank-you", { name: card.name, phone: card.phone, bookingUid: card.bookingUid });
        const j = (await r.json().catch(() => ({}))) as { error?: string; hint?: string; waText?: string };
        if (r.status === 409 && j.error === "window_closed") {
          // Her window is shut and no approved template can go: his phone, with the words written.
          setWaText(String(j.waText || `Hi ${firstName(card.name)}, thank you for your time on our call.`));
          return;
        }
        if (!r.ok) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
        setStatus("sent");
      } catch (e) {
        setErr(message(e));
        setStatus("failed");
      } finally {
        setBusy(false);
      }
    });
  return (
    <div>
      <Button t={t} variant={variant} fullWidth={full} busy={busy} status={status} onClick={() => void press()}>
        {busy ? "Sending…" : waText ? "Thanks from your phone" : action.label}
      </Button>
      {waText && !status ? <Note t={t}>Her 24-hour window is shut, so this opens WhatsApp on your phone.</Note> : null}
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── She has not joined: the Meet link again, once per booking ───────────────

/**
 * One tap sends her the "I am on the call" message through
 * /api/admin/waiting-nudge. The route decides everything (the switch, the
 * window, once per booking); a refusal comes back as a sentence to show him.
 */
function WaitingNudgeAction({ t, card, action, hooks, variant, full }: { t: Tokens; card: ClientCard; action: CardAction; hooks: CardHooks; variant: ButtonVariant; full: boolean }) {
  const once = useOnce();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState("");
  const press = () =>
    once("waiting", async () => {
      if (sent) return;
      setBusy(true);
      setErr("");
      try {
        const r = await post(hooks.adminKey, "/api/admin/waiting-nudge", { bookingUid: card.bookingUid });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; reason?: string; hint?: string; error?: string };
        if (j.ok || j.reason === "already_sent") setSent(true);
        else throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy(false);
      }
    });
  return (
    <div>
      <Button t={t} variant={variant} fullWidth={full} busy={busy} status={sent ? "sent" : undefined} onClick={() => void press()}>
        {busy ? "Sending…" : sent ? "Sent. Waiting for her." : action.label}
      </Button>
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── Onboarding: his record that she has started ─────────────────────────────

function OnboardAction({ t, card, action, hooks, variant, full }: { t: Tokens; card: ClientCard; action: CardAction; hooks: CardHooks; variant: ButtonVariant; full: boolean }) {
  const once = useOnce();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"sent" | "failed" | undefined>();
  const press = () =>
    once("onboard", async () => {
      setBusy(true);
      try {
        const r = await post(hooks.adminKey, "/api/admin/journey-mark", { phone: card.phone, kind: "onboarded" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setStatus("sent");
        hooks.onChanged();
      } catch {
        setStatus("failed");
      } finally {
        setBusy(false);
      }
    });
  return (
    <Button t={t} variant={variant} fullWidth={full} busy={busy} status={status} onClick={() => void press()}>
      {action.label}
    </Button>
  );
}

// ── Did she join? (was "Mark your calls") ───────────────────────────────────

/**
 * "Did she join?" first; a yes opens the price he named and the ten checks.
 * Saving writes the Calls sheet through /api/admin/call-outcome, which is what
 * show-up rate and the checklist read. Since 2-Dec-2026 a yes also sends
 * CallHeld to Meta from that route, once per booking and under the rules in
 * lib/call-held; a no sends nothing. A sale is still recorded with "Did she
 * pay?". The body is ./desk-post callOutcomeBody, which Aaj's Joined and
 * No-show send too.
 */
function MarkCallControl({ t, card, hooks }: { t: Tokens; card: ClientCard; hooks: CardHooks }) {
  const once = useOnce();
  const [joined, setJoined] = useState(false);
  const [checks, setChecks] = useState<Partial<Record<ScorecardKey, boolean>>>({});
  const [priced, setPriced] = useState(-1);
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  const [err, setErr] = useState("");
  const save = (attended: boolean) =>
    once("mark", async () => {
      setBusy(attended ? "yes" : "no");
      setErr("");
      try {
        const r = await post(hooks.adminKey, "/api/admin/call-outcome", callOutcomeBody(card, attended, { checks, pricePitched: priced }));
        const j = (await r.json().catch(() => ({}))) as { reason?: string; error?: string };
        if (!r.ok) throw new Error(j.reason || j.error || `HTTP ${r.status}`);
        hooks.onNotice?.(attended ? `Saved: ${card.name || "she"} attended.` : `Saved: ${card.name || "she"} did not join.`);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
      } finally {
        setBusy("");
      }
    });
  const pill = (on: boolean, color: string): React.CSSProperties => ({
    // On its own tint a colour loses contrast, so the chosen words take a fifth of ink1.
    background: on ? `color-mix(in srgb, ${color} 14%, ${t.card})` : t.card, color: on ? `color-mix(in srgb, ${color} 80%, ${t.ink1})` : t.ink1,
    border: `1px solid ${on ? color : t.ink3}`, borderRadius: RADIUS.chip,
    padding: "0 16px", fontSize: FS.sm, fontWeight: 600, fontFamily: FONT.sans, cursor: "pointer", minHeight: 40,
  });
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1, marginRight: 4 }}>Did she join?</span>
        <Button t={t} variant={joined ? "primary" : "secondary"} size="sm" disabled={!!busy} onClick={() => setJoined(true)}>
          Yes
        </Button>
        <Button t={t} variant="secondary" size="sm" busy={busy === "no"} disabled={busy === "yes"} onClick={() => void save(false)}>
          No, no-show
        </Button>
      </div>
      {joined ? (
        <div style={{ marginTop: 14, padding: "16px", background: t.sunk, borderRadius: RADIUS.cell }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, color: t.ink1, marginRight: 4 }}>Price you named</span>
            {[0, 15000, 20000, 25000, 30000, 40000].map((amt) => (
              <button key={amt} type="button" className="desk-lift" onClick={() => setPriced(amt)} style={pill(priced === amt, t.teal)}>
                {amt === 0 ? "None" : inr(amt)}
              </button>
            ))}
          </div>
          <div style={{ fontFamily: FONT.sans, fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, marginBottom: 10 }}>Tap each check you did. Leave the ones that did not apply.</div>
          <div style={{ display: "grid", gap: 8 }}>
            {SCORECARD_KEYS.map((k) => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ flex: 1, fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>{SCORECARD_LABEL[k]}</span>
                {([true, false] as const).map((val) => (
                  <button key={String(val)} type="button" className="desk-lift" onClick={() => setChecks((x) => ({ ...x, [k]: val }))}
                    style={{ ...pill(checks[k] === val, val ? t.won : t.clay), flex: "none", padding: "0 12px" }}>
                    {val ? "Did" : "Missed"}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div style={{ marginTop: 16 }}>
            <Button t={t} variant="primary" fullWidth busy={busy === "yes"} onClick={() => void save(true)}>
              {busy === "yes" ? "Saving…" : "Save call"}
            </Button>
          </div>
          <Note t={t}>If she paid for the programme, record it in &ldquo;Did she pay?&rdquo;. That is what tells Meta.</Note>
        </div>
      ) : null}
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── Did she pay? (the one thing no webhook can see) ─────────────────────────

/**
 * "Record only. Do not send to Meta." and the line under it. Locked on for a
 * date older than 7 days; otherwise off until he turns it on.
 */
export function RecordOnlyTick({ t, locked, on, onChange }: { t: Tokens; locked: boolean; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div style={{ marginTop: 12 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: t.ink1, cursor: locked ? "default" : "pointer" }}>
        <input type="checkbox" checked={on} disabled={locked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, flex: "none", accentColor: t.teal }} />
        <span>{SALE_WORDS.tick}</span>
      </label>
      {locked ? <Note t={t} tone="warn">{SALE_WORDS.tickLocked}</Note> : on ? <Note t={t}>{SALE_WORDS.tickOn}</Note> : null}
    </div>
  );
}

/**
 * Marking it stamps the programme columns AND sends the Purchase to Meta
 * (/api/admin/mark), so the date travels with it: the money often lands days
 * before he marks it. The decision-maker question sits BEFORE the amounts on
 * purpose: marking the money takes her off the list, so a question after it
 * would only ever be answered by accident.
 *
 * The tick under the date (DATA-01): "Record only" saves the sale and sends
 * nothing to Meta. A date older than 7 days turns it on and locks it, because
 * the server refuses to send such a sale; for a recent date it is off and his
 * to turn on. The words are lib/sale-words.
 *
 * Pipeline shows this same control in her details when she has a sheet row and
 * no sale yet (`callFacts` off when there was no call to describe).
 *
 * A booking with no Leads row (`ask.row` null) has no row to write a sale on:
 * the note is shown and no amount fields. A row is never guessed by name.
 * `note` is a line under the title, for a call nobody has marked yet.
 *
 * One sale is marked in one place (lib/sale-place): a row with no quiz behind
 * it (`ask.noQuizRow`) gets the same note and no amount fields, under a title
 * that is not a question. `reasonShown`: the card's own line above already
 * says the note, so it is not said twice.
 */
type RowAsk = PaidAsk & { row: number };
const hasRow = (ask: PaidAsk): ask is RowAsk => typeof ask.row === "number";

export function PaidControl({ t, ask, hooks, nowMs, callFacts = true, note, reasonShown = false }: { t: Tokens; ask: PaidAsk; hooks: CardHooks; nowMs: number; callFacts?: boolean; note?: string; reasonShown?: boolean }) {
  if (!hasRow(ask) || ask.noQuizRow) {
    return (
      <div>
        <div style={{ fontFamily: FONT.sans, fontSize: FS.md, fontWeight: 600, lineHeight: 1.4, color: t.ink1 }}>{NO_QUIZ_ROW_LABEL}</div>
        {reasonShown ? null : <Note t={t}>{CONFIRM_SALE_WORDS.noRow}</Note>}
      </div>
    );
  }
  return <PaidForm t={t} ask={ask} hooks={hooks} nowMs={nowMs} callFacts={callFacts} note={note} />;
}

function PaidForm({ t, ask, hooks, nowMs, callFacts, note }: { t: Tokens; ask: RowAsk; hooks: CardHooks; nowMs: number; callFacts: boolean; note?: string }) {
  const once = useOnce();
  const todayValue = toDateInputValue(new Date(nowMs));
  const [payDate, setPayDate] = useState(todayValue);
  const [saving, setSaving] = useState(false);
  const [dm, setDm] = useState<"" | "yes" | "no">("");
  const [dmBusy, setDmBusy] = useState(false);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(false);
  const when = paymentDateStatus(payDate, nowMs);
  // Older than 7 days: on, and locked. Otherwise his choice.
  const recordOnly = when.stale || tick;
  const dmAnswer = dm || (ask.dmPresent ?? "").trim().toLowerCase();
  const amounts = ask.pitched > 0 ? [ask.pitched] : [15000, 20000, 25000, 30000, 40000];

  const markClosed = (amount: number, collected?: number) =>
    once("paid", async () => {
      if (!payDate.trim()) {
        setErr(SALE_WORDS.dateRequired);
        return;
      }
      if (!when.valid || when.ms === null) {
        setErr(when.future ? "That payment date is in the future." : "That payment date is not a real date.");
        return;
      }
      setSaving(true);
      setErr("");
      try {
        const r = await post(hooks.adminKey, "/api/admin/mark", markRequestBody(ask.row, ask, {
          field: "closed", value: String(amount),
          paidAt: new Date(when.ms).toISOString(),
          ...(collected ? { collected } : {}),
          ...(recordOnly ? { recordOnly: true } : {}),
        }));
        const body = (await r.json().catch(() => ({}))) as { error?: string; meta?: { status?: string } };
        // Refused: nothing was saved. Say why in his words, not as a status code.
        if (!r.ok) throw new Error(saleRefusalText(body.error) || `HTTP ${r.status}`);
        // The server says what happened to the sale: saved only, or saved and sent.
        const said = saleSavedText(body.meta?.status);
        if (said) hooks.onNotice?.(said);
        hooks.onChanged();
      } catch (e) {
        setErr(message(e));
      } finally {
        setSaving(false);
      }
    });

  const markDm = (present: "yes" | "no") =>
    once("dm", async () => {
      setDmBusy(true);
      setDm(present);
      try {
        const r = await post(hooks.adminKey, "/api/admin/mark", markRequestBody(ask.row, ask, { field: "dmPresent", value: present }));
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(saleRefusalText(body.error) || `HTTP ${r.status}`);
        }
      } catch (e) {
        // Put the answer back rather than leaving a tap that looks saved and is not.
        setDm("");
        setErr(message(e));
      } finally {
        setDmBusy(false);
      }
    });

  return (
    <div>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1 }}>Did she pay?</div>
      {note ? <Note t={t}>{note}</Note> : null}
      {callFacts ? (
        <div style={{ fontFamily: FONT.sans, fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, marginTop: 6 }}>
          {ask.pitched > 0 ? `Pitched ${inr(ask.pitched)}` : "No price captured"}
          {" · "}
          {ask.daysSince === 0 ? "today" : `${ask.daysSince}d ago`}
        </div>
      ) : null}
      {ask.objection ? <div style={{ fontFamily: FONT.sans, fontSize: FS.sm, lineHeight: 1.5, color: t.amber, marginTop: 6 }}>{ask.objection.slice(0, 70)}</div> : null}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14 }}>
        <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, color: t.ink2 }}>Paid on</span>
        <input type="date" value={payDate} max={todayValue} onChange={(e) => setPayDate(e.target.value)}
          style={{ boxSizing: "border-box", minHeight: 40, background: t.card, color: t.ink1, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell, padding: "0 12px", fontSize: FS.base, fontFamily: FONT.mono }} />
      </div>
      <RecordOnlyTick t={t} locked={when.stale} on={recordOnly} onChange={setTick} />
      {callFacts ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          <span style={{ fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, color: t.ink2, marginRight: 4 }}>Decision-maker on the call?</span>
          {(["yes", "no"] as const).map((v) => (
            <Button key={v} t={t} variant={dmAnswer === v ? "primary" : "secondary"} size="sm" disabled={dmBusy} onClick={() => void markDm(v)}>
              {v === "yes" ? "Yes" : "No"}
            </Button>
          ))}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
        {amounts.map((amt) => (
          <Button key={amt} t={t} variant={amounts.length === 1 ? "primary" : "secondary"} busy={saving} onClick={() => void markClosed(amt)}>
            Paid {inr(amt)}
          </Button>
        ))}
        <Button t={t} variant="quiet" disabled={saving}
          onClick={() => {
            const v = window.prompt(`${SALE_WORDS.amountLabel}\n${SALE_WORDS.amountHelp}`, ask.pitched ? String(ask.pitched) : "");
            if (!v) return;
            const total = Number(v.replace(/[^\d]/g, ""));
            if (!total) return;
            const c = window.prompt(`Received now (₹). Leave as ${total} if paid in full`, String(total));
            const got = Number(String(c ?? total).replace(/[^\d]/g, "")) || total;
            void markClosed(total, got);
          }}>
          Part payment…
        </Button>
      </div>
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── Today: Done and Skip ────────────────────────────────────────────────────

/**
 * The in-sight row under her actions. On Today (`hooks.desk`) with an item on
 * her card, it starts with Done and Skip: a press posts the mark to
 * /api/admin/journey-mark, then tells the screen and reloads the feed. Then
 * `children` (her WhatsApp chat), and under the row any failure.
 */
function DeskRow({ t, card, hooks, children }: { t: Tokens; card: ClientCard; hooks: CardHooks; children?: React.ReactNode }) {
  const once = useOnce();
  const [busy, setBusy] = useState<"" | "done" | "skip">("");
  const [err, setErr] = useState("");
  const canMark = !!hooks.desk && !!card.itemKey && !!card.phone;
  const mark = (how: "done" | "skip") =>
    once("desk", async () => {
      setBusy(how);
      setErr("");
      try {
        const r = await post(hooks.adminKey, "/api/admin/journey-mark", { phone: card.phone, kind: how === "done" ? "desk_done" : "desk_skip", item: card.itemKey });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        hooks.onCleared?.(card, how);
        hooks.onChanged();
      } catch {
        setErr("Could not save. Try again.");
      } finally {
        setBusy("");
      }
    });
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {canMark ? (
          <>
            <Button t={t} variant="secondary" size="sm" busy={busy === "done"} disabled={busy === "skip"} onClick={() => void mark("done")} ariaLabel={`Done, ${card.name || "her"}`}>
              Done
            </Button>
            <Button t={t} variant="quiet" size="sm" busy={busy === "skip"} disabled={busy === "done"} onClick={() => void mark("skip")} ariaLabel={`Skip, ${card.name || "her"}`}>
              Skip
            </Button>
          </>
        ) : null}
        {children}
      </div>
      {err ? <Note t={t} tone="bad">{err}</Note> : null}
    </div>
  );
}

// ── The card ────────────────────────────────────────────────────────────────

function ActionView({ t, card, action, hooks, tools, nowMs, role }: {
  t: Tokens; card: ClientCard; action: CardAction; hooks: CardHooks; tools: DriveTools; nowMs: number; role: "primary" | "secondary";
}): JSX.Element | null {
  const full = role === "primary";
  const variant: ButtonVariant = role === "primary" ? (action.danger ? "danger" : "primary") : "secondary";
  switch (action.kind) {
    case "message":
      return <SendAction t={t} card={card} action={action} hooks={hooks} variant={variant} full={full} primary={role === "primary"} />;
    case "notes":
      return (
        <Button t={t} variant={variant} fullWidth={full} busy={tools.busy.notes} onClick={() => void tools.openNotes()}>
          {tools.busy.notes ? "Opening her notes…" : action.label}
        </Button>
      );
    case "summary":
      return <SummaryAction t={t} action={action} tools={tools} full={full} />;
    case "precall":
      return <PrecallTools t={t} name={card.name} phone={card.phone} when={card.callAt} apiKey={hooks.adminKey} mediaId={card.report?.mediaId} question={card.answers?.pattern} />;
    case "thanks":
      return <ThanksAction t={t} card={card} action={action} hooks={hooks} variant={variant} full={full} />;
    case "onboard":
      return <OnboardAction t={t} card={card} action={action} hooks={hooks} variant={variant} full={full} />;
    case "link":
      return (
        <Button t={t} variant={variant} fullWidth={full} href={action.href}>
          {action.label}
        </Button>
      );
    case "mark_call":
      return card.bookingUid ? <MarkCallControl t={t} card={card} hooks={hooks} /> : null;
    case "waiting_nudge":
      return card.bookingUid ? <WaitingNudgeAction t={t} card={card} action={action} hooks={hooks} variant={variant} full={full} /> : null;
    case "paid":
      // A call nobody has marked has no price and no decision-maker answer yet.
      // As the second button its reason is not the card's line, so it is said here.
      return card.paidAsk ? (
        <PaidControl t={t} ask={card.paidAsk} hooks={hooks} nowMs={nowMs} callFacts={!card.paidAsk.unmarked}
          note={card.paidAsk.unmarked && role === "secondary" ? action.reason : undefined}
          reasonShown={role === "primary"} />
      ) : null;
    default:
      return null;
  }
}

/** The countdown is the screen's clock, not the feed's: it keeps moving between reloads. */
function pillOf(card: ClientCard, tools: DriveTools, nowMs: number): { tone: ClientCard["status"]["tone"]; label: string } {
  if (card.status.tone === "failed") return card.status;
  if (tools.summary?.phase === "ready" && tools.summary.sentAt) return { tone: "ok", label: "Summary sent" };
  const due = Date.parse(card.summaryDue?.at ?? "");
  if (Number.isFinite(due)) {
    return nowMs > due
      ? { tone: "attention", label: `Summary overdue ${span(nowMs - due)}` }
      : { tone: "progress", label: `Summary due in ${span(due - nowMs)}` };
  }
  return card.status;
}

export default function JourneyCard({ t, ink, card, hooks, nowMs, missedMost, children }: Props) {
  const tools = useDriveTools({
    adminKey: hooks.adminKey,
    ink,
    name: card.name,
    phone: card.phone,
    // Her call's time dates the Doc and the PDF: a Doc opened from a row the
    // day after her call used to be filed under the day of the tap.
    notesWhen: card.callAt || undefined,
    summaryWhen: card.callAt,
    onBridgeResult: hooks.onBridgeResult,
  });
  const p = card.primary;
  const pill = pillOf(card, tools, nowMs);
  const danger = !!p?.danger && !(tools.summary?.phase === "ready" && tools.summary.sentAt);
  const start = Date.parse(card.callAt);
  const callToday = card.stage === "booked" && sameIstDay(start, nowMs);
  const beforeCall = card.stage === "booked" && Number.isFinite(start) && nowMs < start;
  const hasJob = (kind: CardAction["kind"]) => p?.kind === kind || card.secondary.some((a) => a.kind === kind);
  const postCall = ["attended", "pitched", "lost", "won", "unknown"].includes(card.stage) && !!card.callAt;
  const showNotes = !!card.callAt && !!card.phone && !hasJob("notes");
  const showSummary = postCall && card.phone.length === 10 && !hasJob("summary");
  // OPS-03 (lib/card-more): her next thing, and what sits on the Confirm,
  // Report, Call and Paid steps, stay in sight. The rest waits under "More".
  const [more, setMore] = useState(false);
  const tucked = splitForMore(card.secondary);
  const hasMore = tucked.more.length > 0 || !!card.phone || showNotes || showSummary;
  // The call fee (lib/fee-desk). A woman whose coming call is already covered needs no free pass.
  const feeCovers = (card.fee?.kind === "paid" || card.fee?.kind === "waived") && nowMs < start;
  const deskRow = (!!hooks.desk && !!card.itemKey && !!card.phone) || !!card.wa;

  return (
    <article
      style={{
        background: t.card,
        border: `1px solid ${danger ? t.clay : t.hairline}`,
        borderRadius: RADIUS.card,
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`,
        padding: "22px 24px 16px",
        fontFamily: FONT.sans,
        lineHeight: 1.5,
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: "12px 16px" }}>
        {/* Her name keeps the row; on a narrow screen the status and report button drop below it. */}
        <div style={{ minWidth: 0, flex: "1 1 220px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", minWidth: 0 }}>
            <div style={{ minWidth: 0, maxWidth: "100%", fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {card.name || "(no name)"}
            </div>
            <ScoreChip t={t} score={card.score} band={card.lead?.band} parts={card.lead?.parts} />
          </div>
          {/* Her question, until her call is over. */}
          {postCall ? null : <StartWithQuestion stored={card.answers?.pattern} />}
          <div style={{ fontSize: FS.sm, color: t.ink2, marginTop: 4, lineHeight: 1.5 }}>{card.context}</div>
          {/* Her money answer from the quiz, in her words (owner, 28-Dec-2026). */}
          {card.answers?.budget ? <div style={{ fontSize: FS.sm, color: t.ink2, lineHeight: 1.5 }}>Can invest: {card.answers.budget}</div> : null}
          {beforeCall ? <CallPrep t={t} card={card} /> : null}
        </div>
        <div style={{ flex: "none", paddingTop: 2, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
          <StatusPill t={t} tone={pill.tone} title={card.stageLabel}>
            {pill.label}
          </StatusPill>
          <ReportButton t={t} adminKey={hooks.adminKey} name={card.name} report={card.report} reportPending={card.reportPending} />
        </div>
      </div>

      <div style={{ marginTop: 14 }}>
        <JourneySteps t={t} steps={card.steps} compact ariaLabel={`${card.name || "Her"} journey`} />
      </div>

      {card.badge || card.ideal ? (
        <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {/* Ideal client (lib/ideal-client-stamp): budget, urgency and the
              decision all fit. The booking to reach first. */}
          {card.ideal ? (
            <StatusPill t={t} tone="ok" title="Can invest, starts now, and decides or brings the person who does">
              Ideal client
            </StatusPill>
          ) : null}
          {card.badge ? (
            <StatusPill t={t} tone={card.badge.tone === "warn" ? "attention" : "ok"}>
              {card.badge.label}
            </StatusPill>
          ) : null}
        </div>
      ) : null}

      <div
        style={{
          marginTop: 14,
          fontSize: FS.base,
          lineHeight: 1.5,
          color: danger ? t.clay : t.ink1,
          ...(danger ? { background: t.clayTint, borderRadius: RADIUS.cell, padding: "10px 14px", fontWeight: 500 } : {}),
        }}
      >
        {card.reason}
      </div>

      {p ? (
        // Full width on a phone; on a desk-wide card a 1,100px button is a banner, not a button.
        <div style={{ marginTop: 16, maxWidth: 480 }}>
          {/* Keyed by the action, so a reload that moves her on gets a fresh button, not the last one's "Sent". */}
          <ActionView key={`${p.id}:${p.label}`} t={t} card={card} action={p} hooks={hooks} tools={tools} nowMs={nowMs} role="primary" />
          {p.note ? <Note t={t} tone="warn">{p.note}</Note> : null}
        </div>
      ) : null}

      {tucked.shown.length ? (
        <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 10 }}>
          {tucked.shown.map((a) => (
            <ActionView key={`${a.id}:${a.label}`} t={t} card={card} action={a} hooks={hooks} tools={tools} nowMs={nowMs} role="secondary" />
          ))}
        </div>
      ) : null}

      {/* The call is over and used her fee: when he was the one who missed it, she keeps the fee. */}
      {card.fee?.missedOrderId ? (
        <div style={{ marginTop: 12 }}>
          <FeeTap t={t} label="I missed this call" body={{ action: "he_missed", orderId: card.fee.missedOrderId }} name={card.name} hooks={hooks} variant="secondary" />
        </div>
      ) : null}

      {/* Her pre-call PDF is his to make on any booked card before the call;
          when it is the next thing to do it already sits in the primary slot. */}
      {beforeCall && p?.kind !== "precall" && card.phone ? (
        <div style={{ marginTop: 12 }}>
          <PrecallTools t={t} name={card.name} phone={card.phone} when={card.callAt} apiKey={hooks.adminKey} mediaId={card.report?.mediaId} question={card.answers?.pattern} />
        </div>
      ) : null}

      {/* Her ThyroWell invite: its own button, only once a programme sale is
          recorded, and never part of "Did she pay?". Nothing renders until
          THYROWELL_INVITE is switched on (./ThyroWellInvite). */}
      {saleRecorded(card) && card.phone ? (
        <ThyroWellInvite t={t} adminKey={hooks.adminKey} phone={card.phone} email={card.email} nowMs={nowMs} />
      ) : null}

      <DriveStatus tools={tools} t={t} ink={ink} name={card.name} phone={card.phone} inlineSend={!hasJob("summary")} />

      {/* In sight: Done and Skip on Today, then her WhatsApp chat. */}
      {deskRow ? (
        <DeskRow t={t} card={card} hooks={hooks}>
          {card.wa ? (
            <Button t={t} variant="quiet" size="sm" href={card.wa} target="_blank" ariaLabel={`WhatsApp ${card.name || "her"}`}>
              WhatsApp chat
            </Button>
          ) : null}
        </DeskRow>
      ) : null}

      {/* In sight: the one control that opens the rest. Her report is at the top. */}
      {hasMore ? (
        <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, marginLeft: -6 }}>
          {hasMore ? (
            <Button t={t} variant="quiet" size="sm" ariaExpanded={more} onClick={() => setMore((m) => !m)}>
              {MORE_WORD}
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Under "More". Shut, these are hidden, not unmounted: a send in flight
          keeps its own guard against a second tap, and a "Sent" stays said. */}
      {tucked.more.length ? (
        <div style={{ marginTop: 10, display: more ? "flex" : "none", flexWrap: "wrap", gap: 10 }}>
          {tucked.more.map((a) => (
            <ActionView key={`${a.id}:${a.label}`} t={t} card={card} action={a} hooks={hooks} tools={tools} nowMs={nowMs} role="secondary" />
          ))}
        </div>
      ) : null}

      {/* Quiet links, under "More": everything that is not the next thing. */}
      <div style={{ marginTop: 8, display: more ? "flex" : "none", flexWrap: "wrap", alignItems: "center", gap: 4, marginLeft: -6 }}>
        {card.phone ? (
          <Button t={t} variant="quiet" size="sm" busy={tools.busy.drive} title="Open her folder in Google Drive" onClick={() => void tools.openFolder()}>
            Drive
          </Button>
        ) : null}
        {showNotes ? (
          <Button t={t} variant="quiet" size="sm" busy={tools.busy.notes} title="Open her call-notes Doc" onClick={() => void tools.openNotes()}>
            Notes
          </Button>
        ) : null}
        {showSummary ? (
          <Button t={t} variant="quiet" size="sm" busy={tools.busy.summary} title="Make her summary PDF again" onClick={() => void tools.makeSummary()}>
            Summary
          </Button>
        ) : null}
        {card.leadId && !feeCovers ? (
          <FeeTap t={t} label="Let her book without the fee" body={{ action: "waive", leadId: card.leadId }} name={card.name} hooks={hooks} variant="quiet" />
        ) : null}
      </div>

      {/* Before the call, not after it: the checks missed most often. */}
      {callToday && missedMost?.length ? (
        <div style={{ marginTop: 14, padding: "12px 16px", background: t.amberTint, borderRadius: RADIUS.cell, fontSize: FS.base, lineHeight: 1.5 }}>
          <div style={{ color: t.amber, fontSize: FS.sm, fontWeight: 600, marginBottom: 4 }}>On this call, don&rsquo;t miss:</div>
          {missedMost.slice(0, 3).map((ck, i) => (
            <div key={ck.key} style={{ color: t.ink1 }}>
              {i + 1}. {ck.label}
            </div>
          ))}
        </div>
      ) : null}
      {card.badge?.prompt ? (
        <div style={{ marginTop: 14, padding: "12px 16px", background: t.amberTint, borderRadius: RADIUS.cell, fontSize: FS.sm, fontWeight: 500, lineHeight: 1.5, color: t.amber }}>{card.badge.prompt}</div>
      ) : null}

      {children}
    </article>
  );
}

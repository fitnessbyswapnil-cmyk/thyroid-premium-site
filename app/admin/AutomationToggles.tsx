"use client";

/**
 * The automation switches: a compact block on Today, one row per switch in
 * lib/automation-flags.
 *
 * Every switch starts off, and the screen never guesses: a switch that could
 * not be read says so instead of showing "off". Three kinds of row:
 *  - a real switch (thank_you_auto, books_offer, quiz_start_server);
 *  - an approval: the fact that Meta approved a drafted template, which the
 *    code cannot see. Shown read-only as "Draft, not submitted to Meta" until
 *    he confirms, in two taps, that WhatsApp Manager shows it approved;
 *  - reserved: kept out of view. Follow-ups and onboarding are replaced by the
 *    followups_auto and onboarding_auto modes below; band_routing has no
 *    booking step reading it yet. Their rows stay in ROWS so every FlagKey
 *    still has one.
 *
 * ROWS is keyed by FlagKey, so a switch added to lib/automation-flags without
 * a row here fails the type check rather than quietly not appearing.
 *
 * Below them, the modes in lib/send-modes, each off / only me / on: first the
 * messages to HIS OWN WhatsApp, with a line saying whether his alert number is
 * set (never the number), then the messages to a booked lead (rows marked
 * to: "lead"), which start at "Only me". MODE_ROWS is keyed by ModeKey for the
 * same reason.
 *
 * Imports only TYPES from lib/automation-flags and lib/send-modes: those
 * modules reach the D1 binding, which must never be bundled for the browser.
 *
 * Above the rows sits a read-only block, "Message switches (set in
 * Cloudflare)": the mode of WA_TEMPLATES_V3 and PRECALL_STORY_AUTOSEND, which
 * are Worker secrets and cannot be changed or looked up from here. The route
 * sends mode words only; the sentences are lib/env-switch-lines (pure, types
 * only from lib/env-switches for the same bundling reason). A line is red
 * until its switch reads ON.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FlagKey, Flags } from "@/lib/automation-flags";
import type { ModeKey, Modes, SendMode } from "@/lib/send-modes";
import type { EnvSwitchStatus } from "@/lib/env-switches";
import { ENV_SWITCHES_TITLE, envSwitchLines } from "@/lib/env-switch-lines";
import { readAdminKey } from "./adminKey";
import { DARK, FONT, FS, RADIUS, type Tokens } from "./tokens";

/** `until`: what happens before an approval, said in its confirm step. Left out: sends fall back to his phone. */
type Row = { kind: "switch" | "approval" | "later"; label: string; help: string; template?: string; until?: string };

/** `choices` are the modes that mean something for this message, in order. `to` "lead": it reaches a booked lead, not his own number. */
type ModeRow = { label: string; help: string; choices: readonly SendMode[]; to?: "lead" };

const MODE_ROWS: Record<ModeKey, ModeRow> = {
  owner_alerts: {
    label: "Owner alerts",
    help: "A short WhatsApp to your own number when a booked lead writes, an ideal client books, a call is cancelled or moved, or a call still needs marking. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
  },
  nightly_summary: {
    label: "Nightly summary",
    help: "One WhatsApp to your own number each night, at about 9:30 pm, with the day's numbers.",
    choices: ["off", "on"],
  },
  confirm_text: {
    label: "Reply to the booked-page message",
    help: "When she sends the ready-typed message from the booked page's Confirm on WhatsApp button, she gets the same reply as a Confirm my call tap. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  partner_ask: {
    label: "Ask if her partner will join",
    help: "After her first confirm reply, a woman who decides with someone at home is asked once whether they will join the last 15 minutes. Her answer shows on the Today badge. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  morning_of: {
    label: "Morning-of message",
    help: "Between 8:30 and 10 am on the day of her call, one message with her slot time and a Confirm my call button. Not sent for a booking made in the last 6 hours. Needs the template call_morning_of_v1 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  starting_10m: {
    label: "10 minutes before",
    help: "About 10 minutes before her call, one message with the Google Meet link. Needs the template call_starting_10m_v1 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  waiting_nudge: {
    label: "She has not joined",
    help: "Your tap on Today, in the first 30 minutes of her call, sends her one message with the Meet link and two buttons. Her tap comes back to you as an alert. Needs the template call_waiting_v1 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  noshow_rebook: {
    label: "No-show rebook",
    help: "Two to 24 hours after a call, between 9 am and 9 pm: when you marked it as not joined, or when Fathom is working and has no sign she attended. Marking the call as joined before then cancels it. Needs the three show-up templates approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  blocker_map: {
    label: "Blocker Map before the call",
    help: "Before her call, one message with the private link to her Blocker Map. Outside her 24-hour window it needs the template precall_map_ready_v1 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  roadmap: {
    label: "Roadmap after the call",
    help: "After a held call with no payment, one message with her roadmap and the payment link for the price you said. Outside her window it needs roadmap_ready_v1 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  followups_auto: {
    label: "Follow-ups by themselves",
    help: "Day 1, 3 and 7 after the roadmap, the follow-up with the same payment link goes by itself. Stops on payment, STOP or a no. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  confirm_reminder_auto: {
    label: "Confirm reminder by itself",
    help: "A booking two hours old and not confirmed, with the call more than 6 hours away, gets the confirm reminder once. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  sale_auto_record: {
    label: "Record a sale by itself",
    help: "A payment that matches exactly one lead at one of your prices is recorded as a sale, as your Paid tap does. Anything unclear still waits for you. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  onboarding_auto: {
    label: "Onboarding by itself",
    help: "After a recorded sale, her onboarding letter and the ThyroWell invite go without your tap. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
  result_reply: {
    label: "Reply to the result buttons",
    help: "When she taps Book my call or I have a question under her quiz result, she gets one line back: the link to pick her time, or that you will reply yourself. Needs the template assessment_result_v3 approved. Only me: just for your own test bookings.",
    choices: ["off", "owner", "on"],
    to: "lead",
  },
};

const MODE_ORDER = Object.keys(MODE_ROWS) as ModeKey[];
const OWN_MODES = MODE_ORDER.filter((k) => MODE_ROWS[k].to !== "lead");
const LEAD_MODES = MODE_ORDER.filter((k) => MODE_ROWS[k].to === "lead");
const MODE_WORD: Record<SendMode, string> = { off: "Off", owner: "Only me", on: "On" };

const ROWS: Record<FlagKey, Row> = {
  thank_you_auto: {
    kind: "switch",
    label: "Thank her automatically",
    help: "When you mark a call attended, or Fathom hears her on it, the thank-you goes by itself. Off: you send it from Today.",
  },
  thank_you_template_approved: {
    kind: "approval",
    label: "Thank-you template",
    help: "Lets the thank-you reach her after her 24-hour window shuts. Until then, you send it from your phone.",
    template: "call_thank_you_v1",
  },
  followup_templates_approved: {
    kind: "approval",
    label: "Follow-up templates",
    help: "Lets your day 1, 3 and 7 follow-ups go from the business number after her window shuts. Each is still your tap.",
    template: "followup_day1_v1, followup_day3_v1 and followup_day7_v1",
  },
  confirm_reminder_template_approved: {
    kind: "approval",
    label: "Confirm-your-call template",
    help: "Lets the reminder asking her to reply YES go from the business number after her window shuts.",
    template: "confirm_reminder_v1",
  },
  precall_map_template_approved: {
    kind: "approval",
    label: "Blocker Map template",
    help: "Lets the Blocker Map link reach her after her 24-hour window shuts.",
    template: "precall_map_ready_v1",
  },
  roadmap_template_approved: {
    kind: "approval",
    label: "Roadmap template",
    help: "Lets the roadmap link reach her after her 24-hour window shuts.",
    template: "roadmap_ready_v1",
  },
  show_up_templates_approved: {
    kind: "approval",
    label: "Show-up templates",
    help: "Meta has approved the morning-of, 10-minutes-before and no-show rebook templates.",
    template: "call_morning_of_v1, call_starting_10m_v1 and noshow_rebook_v1",
  },
  result_buttons_template_approved: {
    kind: "approval",
    label: "Result with buttons",
    help: "Lets her quiz result go with the Book my call and I have a question buttons.",
    template: "assessment_result_v3",
  },
  call_nudge_templates_approved: {
    kind: "approval",
    label: "Booking reminder templates",
    help: "Lets the two reminders go to a woman who finished the quiz and did not book: the next day, and once more between day 3 and day 10. A woman who paid the call fee never gets them. Off: neither goes. When you turn it on, women from the last 10 days who have not booked get theirs.",
    template: "call_nudge_day1_v1 and call_nudge_day3_v1",
    until: "Until it is, neither reminder goes.",
  },
  cancel_page_template_approved: {
    kind: "approval",
    label: "Cancel message with our own page",
    help: "Her Pick a new time button opens your own booking page instead of Cal.com.",
    template: "booking_cancelled_v3",
    until: "Until it is, the cancel message goes as it does today.",
  },
  fee_received_template_approved: {
    kind: "approval",
    label: "Call fee received",
    help: "Lets the message go to a woman who paid the call fee and did not pick a time: 10 minutes after the payment, and once more the next morning at 10.",
    template: "call_fee_received_v1",
    until: "Until it is, this message does not go.",
  },
  books_offer: {
    kind: "switch",
    label: "4 books with the call fee",
    help: "Shows the 4 books on the payment page and after payment, once all 4 PDF files are on the site. Off: no page shows them, also not to women who have paid.",
  },
  quiz_start_server: {
    kind: "switch",
    label: "QuizStart server copy",
    help: "Sends Meta a second copy of each quiz start from the server, with the same id. Turn it on only after the GTM change for tag 210 is published. In any other order a start is counted twice.",
  },
  followups_enabled: { kind: "later", label: "Automatic follow-ups", help: "Follow-ups stay one tap each, sent by you." },
  onboarding_enabled: { kind: "later", label: "Onboarding messages", help: "Onboarding stays a button you press." },
  band_routing: { kind: "later", label: "Call length by lead band", help: "Hot leads book the 60-minute call, Warm and Cool leads the 15-minute call. Off: everyone books 60 minutes." },
};

const ORDER = (Object.keys(ROWS) as FlagKey[]).filter((k) => ROWS[k].kind !== "later");

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AutomationToggles(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  // Text on a teal fill, flipped with the theme as Today does. Tokens is LIGHT's literal type, so compare as strings.
  const onAccent = String(t.paper) === DARK.paper ? t.paper : t.onAction;
  const [flags, setFlags] = useState<Flags | null>(null);
  const [switches, setSwitches] = useState<EnvSwitchStatus | null>(null);
  const [stored, setStored] = useState(true);
  const [note, setNote] = useState("");
  // How many entries the two owner-test settings hold. Counts only, from the server.
  const [ownerTestList, setOwnerTestList] = useState<{ emails: number; phones: number } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [modes, setModes] = useState<Modes | null>(null);
  const [alertPhone, setAlertPhone] = useState<"set" | "unset" | null>(null);
  const [busy, setBusy] = useState<FlagKey | ModeKey | null>(null);
  const [confirming, setConfirming] = useState<FlagKey | null>(null);
  const [rowError, setRowError] = useState<Partial<Record<FlagKey | ModeKey, string>>>({});
  const inFlight = useRef(false);

  // Read at the moment of the request: the key can be entered after mount.
  const key = useCallback(() => p.apiKey ?? readAdminKey(), [p.apiKey]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const r = await fetch("/api/admin/automation", { headers: { "x-admin-key": key() }, cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as {
        flags?: Flags; stored?: boolean; hint?: string; error?: string; switches?: EnvSwitchStatus;
        ownerTestList?: { emails?: unknown; phones?: unknown };
        modes?: Modes; ownerAlertPhone?: "set" | "unset";
      };
      // Set before the check below: the modes do not depend on the D1 read.
      setSwitches(j.switches?.WA_TEMPLATES_V3 && j.switches?.PRECALL_STORY_AUTOSEND ? j.switches : null);
      if (!r.ok || !j.flags) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      setFlags(j.flags);
      setModes(j.modes ?? null);
      setAlertPhone(j.ownerAlertPhone ?? null);
      const list = j.ownerTestList;
      setOwnerTestList(
        list && typeof list.emails === "number" && typeof list.phones === "number"
          ? { emails: list.emails, phones: list.phones }
          : null,
      );
      setStored(j.stored !== false);
      setNote(j.stored === false ? j.hint ?? "" : "");
    } catch (e) {
      setFlags(null);
      setModes(null);
      setLoadError(message(e));
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = async (k: FlagKey, on: boolean) => {
    // One change at a time: a quick double tap must not send two opposite writes.
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(k);
    setRowError((prev) => ({ ...prev, [k]: "" }));
    try {
      const r = await fetch("/api/admin/automation", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": key() },
        body: JSON.stringify({ key: k, on }),
      });
      const j = (await r.json().catch(() => ({}))) as { flags?: Flags; modes?: Modes; hint?: string; error?: string };
      if (!r.ok || !j.flags) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      setFlags(j.flags);
      if (j.modes) setModes(j.modes);
      setConfirming(null);
    } catch (e) {
      setRowError((prev) => ({ ...prev, [k]: message(e) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const setModeTo = async (k: ModeKey, value: SendMode) => {
    // One change at a time, shared with the switches above.
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(k);
    setRowError((prev) => ({ ...prev, [k]: "" }));
    try {
      const r = await fetch("/api/admin/automation", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": key() },
        body: JSON.stringify({ mode: k, value }),
      });
      const j = (await r.json().catch(() => ({}))) as { flags?: Flags; modes?: Modes; hint?: string; error?: string };
      if (!r.ok || !j.modes) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      setModes(j.modes);
      if (j.flags) setFlags(j.flags);
    } catch (e) {
      setRowError((prev) => ({ ...prev, [k]: message(e) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const chip = (text: string, color: string, background: string): React.ReactNode => (
    <span style={{ display: "inline-block", padding: "4px 12px", borderRadius: RADIUS.chip, fontSize: FS.xs, fontWeight: 600,
      lineHeight: 1.4, color, background, border: `1px solid ${t.hairline}`, whiteSpace: "nowrap" }}>
      {text}
    </span>
  );

  const quiet = (label: string, onClick: () => void, disabled = false): React.ReactNode => (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ display: "inline-flex", alignItems: "center", minHeight: 40, background: "transparent", border: 0, padding: "0 2px",
        color: t.teal, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
        cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1, textDecoration: "underline", textUnderlineOffset: 3 }}>
      {label}
    </button>
  );

  const sw = (k: FlagKey, on: boolean, disabled: boolean): React.ReactNode => {
    const saving = busy === k;
    return (
      <button type="button" role="switch" aria-checked={on} aria-label={ROWS[k].label} aria-busy={saving}
        disabled={disabled || saving} onClick={() => void set(k, !on)}
        // A 52 x 44 target around a 44 x 26 track: big enough for a thumb.
        style={{ flex: "none", width: 52, height: 44, padding: 0, background: "transparent", border: 0,
          display: "inline-flex", alignItems: "center", justifyContent: "center",
          cursor: disabled ? "not-allowed" : saving ? "wait" : "pointer", opacity: disabled ? 0.45 : 1 }}>
        <span aria-hidden style={{ position: "relative", display: "block", width: 44, height: 26, borderRadius: RADIUS.chip,
          background: on ? t.teal : t.hairline, border: `1px solid ${on ? t.teal : t.ink3}`, boxSizing: "border-box",
          transition: "background-color .2s ease, border-color .2s ease" }}>
          <span style={{ position: "absolute", top: on ? 2 : 4, left: on ? 20 : 4, width: on ? 20 : 16, height: on ? 20 : 16,
            borderRadius: RADIUS.chip, background: on ? t.card : t.ink3,
            boxShadow: on ? `0 1px 3px ${t.shadow}` : "none",
            transition: "left .2s cubic-bezier(.23,1,.32,1), top .2s ease, width .2s ease, height .2s ease" }} />
        </span>
      </button>
    );
  };

  const control = (k: FlagKey): React.ReactNode => {
    const row = ROWS[k];
    const on = flags?.[k] === true;
    const saving = busy === k;
    if (row.kind === "approval" && !on) {
      return chip(saving ? "Saving…" : "Draft, not submitted to Meta", t.ink2, t.sunk);
    }
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: FS.sm, fontWeight: 600, color: saving ? t.ink2 : on ? (row.kind === "approval" ? t.won : t.teal) : t.ink2 }}>
          {saving ? "Saving…" : row.kind === "approval" ? "Approved in Meta" : on ? "On" : "Off"}
        </span>
        {sw(k, on, !stored)}
      </div>
    );
  };

  /** Off / Only me / On as one row of buttons; the chosen one is filled. */
  const modeControl = (k: ModeKey): React.ReactNode => {
    const row = MODE_ROWS[k];
    const current = modes?.[k] ?? "off";
    const saving = busy === k;
    return (
      <div role="radiogroup" aria-label={row.label} aria-busy={saving}
        style={{ display: "inline-flex", gap: 2, borderRadius: RADIUS.chip, border: `1px solid ${t.hairline}`, background: t.sunk, padding: 3,
          opacity: !stored ? 0.45 : 1 }}>
        {row.choices.map((m) => {
          const chosen = current === m;
          return (
            <button key={m} type="button" role="radio" aria-checked={chosen}
              disabled={!stored || busy !== null || chosen} onClick={() => void setModeTo(k, m)}
              style={{ minHeight: 40, minWidth: 52, padding: "0 16px", borderRadius: RADIUS.chip, border: 0,
                fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600,
                whiteSpace: "nowrap", background: chosen ? (m === "off" ? t.card : t.teal) : "transparent",
                color: chosen ? (m === "off" ? t.ink1 : onAccent) : t.ink2,
                boxShadow: chosen ? `0 1px 2px ${t.shadowSoft}, 0 4px 10px -6px ${t.shadow}` : "none",
                cursor: !stored ? "not-allowed" : saving ? "wait" : chosen ? "default" : "pointer" }}>
              {saving && chosen ? "Saving…" : MODE_WORD[m]}
            </button>
          );
        })}
      </div>
    );
  };

  const modeItem = (k: ModeKey): React.ReactNode => {
    const row = MODE_ROWS[k];
    return (
      <li key={k} style={{ borderTop: `1px solid ${t.hairline}`, padding: "16px 0" }}>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <div style={{ fontSize: FS.md, fontWeight: 500, lineHeight: 1.35, color: t.ink1 }}>{row.label}</div>
            <div style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, marginTop: 4 }}>{row.help}</div>
          </div>
          <div style={{ flex: "none" }}>{modeControl(k)}</div>
        </div>
        {rowError[k] && <div style={{ marginTop: 8, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{rowError[k]}</div>}
      </li>
    );
  };

  const modeHeading = (text: string, first: boolean): React.ReactNode => (
    <div style={{ marginTop: first ? 24 : 32, marginBottom: 4, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
      lineHeight: 1.3, color: t.ink1 }}>
      {text}
    </div>
  );

  return (
    <section aria-label="Automation" aria-busy={loading}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "24px 24px 20px",
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans, lineHeight: 1.5 }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1 }}>Automation</div>
      <div style={{ fontSize: FS.md, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        What the system may send on its own. Everything starts off.
      </div>

      {loading && !flags && <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>Reading the switches…</div>}
      {loadError && (
        <div style={{ marginTop: 16, padding: "12px 16px", borderRadius: RADIUS.cell, background: t.clayTint,
          fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          The switches could not be read ({loadError}). Nothing automatic is sent while they cannot be read.{" "}
          {quiet("Try again", () => void load(), loading)}
        </div>
      )}
      {note && (
        <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: RADIUS.cell, background: t.amberTint,
          fontSize: FS.sm, lineHeight: 1.5, color: t.amber }}>{note}</div>
      )}

      {switches && (
        <div role="group" aria-label={ENV_SWITCHES_TITLE}
          style={{ marginTop: 16, padding: "14px 16px", borderRadius: RADIUS.cell, background: t.sunk }}>
          <div style={{ fontSize: FS.sm, fontWeight: 600, color: t.ink2 }}>{ENV_SWITCHES_TITLE}</div>
          {envSwitchLines(switches).map((line) => (
            <div key={line.key} style={{ marginTop: 6, fontSize: FS.base, lineHeight: 1.5, color: line.alert ? t.clay : t.ink1 }}>
              {line.text}
            </div>
          ))}
        </div>
      )}

      {flags && (
        <ul style={{ listStyle: "none", margin: "16px 0 0", padding: 0 }}>
          {ORDER.map((k) => {
            const row = ROWS[k];
            const askApproval = row.kind === "approval" && flags[k] !== true;
            return (
              <li key={k} style={{ borderTop: `1px solid ${t.hairline}`, padding: "16px 0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: FS.md, fontWeight: 500, lineHeight: 1.35, color: t.ink1 }}>{row.label}</div>
                    <div style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, marginTop: 4 }}>{row.help}</div>
                  </div>
                  <div style={{ flex: "none" }}>{control(k)}</div>
                </div>
                {askApproval && stored && confirming !== k &&
                  quiet("Meta approved it", () => { setConfirming(k); setRowError((prev) => ({ ...prev, [k]: "" })); }, busy !== null)}
                {askApproval && confirming === k && (
                  <div style={{ marginTop: 12, padding: 16, borderRadius: RADIUS.cell, background: t.sunk }}>
                    <div style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>
                      Turn this on only once WhatsApp Manager shows <span style={{ fontWeight: 600 }}>{row.template}</span> as
                      Approved. {row.until ?? "Until it is, sends fall back to your phone."}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                      <button type="button" className="desk-lift" onClick={() => void set(k, true)} disabled={busy !== null} aria-busy={busy === k}
                        style={{ minHeight: 40, background: t.action, color: t.onAction, border: 0, borderRadius: RADIUS.chip, padding: "0 18px",
                          boxShadow: `0 6px 16px -8px ${t.shadow}`, fontFamily: FONT.sans,
                          fontSize: FS.sm, fontWeight: 600, cursor: busy ? "wait" : "pointer", opacity: busy && busy !== k ? 0.5 : 1 }}>
                        {busy === k ? "Saving…" : "Yes, it is approved"}
                      </button>
                      <button type="button" className="desk-lift" onClick={() => setConfirming(null)} disabled={busy === k}
                        style={{ minHeight: 40, background: t.card, color: t.ink1, border: `1px solid ${t.ink3}`, borderRadius: RADIUS.chip,
                          padding: "0 18px", fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600, cursor: "pointer" }}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {rowError[k] && <div style={{ marginTop: 8, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{rowError[k]}</div>}
              </li>
            );
          })}
        </ul>
      )}

      {flags && modes && (
        <>
          {modeHeading("To your own WhatsApp", true)}
          <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>{OWN_MODES.map(modeItem)}</ul>
          {alertPhone && (
            <div style={{ borderTop: `1px solid ${t.hairline}`, paddingTop: 12, fontSize: FS.sm, lineHeight: 1.5,
              color: alertPhone === "set" ? t.ink2 : t.amber }}>
              {alertPhone === "set"
                ? "Your alert number: set."
                : "Your alert number is not set yet (OWNER_ALERT_PHONE), so none of these can send."}
            </div>
          )}
          {LEAD_MODES.length > 0 && (
            <>
              {modeHeading("Messages to a booked lead", false)}
              <div style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, marginTop: 4 }}>
                These start on Only me: nothing goes to a lead until you choose On.
              </div>
              <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>{LEAD_MODES.map(modeItem)}</ul>
            </>
          )}
        </>
      )}

      {ownerTestList && (
        <div style={{ borderTop: `1px solid ${t.hairline}`, marginTop: flags ? 0 : 16, paddingTop: 14, fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
          Owner test list: {ownerTestList.emails} emails, {ownerTestList.phones} phones
        </div>
      )}
    </section>
  );
}

export default AutomationToggles;

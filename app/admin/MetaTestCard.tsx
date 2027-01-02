"use client";

/**
 * The code from Meta's Test Events page, pasted on the desk.
 *
 * A saved code works for 24 hours; his own server events carry it and show on
 * that page. Use for 24 hours saves the code, Stop removes it. When its time
 * passes while this card is open, the card shows it as ended by itself.
 *
 * Below it, his last test events from the ledger: the event's name, its time
 * and whether it was sent. Nothing about a person or a booking is drawn.
 *
 * Imports only TYPES from lib/meta-test-code: that module reaches the D1
 * binding, which must never be bundled for the browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MetaTestCode, TestEventLine } from "@/lib/meta-test-code";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";

/** `events` null: the list could not be read. */
type Status = { active: MetaTestCode | null; stored: boolean; hint?: string; events: TestEventLine[] | null };
type Reply = Partial<Status> & { error?: string };
type Action = "load" | "save" | "stop";

const SHOWN = 5;
/** Said when the server gives no hint of its own. */
const WENT_WRONG: Record<Action, string> = {
  load: "The test code could not be read",
  save: "The code was not saved",
  stop: "The code was not removed",
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Epoch ms → "2:15 pm" in India, whatever the device's own zone. */
const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
const dayAndClock = (ms: number) =>
  `${new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}, ${clock(ms)}`;

/** Lets a long event name wrap between its words on a phone: Complete|Registration. */
const breakable = (event: string) => event.replace(/([a-z])(?=[A-Z])/g, "$1\u200B");

/** GET, POST and DELETE answer the same shape. Throws the server's own hint when it has one. */
async function ask(action: Action, key: string, code: string): Promise<Status> {
  const r = await fetch("/api/admin/meta-test-code", {
    method: action === "save" ? "POST" : action === "stop" ? "DELETE" : "GET",
    headers: { "x-admin-key": key, ...(action === "save" ? { "content-type": "application/json" } : {}) },
    cache: "no-store",
    ...(action === "save" ? { body: JSON.stringify({ code }) } : {}),
  });
  const j = (await r.json().catch(() => ({}))) as Reply;
  if (!r.ok || j.active === undefined) throw new Error(j.hint || `${WENT_WRONG[action]} (${j.error || `HTTP ${r.status}`}).`);
  return { active: j.active, stored: j.stored !== false, hint: j.hint, events: Array.isArray(j.events) ? j.events : null };
}

export function MetaTestCard(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<Action | null>("load");
  const [failed, setFailed] = useState<{ on: Action; text: string } | null>(null);
  const [done, setDone] = useState<Action | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);

  /** Sends one request and puts its answer on screen. */
  const send = useCallback((action: Action, code = "") => {
    inFlight.current = true;
    // The key is read at the moment of the request: it can be entered after mount.
    return ask(action, p.apiKey ?? readAdminKey(), code)
      .then(
        (next) => {
          setStatus(next);
          setNow(Date.now());
          if (action === "save") setDraft("");
          setDone(action);
        },
        (e: unknown) => setFailed({ on: action, text: message(e) }),
      )
      .finally(() => {
        inFlight.current = false;
        setBusy(null);
      });
  }, [p.apiKey]);

  // `busy` starts as "load": this is that first read.
  useEffect(() => {
    void send("load");
  }, [send]);

  const run = (action: Action, code = "") => {
    // One action at a time: a quick double tap must not send two opposite writes.
    if (inFlight.current) return;
    setBusy(action);
    setFailed(null);
    setDone(null);
    void send(action, code);
  };

  // Shows the code as ended when its time passes. A phone pauses timers while
  // the page is in the background, so coming back to it looks at the time too.
  const until = status?.active?.until;
  useEffect(() => {
    if (until === undefined) return;
    const look = () => setNow(Date.now());
    const timer = setTimeout(look, Math.max(0, until - Date.now()) + 250);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [until]);

  const active = status?.active ?? null;
  const ended = active !== null && now >= active.until;
  const on = active !== null && !ended;
  const stored = status?.stored !== false;
  const code = draft.trim();
  const codeError = failed && failed.on !== "load" ? failed.text : "";
  const events = status?.events ?? null;

  /** A text button, as the other cards draw Try again. */
  const quiet: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", minHeight: 40, background: "transparent", border: 0, padding: "0 2px",
    color: t.teal, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, cursor: busy ? "default" : "pointer",
    opacity: busy ? 0.5 : 1, textDecoration: "underline", textUnderlineOffset: 3,
  };

  return (
    <section aria-label="Meta test events" aria-busy={busy !== null}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "24px 24px 20px",
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans, lineHeight: 1.5 }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1 }}>Meta test events</div>
      <div style={{ fontSize: FS.md, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        Paste the code from Meta&apos;s Test Events page. Your own test events then show on that page. Look for the rows marked Server.
      </div>

      {busy === "load" && !status && <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>Reading the test code…</div>}
      {failed?.on === "load" && !status && (
        <div role="alert" style={{ marginTop: 16, padding: "12px 16px", borderRadius: RADIUS.cell, background: t.clayTint,
          fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          {failed.text}{" "}
          <button type="button" onClick={() => run("load")} disabled={busy !== null} style={quiet}>Try again</button>
        </div>
      )}
      {status && !stored && (
        <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: RADIUS.cell, background: t.amberTint,
          fontSize: FS.sm, lineHeight: 1.5, color: t.amber }}>
          {status.hint || "There is no database here, so the code cannot be saved."}
        </div>
      )}

      {status && (
        <form style={{ borderTop: `1px solid ${t.hairline}`, marginTop: 16, paddingTop: 16 }}
          onSubmit={(e) => { e.preventDefault(); if (code && stored) run("save", code); }}>
          <label htmlFor="meta-test-code" style={{ display: "block", fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, color: t.ink2 }}>
            Test code
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 8 }}>
            {/* 16px: iOS zooms the page into any smaller field on focus. */}
            <input id="meta-test-code" type="text" inputMode="text" autoCapitalize="characters" autoCorrect="off"
              autoComplete="off" spellCheck={false} enterKeyHint="done" placeholder="TEST and the numbers"
              value={draft} disabled={!stored}
              aria-invalid={failed?.on === "save"} aria-describedby="meta-test-code-result"
              onChange={(e) => {
                setDraft(e.target.value);
                setFailed(null);
                setDone(null);
              }}
              style={{ flex: "1 1 220px", minWidth: 0, minHeight: 46, boxSizing: "border-box", padding: "10px 14px", borderRadius: RADIUS.cell,
                border: `1px solid ${failed?.on === "save" ? t.clay : t.ink3}`, background: t.card, color: t.ink1,
                fontSize: 16, lineHeight: 1.4, fontFamily: "inherit" }} />
            <button type="submit" disabled={!code || busy !== null || !stored} aria-busy={busy === "save"}
              style={{ flex: "none", minHeight: 46, background: t.action, color: t.onAction, border: 0, borderRadius: RADIUS.chip, padding: "0 22px",
                boxShadow: `0 6px 16px -8px ${t.shadow}`, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, whiteSpace: "nowrap",
                cursor: busy === "save" ? "wait" : "pointer", opacity: busy === "save" || (code && busy === null && stored) ? 1 : 0.5 }}>
              {busy === "save" ? "Saving…" : "Use for 24 hours"}
            </button>
            {on && (
              <button type="button" onClick={() => run("stop")} disabled={busy !== null} aria-busy={busy === "stop"}
                style={{ flex: "none", minHeight: 46, background: "transparent", color: t.clay, border: `1px solid ${t.clay}`, borderRadius: RADIUS.chip,
                  padding: "0 22px", fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, whiteSpace: "nowrap",
                  cursor: busy === "stop" ? "wait" : "pointer", opacity: busy !== null && busy !== "stop" ? 0.5 : 1 }}>
                {busy === "stop" ? "Stopping…" : "Stop"}
              </button>
            )}
          </div>
          <div id="meta-test-code-result" aria-live="polite" style={{ marginTop: 8, fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
            {stored && (
              <div>
                {done === "save" && on && <span style={{ color: t.won, fontWeight: 600 }}>Saved. </span>}
                {done === "stop" && !active && <span style={{ color: t.won, fontWeight: 600 }}>Stopped. </span>}
                {on && active ? (
                  <><span style={{ fontWeight: 600, color: t.ink1, overflowWrap: "anywhere" }}>{active.code}</span> is on. Works until {dayAndClock(active.until)}.</>
                ) : ended && active ? (
                  <span style={{ color: t.amber }}>The code ended at {dayAndClock(active.until)}. Paste the code Meta shows now.</span>
                ) : (
                  <>No code is on. Your own test events are not sent to Meta.</>
                )}
              </div>
            )}
            {codeError && <div style={{ marginTop: 6, color: t.clay }}>{codeError}</div>}
          </div>
        </form>
      )}

      {status && stored && (
        <div style={{ borderTop: `1px solid ${t.hairline}`, marginTop: 16, paddingTop: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0 16px" }}>
            <div id="meta-test-events" style={{ fontSize: FS.base, fontWeight: 600, lineHeight: 1.3, color: t.ink1 }}>Last test events</div>
            <button type="button" onClick={() => run("load")} disabled={busy !== null} style={quiet}>
              {busy === "load" ? "Checking…" : "Check again"}
            </button>
          </div>
          <div aria-live="polite" style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>
            {failed?.on === "load" && <div style={{ marginBottom: 8, color: t.clay }}>{failed.text}</div>}
            {events === null ? (
              <div style={{ color: t.clay }}>The list of test events could not be read.</div>
            ) : events.length === 0 ? (
              <div>No test events yet.</div>
            ) : (
              <ul aria-labelledby="meta-test-events" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {events.slice(0, SHOWN).map((e, i) => (
                  <li key={`${e.event}-${e.at}-${i}`}
                    style={{ display: "flex", alignItems: "baseline", gap: 12, padding: "8px 0", borderTop: i ? `1px solid ${t.hairline}` : 0 }}>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontSize: FS.base, color: t.ink1 }}>{breakable(e.event)}</span>
                    <span style={{ flex: "none" }}>{dayAndClock(e.at)}</span>
                    <span style={{ flex: "none", width: 48, textAlign: "right", fontWeight: 600, color: e.outcome === "sent" ? t.won : t.clay }}>
                      {e.outcome === "sent" ? "Sent" : "Failed"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default MetaTestCard;

"use client";

/**
 * /admin/connect — where Claude sends him when he presses Connect on
 * "Swapnilumbarkarfitness MCP": he checks what it asks for and presses Allow.
 * Nothing to copy.
 *
 * The address holds Claude's sign-in request (lib/desk-mcp/sign-in.ts). Allow
 * sends it to /api/admin/desk-connection, which checks it and his desk
 * password, and answers with Claude's own address to go back to. A browser that
 * is not signed in to the desk asks for the password first.
 */
import { useCallback, useEffect, useState } from "react";
import { readAsk } from "@/lib/desk-mcp/ask";
import { clearAdminKey, readAdminKey, saveAdminKey } from "../adminKey";
import { FONT, FS, LIGHT as t, RADIUS } from "../tokens";

type Step = "loading" | "bad" | "password" | "ask" | "no" | "unread";
type Reply = { exists?: boolean; to?: string; hint?: string };

const CAN = [
  "Read your leads, WhatsApp chats and reports",
  "Send WhatsApp messages from your number",
  "Mark calls, save sales and make letters",
];

export default function ConnectPage() {
  const [step, setStep] = useState<Step>("loading");
  const [already, setAlready] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ask = useCallback(async (key: string, method: "GET" | "POST", body?: unknown) => {
    const r = await fetch("/api/admin/desk-connection", {
      method, cache: "no-store", headers: { "x-admin-key": key, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, j: (await r.json().catch(() => ({}))) as Reply };
  }, []);

  /** Whether this browser's desk password is right, and whether Claude is connected already. */
  const check = useCallback(async (key: string, fresh: boolean) => {
    setBusy(true);
    setError("");
    try {
      const { status, ok, j } = await ask(key, "GET");
      if (status === 401) {
        if (!fresh) clearAdminKey();
        setError(fresh ? j.hint || "That password is not right." : "");
        setStep("password");
      } else if (!ok) {
        setError(j.hint || "Your website did not answer. Try again.");
        setStep("unread");
      } else {
        if (fresh) saveAdminKey(key);
        setAlready(j.exists === true);
        setStep("ask");
      }
    } catch {
      setError("Your website did not answer. Check the internet and try again.");
      setStep("unread");
    } finally {
      setBusy(false);
    }
  }, [ask]);

  // The address and the saved password live in this browser, which the server render cannot see.
  useEffect(() => {
    const key = readAdminKey();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!readAsk(window.location.search)) setStep("bad");
    else if (!key) setStep("password");
    else void check(key, false);
  }, [check]);

  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      const { status, j } = await ask(readAdminKey(), "POST", { ask: window.location.search });
      if (j.to) { window.location.replace(j.to); return; }
      if (status === 401) setStep("password");
      setError(j.hint || "That did not work. Press Allow again.");
    } catch {
      setError("Your website did not answer. Check the internet and press Allow again.");
    }
    setBusy(false);
  };

  const btn = (solid: boolean): React.CSSProperties => ({
    minHeight: 48, padding: "0 28px", borderRadius: RADIUS.chip, fontFamily: FONT.sans, fontSize: FS.md, fontWeight: 600,
    border: solid ? 0 : `1px solid ${t.ink3}`, background: solid ? t.action : t.card, color: solid ? t.onAction : t.ink1,
    cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1,
  });
  const title = { loading: "One moment", bad: "Open this from Claude", password: "Sign in to your desk", ask: "Let Claude use your website?", no: "Not connected", unread: "Could not check just now" }[step];
  const p: React.CSSProperties = { margin: "12px 0 0", fontSize: FS.md, lineHeight: 1.55, color: t.ink2 };

  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 20, background: t.paper, fontFamily: FONT.sans }}>
      <section aria-busy={busy || step === "loading"} style={{ width: "100%", maxWidth: 460, boxSizing: "border-box", background: t.card, borderRadius: RADIUS.card, padding: "32px 28px", boxShadow: `0 1px 2px ${t.shadowSoft}, 0 24px 48px -24px ${t.shadow}` }}>
        <h1 style={{ margin: 0, fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, lineHeight: 1.2, letterSpacing: "-0.015em", color: t.ink1 }}>{title}</h1>

        {step === "bad" && <p style={p}>In Claude, open Connectors, find Swapnilumbarkarfitness MCP and press Connect or Reconnect. It brings you back here.</p>}
        {step === "no" && <p style={p}>Nothing was changed. You can close this page.</p>}

        {step === "password" && (
          <form onSubmit={(e) => { e.preventDefault(); if (typed && !busy) void check(typed, true); }}>
            <label htmlFor="desk-password" style={{ ...p, display: "block" }}>The same password you use for your website&apos;s admin.</label>
            {/* 16px: iOS zooms the page into any smaller field on focus. */}
            <input id="desk-password" type="password" autoComplete="current-password" autoFocus value={typed} data-clarity-mask="true" onChange={(e) => setTyped(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", minHeight: 48, marginTop: 12, padding: "10px 14px", borderRadius: RADIUS.cell, border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1, fontSize: 16, fontFamily: "inherit" }} />
            <button type="submit" disabled={busy || !typed} style={{ ...btn(true), width: "100%", marginTop: 16, opacity: busy || !typed ? 0.6 : 1 }}>{busy ? "Checking…" : "Sign in"}</button>
          </form>
        )}

        {step === "ask" && (
          <>
            <p style={p}>Your desk in Claude (claude.ai) will be able to:</p>
            <ul style={{ margin: "12px 0 0", paddingLeft: 20, listStyle: "disc", display: "grid", gap: 6, fontSize: FS.md, lineHeight: 1.5, color: t.ink1 }}>
              {CAN.map((x) => <li key={x}>{x}</li>)}
            </ul>
            <p style={p}>
              Press Allow only if you just pressed Connect on Swapnilumbarkarfitness MCP in Claude. If anything else brought you here, press Not now. You can turn it off in your website&apos;s Settings.
              {already ? " This replaces the connection you have now." : ""}
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 24 }}>
              <button type="button" disabled={busy} onClick={() => void allow()} style={{ ...btn(true), flex: "1 1 140px" }}>{busy ? "Connecting…" : "Allow"}</button>
              <button type="button" disabled={busy} onClick={() => { setError(""); setStep("no"); }} style={btn(false)}>Not now</button>
            </div>
          </>
        )}

        {error && <p role="alert" style={{ ...p, color: t.clay }}>{error}</p>}
        {step === "unread" && <button type="button" disabled={busy} onClick={() => void check(readAdminKey() || typed, !readAdminKey())} style={{ ...btn(true), marginTop: 16 }}>{busy ? "Checking…" : "Try again"}</button>}
      </section>
    </main>
  );
}

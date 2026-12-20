"use client";

/**
 * "Connect your Claude desk": the key his private Claude desk uses to send,
 * mark and save through this website (/api/desk-mcp).
 *
 * One key at a time. Making one shows it ONCE, with a Copy button and the
 * steps to paste it into Claude; after "Done", or on leaving the screen, it is
 * gone and only a new one can be made. It is held in this component's state
 * and nowhere else: no address, no browser storage, no log.
 *
 * A status that could not be read says so instead of showing "no key".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";

type Status = { exists: boolean; createdAt: number | null; lastUsedAt: number | null };
type Reply = Partial<Status> & { key?: string; hint?: string; error?: string };
type Ask = "replace" | "off";

const CONNECTOR_NAME = "Swapnil Desk";
const CONNECTOR_URL = "https://www.swapnilumbarkarfitness.in/api/desk-mcp";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function ConnectClaude(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<"make" | "off" | null>(null);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState("");
  const [copied, setCopied] = useState<"" | "key" | "url" | "manual">("");
  const inFlight = useRef(false);
  const keyBox = useRef<HTMLInputElement>(null);

  const adminKey = useCallback(() => p.apiKey ?? readAdminKey(), [p.apiKey]);

  const request = useCallback(async (method: "GET" | "POST" | "DELETE"): Promise<Reply & Status> => {
    const r = await fetch("/api/admin/desk-key", { method, headers: { "x-admin-key": adminKey() }, cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as Reply;
    if (!r.ok || typeof j.exists !== "boolean") throw new Error(j.hint || j.error || `HTTP ${r.status}`);
    return { ...j, exists: j.exists, createdAt: j.createdAt ?? null, lastUsedAt: j.lastUsedAt ?? null };
  }, [adminKey]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const { exists, createdAt, lastUsedAt } = await request("GET");
      setStatus({ exists, createdAt, lastUsedAt });
    } catch (e) {
      setStatus(null);
      setLoadError(message(e));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (what: "make" | "off") => {
    // One change at a time: a quick double tap must not make two keys.
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError("");
    setCopied("");
    try {
      const { key, exists, createdAt, lastUsedAt } = await request(what === "make" ? "POST" : "DELETE");
      setStatus({ exists, createdAt, lastUsedAt });
      setFresh(key ?? "");
      setAsking(null);
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const copy = async (text: string, what: "key" | "url") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      // No clipboard here: the key is selected for him to copy himself.
      if (what === "key") keyBox.current?.select();
      setCopied("manual");
    }
  };

  const button = (label: string, onClick: () => void, kind: "solid" | "plain" | "danger", disabled = false): React.ReactNode => (
    <button type="button" className="desk-lift" onClick={onClick} disabled={disabled}
      style={{ minHeight: 44, padding: "0 20px", borderRadius: RADIUS.chip, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
        whiteSpace: "nowrap", background: kind === "solid" ? t.action : t.card,
        color: kind === "solid" ? t.onAction : kind === "danger" ? t.clay : t.ink1,
        border: kind === "solid" ? 0 : `1px solid ${kind === "danger" ? t.clay : t.ink3}`,
        boxShadow: kind === "solid" ? `0 6px 16px -8px ${t.shadow}` : "none",
        cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1 }}>
      {label}
    </button>
  );

  const strong = (text: string): React.ReactNode => <span style={{ fontWeight: 600, color: t.ink1 }}>{text}</span>;
  const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 };

  return (
    <section aria-label="Connect your Claude desk" aria-busy={loading || busy !== null}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "24px 24px 20px",
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans, lineHeight: 1.5 }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1 }}>Connect your Claude desk</div>
      <div style={{ fontSize: FS.md, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        A key lets your desk in Claude send WhatsApp, mark calls and save sales through this website.
      </div>

      {loading && !status && <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>Checking for a key…</div>}
      {loadError && (
        <div style={{ marginTop: 16, padding: "12px 16px", borderRadius: RADIUS.cell, background: t.clayTint,
          fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          Could not check for a key ({loadError}).{" "}
          <button type="button" onClick={() => void load()} disabled={loading}
            style={{ display: "inline-flex", alignItems: "center", minHeight: 40, background: "transparent", border: 0, padding: "0 2px",
              color: t.teal, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
              cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
            Try again
          </button>
        </div>
      )}

      {status && !fresh && (
        <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>
          {status.exists ? (
            <>
              {strong("A key is on.")}{" "}
              {status.lastUsedAt ? `Last used ${when(status.lastUsedAt)}.` : "Not used yet."}
              {status.createdAt ? ` Made ${when(status.createdAt)}.` : ""}
            </>
          ) : (
            <>{strong("No key yet.")} Your desk in Claude can read your sheet, but it cannot send or save.</>
          )}
        </div>
      )}

      {status && !fresh && !asking && (
        <div style={row}>
          {button(busy === "make" ? "Making it…" : status.exists ? "Make a new key" : "Make a key",
            () => { setError(""); if (status.exists) setAsking("replace"); else void change("make"); },
            status.exists ? "plain" : "solid", busy !== null)}
          {status.exists && button("Turn off", () => { setError(""); setAsking("off"); }, "danger", busy !== null)}
        </div>
      )}

      {status && !fresh && asking && (
        <div style={{ marginTop: 16, padding: 16, borderRadius: RADIUS.cell, background: t.sunk }}>
          <div style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>
            {asking === "replace"
              ? "The old key stops working at once. You will paste the new one into Claude."
              : "Your desk in Claude will no longer send or save, until you make a new key."}
          </div>
          <div style={{ ...row, marginTop: 12 }}>
            {asking === "replace"
              ? button(busy ? "Making it…" : "Make a new key", () => void change("make"), "solid", busy !== null)
              : button(busy ? "Turning off…" : "Turn off", () => void change("off"), "solid", busy !== null)}
            {button("Cancel", () => setAsking(null), "plain", busy !== null)}
          </div>
        </div>
      )}

      {fresh && (
        <div style={{ marginTop: 16, padding: 16, borderRadius: RADIUS.cell, background: t.sunk }}>
          <label htmlFor="desk-key" style={{ display: "block", fontSize: FS.base, fontWeight: 600, color: t.ink1 }}>
            Your key. It is shown only this once.
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 8 }}>
            {/* Masked for session recordings. 16px: iOS zooms the page into any smaller field on focus. */}
            <input id="desk-key" ref={keyBox} readOnly value={fresh} data-clarity-mask="true" autoComplete="off" spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
              style={{ flex: "1 1 220px", minWidth: 0, minHeight: 44, boxSizing: "border-box", padding: "10px 14px", borderRadius: RADIUS.cell,
                border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1, fontSize: 16, lineHeight: 1.4, fontFamily: "inherit" }} />
            {button(copied === "key" ? "Copied" : "Copy key", () => void copy(fresh, "key"), "solid")}
          </div>
          <ol style={{ margin: "16px 0 0", paddingLeft: 22, listStyle: "decimal", display: "grid", gap: 8, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>
            <li>In Claude, open {strong("Settings")}, then {strong("Connectors")}, then {strong("Add custom connector")}.</li>
            <li>Name: {strong(CONNECTOR_NAME)}</li>
            <li>
              URL: <span style={{ fontWeight: 600, color: t.ink1, overflowWrap: "anywhere" }}>{CONNECTOR_URL}</span>{" "}
              <button type="button" onClick={() => void copy(CONNECTOR_URL, "url")}
                style={{ background: "transparent", border: 0, padding: "4px 2px", color: t.teal, fontFamily: FONT.sans, fontSize: FS.base,
                  fontWeight: 600, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
                {copied === "url" ? "Copied" : "Copy"}
              </button>
            </li>
            <li>For sign-in, choose the request header, and send it as {strong("Authorization: Bearer")}.</li>
            <li>Paste the key, then press {strong("Add")}.</li>
          </ol>
          <div role="status" style={{ marginTop: copied === "manual" ? 12 : 0, fontSize: FS.sm, color: t.ink2 }}>
            {copied === "manual" ? "Copying did not work here. Press and hold the text to copy it." : ""}
          </div>
          <div style={row}>{button("Done, hide the key", () => { setFresh(""); setCopied(""); }, "plain")}</div>
        </div>
      )}

      {error && <div role="alert" style={{ marginTop: 12, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{error}</div>}
    </section>
  );
}

export default ConnectClaude;

"use client";

/**
 * "Your desk in Claude": whether Claude is connected to this website
 * (/api/desk-mcp), how to connect it, and the switch to turn it off.
 *
 * Connecting starts in Claude and is allowed on /admin/connect, so there is
 * nothing to copy from here but the connector's name and address.
 *
 * A status that could not be read says so instead of showing "not connected".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";

type Status = { exists: boolean; createdAt: number | null; lastUsedAt: number | null };

const CONNECTOR_NAME = "Swapnilumbarkarfitness MCP";
const CONNECTOR_URL = "https://www.swapnilumbarkarfitness.in/api/desk-mcp";
const CLAUDE_CONNECTORS = "https://claude.ai/customize/connectors";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function ConnectClaude(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const inFlight = useRef(false);

  const adminKey = useCallback(() => p.apiKey ?? readAdminKey(), [p.apiKey]);

  const request = useCallback(async (method: "GET" | "DELETE"): Promise<Status> => {
    const r = await fetch("/api/admin/desk-connection", { method, headers: { "x-admin-key": adminKey() }, cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as Partial<Status> & { hint?: string; error?: string };
    if (!r.ok || typeof j.exists !== "boolean") throw new Error(j.hint || j.error || `HTTP ${r.status}`);
    return { exists: j.exists, createdAt: j.createdAt ?? null, lastUsedAt: j.lastUsedAt ?? null };
  }, [adminKey]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      setStatus(await request("GET"));
    } catch (e) {
      setStatus(null);
      setLoadError(message(e));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const turnOff = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      setStatus(await request("DELETE"));
      setAsking(false);
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      setCopied("manual");
    }
  };

  const look = (kind: "solid" | "plain" | "danger"): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 20px", borderRadius: RADIUS.chip, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600,
    whiteSpace: "nowrap", textDecoration: "none", background: kind === "solid" ? t.action : t.card,
    color: kind === "solid" ? t.onAction : kind === "danger" ? t.clay : t.ink1,
    border: kind === "solid" ? 0 : `1px solid ${kind === "danger" ? t.clay : t.ink3}`,
    boxShadow: kind === "solid" ? `0 6px 16px -8px ${t.shadow}` : "none",
    cursor: busy ? "default" : "pointer", opacity: busy ? 0.5 : 1,
  });
  const link: React.CSSProperties = { background: "transparent", border: 0, padding: "4px 2px", color: t.teal, fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 };
  const strong = (text: string): React.ReactNode => <span style={{ fontWeight: 600, color: t.ink1, overflowWrap: "anywhere" }}>{text}</span>;
  const copier = (text: string, what: string): React.ReactNode => (
    <button type="button" onClick={() => void copy(text)} aria-label={`Copy the ${what}`} style={{ ...link, minHeight: 44, minWidth: 44, margin: "-12px 0" }}>{copied === text ? "Copied" : "Copy"}</button>
  );
  const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 };

  return (
    <section aria-label="Your desk in Claude" aria-busy={loading || busy}
      style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: "24px 24px 20px",
        boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, fontFamily: FONT.sans, lineHeight: 1.5 }}>
      <div style={{ fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.015em", lineHeight: 1.2, color: t.ink1 }}>Your desk in Claude</div>
      <div style={{ fontSize: FS.md, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        Once connected, your desk in Claude can send WhatsApp, mark calls and save sales through this website.
      </div>

      {loading && !status && <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>Checking the connection…</div>}
      {loadError && (
        <div style={{ marginTop: 16, padding: "12px 16px", borderRadius: RADIUS.cell, background: t.clayTint, fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          Could not check the connection ({loadError}).{" "}
          <button type="button" onClick={() => void load()} disabled={loading} style={{ ...link, minHeight: 40 }}>Try again</button>
        </div>
      )}

      {status?.exists && (
        <>
          <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>
            {strong("Claude is connected.")}{" "}
            {status.lastUsedAt ? `Last used ${when(status.lastUsedAt)}.` : "Not used yet."}
            {status.createdAt ? ` Connected ${when(status.createdAt)}.` : ""}
          </div>
          {asking ? (
            <div style={{ marginTop: 16, padding: 16, borderRadius: RADIUS.cell, background: t.sunk }}>
              <div style={{ fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>Your desk in Claude will no longer send or save, until you connect it again.</div>
              <div style={{ ...row, marginTop: 12 }}>
                <button type="button" className="desk-lift" disabled={busy} onClick={() => void turnOff()} style={look("solid")}>{busy ? "Turning off…" : "Turn off"}</button>
                <button type="button" className="desk-lift" disabled={busy} onClick={() => setAsking(false)} style={look("plain")}>Cancel</button>
              </div>
            </div>
          ) : (
            <div style={row}><button type="button" className="desk-lift" onClick={() => { setError(""); setAsking(true); }} style={look("danger")}>Turn off</button></div>
          )}
        </>
      )}

      {status && !status.exists && (
        <>
          <div style={{ marginTop: 16, fontSize: FS.base, color: t.ink2 }}>{strong("Not connected yet.")} If {CONNECTOR_NAME} is already in Claude, press {strong("Reconnect")} there. If you added it with a key, remove it first. To add it:</div>
          <ol style={{ margin: "12px 0 0", paddingLeft: 22, listStyle: "decimal", display: "grid", gap: 8, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 }}>
            <li>In Claude&apos;s connectors, press {strong("Add")}, then {strong("Add custom connector")}.</li>
            <li>URL: {strong(CONNECTOR_URL)} {copier(CONNECTOR_URL, "address")} Press {strong("Continue")} if you see it.</li>
            <li>Name: exactly {strong(CONNECTOR_NAME)} {copier(CONNECTOR_NAME, "name")} Keep the sign-in Claude picked.</li>
            <li>Press {strong("Add")}, then {strong("Connect")}. This website opens: press {strong("Allow")}.</li>
          </ol>
          <div role="status" style={{ marginTop: copied === "manual" ? 12 : 0, fontSize: FS.sm, color: t.ink2 }}>
            {copied === "manual" ? "Copying did not work here. Press and hold the text to copy it." : ""}
          </div>
          <div style={row}><a className="desk-lift" href={CLAUDE_CONNECTORS} target="_blank" rel="noopener noreferrer" style={look("solid")}>Open Claude&apos;s connectors</a></div>
        </>
      )}

      {error && <div role="alert" style={{ marginTop: 12, fontSize: FS.sm, lineHeight: 1.5, color: t.clay }}>{error}</div>}
    </section>
  );
}

export default ConnectClaude;

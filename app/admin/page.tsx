"use client";

/**
 * /admin — the desk. Two tabs and a settings view over one URL:
 *
 *   Aaj       today's calls, what needs him, the last 7 days of leads (./Aaj)
 *   Numbers   the weekly look: funnel, money, who pays, health, export (./Numbers)
 *   Settings  automatic messages, payment links, the theme, and the way back
 *             to the old screens
 *
 * The old four-tab desk (Today, Pipeline, Analytics, Letters) is still here,
 * whole, at /admin?full=1 — FullDesk below, unchanged. An old address that
 * names one of its tabs (#today, #pipeline, #analytics, #letters, and so /crm)
 * opens it too, so no bookmark breaks.
 *
 * Each view mounts the first time it is shown and then stays mounted, hidden:
 * every request a view makes lands on a worker with 10 ms of CPU, so nothing
 * is fetched for a view he has not opened. The view lives in the URL hash, so
 * a reload, a bookmark and the back button land where he left off. Theme is
 * remembered per device.
 */

import { useEffect, useState, useCallback } from "react";
import AnalyticsDashboard from "./AnalyticsDashboard";
import Today from "./Today";
import Pipeline from "./Pipeline";
import Letters from "./Letters";
import Aaj from "./Aaj";
import Numbers from "./Numbers";
import { AutomationToggles } from "./AutomationToggles";
import { MetaTestCard } from "./MetaTestCard";
import { PaymentLinksCard } from "./PaymentLinksCard";
import { ConnectClaude } from "./ConnectClaude";
import { LIGHT, DARK, FONT, FS, RADIUS, type Tokens } from "./tokens";
import { readAdminKey, saveAdminKey, clearAdminKey, ADMIN_KEY_EVENT } from "./adminKey";

type Tab = "today" | "pipeline" | "analytics" | "letters";
const OLD_TABS: readonly string[] = ["today", "pipeline", "analytics", "letters"];
const THEME_STORE = "admin_theme";

/** The address decides: ?full=1, or an old tab's hash, opens the old desk. */
export default function AdminPage() {
  // null until read in the browser: the server render cannot see the address.
  const [full, setFull] = useState<boolean | null>(null);
  useEffect(() => {
    const hash = (window.location.hash || "").replace("#", "");
    const wantsFull = new URLSearchParams(window.location.search).get("full") === "1";
    const oldTab = OLD_TABS.includes(hash);
    // An old bookmark says where it really is now, so the next one is right.
    if (oldTab && !wantsFull) window.history.replaceState(null, "", `/admin?full=1#${hash}`);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFull(wantsFull || oldTab);
  }, []);
  if (full === null) return null;
  return full ? <FullDesk /> : <Desk />;
}

// ── The desk: Aaj, Numbers, Settings ────────────────────────────────────────

type View = "aaj" | "numbers" | "settings";

function Desk() {
  const [view, setView] = useState<View>("aaj");
  const [mounted, setMounted] = useState<Record<View, boolean>>({ aaj: false, numbers: false, settings: false });
  const show = useCallback((x: View) => {
    setView(x);
    setMounted((m) => (m[x] ? m : { ...m, [x]: true }));
  }, []);
  const [adminKey, setAdminKey] = useState("");
  const [dark, setDark] = useState(false);
  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;

  useEffect(() => {
    const read = () => {
      const h = (window.location.hash || "").replace("#", "");
      show(h === "numbers" ? "numbers" : h === "settings" ? "settings" : "aaj");
    };
    read();
    if (!window.location.hash) window.history.replaceState(null, "", "#aaj");
    window.addEventListener("hashchange", read);
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDark(localStorage.getItem(THEME_STORE) === "dark");
      setAdminKey(readAdminKey());
    } catch {}
    const onKey = () => setAdminKey(readAdminKey());
    window.addEventListener(ADMIN_KEY_EVENT, onKey);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener(ADMIN_KEY_EVENT, onKey);
    };
  }, [show]);

  const go = (x: View) => {
    show(x);
    window.history.replaceState(null, "", `#${x}`);
  };

  const toggleTheme = () => {
    setDark((d) => {
      const next = !d;
      try {
        localStorage.setItem(THEME_STORE, next ? "dark" : "light");
      } catch {}
      return next;
    });
  };

  const tab = (on: boolean): React.CSSProperties => ({
    whiteSpace: "nowrap",
    background: on ? t.card : "transparent",
    border: 0,
    borderRadius: RADIUS.chip,
    padding: "9px 22px",
    fontFamily: FONT.sans,
    fontSize: FS.md,
    fontWeight: on ? 700 : 500,
    color: on ? t.ink1 : t.ink2,
    boxShadow: on ? `0 1px 2px ${t.shadowSoft}, 0 6px 14px -8px ${t.shadow}` : "none",
    cursor: "pointer",
    textDecoration: "none",
    textAlign: "center",
  });

  return (
    <main style={{ background: t.paper, minHeight: "100vh", color: t.ink1, fontFamily: FONT.sans, ...deskVars(t) }}>
      <header style={{ position: "sticky", top: 0, zIndex: 20, background: t.card, borderBottom: `1px solid ${t.hairline}`, boxShadow: `0 8px 24px -20px ${t.shadow}` }}>
        <div className="desk-head" style={{ maxWidth: 1240, margin: "0 auto", padding: "14px 28px", display: "flex", alignItems: "center", gap: 28, flexWrap: "wrap" }}>
          <Brand t={t} />
          <nav aria-label="Desk" style={{ display: "flex", gap: 4, padding: 4, borderRadius: RADIUS.chip, background: t.sunk, border: `1px solid ${t.hairline}` }}>
            {([
              { id: "aaj" as const, label: "Aaj" },
              { id: "numbers" as const, label: "Numbers" },
            ]).map((x) => (
              <button key={x.id} type="button" onClick={() => go(x.id)} aria-current={view === x.id ? "page" : undefined} className="desk-tab" style={tab(view === x.id)}>
                {x.label}
              </button>
            ))}
            <a href="/inbox" className="desk-tab" style={tab(false)}>Inbox</a>
          </nav>
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 12 }}>
            <button
              type="button"
              onClick={() => go("settings")}
              aria-label="Settings"
              aria-current={view === "settings" ? "page" : undefined}
              title="Settings"
              className="desk-tab"
              style={{ display: "inline-grid", placeItems: "center", width: 40, height: 40, padding: 0, borderRadius: RADIUS.chip, cursor: "pointer",
                border: `1px solid ${view === "settings" ? t.ink1 : t.ink3}`, background: view === "settings" ? t.sunk : t.card, color: t.ink1 }}
            >
              <Gear />
            </button>
            {adminKey ? (
              <button
                type="button"
                onClick={() => {
                  clearAdminKey();
                  window.location.reload();
                }}
                style={{ background: "transparent", border: 0, color: t.ink2, padding: "8px 4px", fontSize: FS.base, fontFamily: FONT.sans, cursor: "pointer" }}
              >
                Log out
              </button>
            ) : null}
          </span>
        </div>
      </header>

      <div className="desk-body" style={{ maxWidth: 1040, margin: "0 auto", padding: "32px 28px 96px" }}>
        <div style={{ display: view === "aaj" ? "block" : "none" }}>
          {mounted.aaj && (adminKey ? <Aaj adminKey={adminKey} dark={dark} /> : <KeyGate t={t} label="Open the desk" />)}
        </div>
        <div style={{ display: view === "numbers" ? "block" : "none" }}>
          {mounted.numbers && (adminKey ? <Numbers adminKey={adminKey} dark={dark} /> : <KeyGate t={t} label="Open the desk" />)}
        </div>
        <div style={{ display: view === "settings" ? "block" : "none" }}>
          {mounted.settings && (adminKey ? <Settings t={t} adminKey={adminKey} dark={dark} onTheme={toggleTheme} /> : <KeyGate t={t} label="Open the desk" />)}
        </div>
      </div>
    </main>
  );
}

function Brand({ t }: { t: Tokens }) {
  return (
    <strong style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, letterSpacing: "-0.02em", color: t.ink1, display: "inline-flex", alignItems: "center", gap: 10 }}>
      <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: RADIUS.chip, background: t.action, boxShadow: `0 0 0 4px ${t.clayTint}` }} />
      Practice
    </strong>
  );
}

/** A cog drawn as an outline: eight teeth around a hole. */
function Gear() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M19.58 10.18 L21.91 10.67 L21.91 13.33 L19.58 13.82 L18.65 16.08 L19.95 18.07 L18.07 19.95 L16.08 18.65 L13.82 19.58 L13.33 21.91 L10.67 21.91 L10.18 19.58 L7.92 18.65 L5.93 19.95 L4.05 18.07 L5.35 16.08 L4.42 13.82 L2.09 13.33 L2.09 10.67 L4.42 10.18 L5.35 7.92 L4.05 5.93 L5.93 4.05 L7.92 5.35 L10.18 4.42 L10.67 2.09 L13.33 2.09 L13.82 4.42 L16.08 5.35 L18.07 4.05 L19.95 5.93 L18.65 7.92 Z" />
      <circle cx="12" cy="12" r="3.2" />
    </svg>
  );
}

function Settings({ t, adminKey, dark, onTheme }: { t: Tokens; adminKey: string; dark: boolean; onTheme: () => void }) {
  const h2: React.CSSProperties = { margin: 0, fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: t.ink1 };
  const panel: React.CSSProperties = { padding: "20px 22px", background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}` };
  const line: React.CSSProperties = { margin: 0, fontSize: FS.base, lineHeight: 1.5, color: t.ink2 };
  return (
    <div style={{ display: "grid", gap: 36 }}>
      <h1 style={{ margin: 0, fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15, color: t.ink1 }}>Settings</h1>
      {/* These bring their own card and heading. */}
      <AutomationToggles t={t} apiKey={adminKey} />
      <MetaTestCard t={t} apiKey={adminKey} />
      <PaymentLinksCard t={t} apiKey={adminKey} />
      <ConnectClaude t={t} apiKey={adminKey} />
      <section aria-label="This device" style={{ display: "grid", gap: 14 }}>
        <h2 style={h2}>This device</h2>
        <div style={{ ...panel, display: "grid", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <p style={{ ...line, flex: 1, minWidth: 200 }}>{dark ? "Dark screen, for early and late reading." : "Light screen."}</p>
            <button type="button" onClick={onTheme}
              style={{ background: t.card, border: `1px solid ${t.ink3}`, color: t.ink1, padding: "9px 18px", minHeight: 40, borderRadius: RADIUS.chip, fontSize: FS.sm, fontWeight: 600, fontFamily: FONT.sans, cursor: "pointer" }}>
              {dark ? "Switch to light" : "Switch to dark"}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", paddingTop: 16, borderTop: `1px solid ${t.hairline}` }}>
            <p style={{ ...line, flex: 1, minWidth: 200 }}>Today, Pipeline, Analytics and Letters, as they were.</p>
            <a href="/admin?full=1#today" style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 4 }}>
              Open the old screens
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}

// ── The old desk, at /admin?full=1 ──────────────────────────────────────────

function FullDesk() {
  const [tab, setTab] = useState<Tab>("today");
  // A tab mounts the first time it is shown, then stays mounted (hidden), so
  // switching back re-runs nothing. Mounting all three at load fired about 16
  // admin API calls at once. Each one that landed on a cold worker spent
  // 1.3-2 s of CPU booting the bundle, and some died with Cloudflare error 1102
  // (exceededCpu), the Analytics tab's calls among them, unseen behind Today.
  const [mounted, setMounted] = useState<Record<Tab, boolean>>({ today: false, pipeline: false, analytics: false, letters: false });
  const show = useCallback((x: Tab) => {
    setTab(x);
    setMounted((m) => (m[x] ? m : { ...m, [x]: true }));
  }, []);
  const [adminKey, setAdminKey] = useState("");
  const [dark, setDark] = useState(false);
  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;

  useEffect(() => {
    const read = () => {
      const h = (window.location.hash || "").replace("#", "");
      show(h === "analytics" ? "analytics" : h === "pipeline" ? "pipeline" : h === "letters" ? "letters" : "today");
    };
    read();
    // A bare /admin lands on Today AND says so in the address bar, so the URL
    // he bookmarks or pins to a home screen is the one he actually uses.
    if (!window.location.hash) window.history.replaceState(null, "", "#today");
    window.addEventListener("hashchange", read);
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDark(localStorage.getItem(THEME_STORE) === "dark");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAdminKey(readAdminKey());
    } catch {}
    // Entering the key on ANY tab unlocks every tab at once — Today used to
    // stay locked until a reload after the key went in on Pipeline.
    const onKey = () => setAdminKey(readAdminKey());
    window.addEventListener(ADMIN_KEY_EVENT, onKey);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener(ADMIN_KEY_EVENT, onKey);
    };
  }, [show]);

  const go = (x: Tab) => {
    show(x);
    // replaceState rather than assigning location.hash: it updates the URL
    // without pushing a history entry per tab click, so Back still leaves /admin.
    if (typeof window !== "undefined") window.history.replaceState(null, "", `#${x}`);
  };

  const toggleTheme = () => {
    setDark((d) => {
      const next = !d;
      try {
        localStorage.setItem(THEME_STORE, next ? "dark" : "light");
      } catch {}
      return next;
    });
  };

  // Every tab renders from ./tokens now — Analytics was the last one with a
  // palette of its own — so the chrome no longer changes ground per tab. It
  // used to flip to a dark purple header whenever Analytics was open, which
  // made one desk look like two products; it follows the theme switch alone.
  const onPipeline = tab === "pipeline";

  return (
    <main style={{ background: t.paper, minHeight: "100vh", color: t.ink1, fontFamily: FONT.sans, ...deskVars(t) }}>
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          background: t.card,
          borderBottom: `1px solid ${t.hairline}`,
          boxShadow: `0 8px 24px -20px ${t.shadow}`,
        }}
      >
        <div className="desk-head" style={{ maxWidth: 1240, margin: "0 auto", padding: "14px 28px", display: "flex", alignItems: "center", gap: 28, flexWrap: "wrap" }}>
          <strong style={{ fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, letterSpacing: "-0.02em", color: t.ink1, display: "inline-flex", alignItems: "center", gap: 10 }}>
            <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: RADIUS.chip, background: t.action, boxShadow: `0 0 0 4px ${t.clayTint}` }} />
            Practice
          </strong>

          <nav style={{ display: "flex", gap: 4, padding: 4, borderRadius: RADIUS.chip, background: t.sunk, border: `1px solid ${t.hairline}` }}>
            {([
              { id: "today" as const, label: "Today" },
              { id: "pipeline" as const, label: "Pipeline" },
              { id: "analytics" as const, label: "Analytics" },
              { id: "letters" as const, label: "Letters" },
            ]).map((x) => {
              const on = tab === x.id;
              return (
                <button
                  key={x.id}
                  onClick={() => go(x.id)}
                  aria-current={on ? "page" : undefined}
                  className="desk-tab"
                  style={{
                    whiteSpace: "nowrap",
                    background: on ? t.card : "transparent",
                    border: 0,
                    borderRadius: RADIUS.chip,
                    padding: "9px 22px",
                    fontFamily: FONT.sans,
                    fontSize: FS.md,
                    fontWeight: on ? 700 : 500,
                    color: on ? t.ink1 : t.ink2,
                    boxShadow: on ? `0 1px 2px ${t.shadowSoft}, 0 6px 14px -8px ${t.shadow}` : "none",
                    cursor: "pointer",
                  }}
                >
                  {x.label}
                </button>
              );
            })}
          </nav>

          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 16 }}>
            <span className="desk-clock" style={{ fontFamily: FONT.mono, fontSize: FS.sm, color: t.ink2 }}>
              {new Date().toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true })}
            </span>
            <button
              onClick={toggleTheme}
              aria-label={dark ? "Switch to light" : "Switch to dark"}
              style={{ background: t.card, border: `1px solid ${t.ink3}`, color: t.ink1, padding: "7px 16px", borderRadius: RADIUS.chip, fontSize: FS.sm, fontWeight: 600, fontFamily: FONT.sans, cursor: "pointer" }}
            >
              {dark ? "Light" : "Dark"}
            </button>
            <a href="/admin/snapshot" style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 4 }}>
              Call PDFs
            </a>
            <a href="/admin/root-cause" style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 4 }}>
              Root cause
            </a>
            <a href="/inbox" style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 4 }}>
              Inbox
            </a>
            <a href="/admin#aaj" style={{ fontFamily: FONT.sans, fontSize: FS.base, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 4 }}>
              New desk
            </a>
            {/* This device stays signed in until this is pressed — the key now
                survives closing the tab. Reload so every tab drops the data it
                had already fetched, not just the key. */}
            {adminKey ? (
              <button
                onClick={() => {
                  clearAdminKey();
                  window.location.reload();
                }}
                style={{ background: "transparent", border: 0, color: t.ink2, padding: 0, fontSize: FS.base, fontFamily: FONT.sans, cursor: "pointer" }}
              >
                Log out
              </button>
            ) : null}
          </span>
        </div>
      </header>

      <div className="desk-body" style={{ maxWidth: 1240, margin: "0 auto", padding: "32px 28px 96px" }}>
        {/* Each tab mounts on its first visit and then stays mounted, only hidden:
            re-mounting the analytics tab on every switch would re-run every call,
            and mounting it before he opens it fired those calls on every load. */}
        <div style={{ display: tab === "today" ? "block" : "none" }}>
          {/* Today asks for the key itself. It used to say "open the Pipeline
              tab once to enter your admin key", which made the screen he opens
              most a dead end from a bookmark or a home-screen shortcut — and a
              blank Today is a big part of why outcomes never got marked. */}
          {mounted.today && (adminKey ? <Today adminKey={adminKey} dark={dark} /> : <KeyGate t={t} />)}
        </div>
        <div style={{ display: onPipeline ? "block" : "none" }}>
          {mounted.pipeline && <Pipeline dark={dark} />}
        </div>
        <div style={{ display: tab === "analytics" ? "block" : "none" }}>
          {mounted.analytics && <AnalyticsDashboard dark={dark} />}
        </div>
        <div style={{ display: tab === "letters" ? "block" : "none" }}>
          {mounted.letters && (adminKey ? <Letters adminKey={adminKey} dark={dark} /> : <KeyGate t={t} />)}
        </div>
      </div>
    </main>
  );
}

/**
 * The key prompt, for whichever tab is opened first. Saving unlocks all tabs.
 *
 * The first thing he sees every morning, so it is the first thing that has to
 * belong to the system. It used to carry six colours of its own — a lavender
 * button and a near-black field — under a warm-paper header, which meant the
 * dashboard introduced itself as two different products before he had typed
 * anything. Now it takes the same tokens as every other surface and follows
 * the theme switch with them.
 */
function KeyGate({ t, label = "Open Today" }: { t: Tokens; label?: string }) {
  const [entry, setEntry] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const k = entry.trim();
        if (k) saveAdminKey(k);
      }}
      className="desk-rise"
      style={{ display: "grid", gap: 14, width: "min(400px,100%)", margin: "64px auto", padding: 32, background: t.card, borderRadius: RADIUS.card, border: `1px solid ${t.hairline}`, boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}` }}
    >
      <label htmlFor="today-key" style={{ color: t.ink1, fontFamily: FONT.serif, fontWeight: 700, fontSize: FS.xl, letterSpacing: "-0.01em" }}>
        Admin key
      </label>
      <input
        id="today-key"
        type="password"
        autoComplete="current-password"
        value={entry}
        onChange={(e) => setEntry(e.target.value)}
        style={{ padding: "13px 18px", borderRadius: RADIUS.chip, border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1, fontSize: FS.md, fontFamily: FONT.sans }}
      />
      <button
        type="submit"
        className="desk-lift"
        style={{ padding: "14px 18px", borderRadius: RADIUS.chip, border: 0, background: t.action, color: t.onAction, fontWeight: 700, fontSize: FS.md, cursor: "pointer", fontFamily: FONT.sans, boxShadow: `0 6px 16px -8px ${t.shadow}` }}
      >
        {label}
      </button>
      <p style={{ margin: 0, color: t.ink2, fontFamily: FONT.sans, fontSize: FS.sm }}>
        This device remembers it until you log out. It unlocks every tab.
      </p>
    </form>
  );
}

/** The theme's colours as custom properties, for desk.css (selection, focus, marker, lift). */
function deskVars(t: Tokens): React.CSSProperties {
  return {
    "--desk-marker": t.marker,
    "--desk-marker-ink": t.markerInk,
    "--desk-ring": t.action,
    "--desk-hairline": t.hairline,
    // Dark mode: the highlighter becomes a full yellow block with dark figures, so light digits never sit on yellow.
    "--desk-mark-ink": t === DARK ? t.markerInk : "inherit",
    "--desk-mark-h": t === DARK ? "100%" : "38%",
    "--desk-e2": `0 2px 4px ${t.shadowSoft}, 0 22px 44px -18px ${t.shadow}`,
  } as React.CSSProperties;
}

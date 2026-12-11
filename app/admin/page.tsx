"use client";

/**
 * /admin — the shell. Four tabs over one URL:
 *
 *   Today      → what to do now
 *   Pipeline   → what is happening with each lead, and what to do next
 *   Analytics  → funnel, ROAS, ad quality, follow-up queue
 *   Letters    → a new client's onboarding letter: draft, PDF, send from Gmail
 *
 * The analytics view is the original /admin page, moved to AnalyticsDashboard
 * verbatim rather than rewritten. Every number in it is load-bearing — ROAS,
 * cost per booking, per-ad lead quality — and replacing a working dashboard to
 * make room for a new one would have cost more than it bought. Its colours were
 * re-skinned onto ./tokens later, so all three tabs now carry the case-file
 * design and one chrome.
 *
 * The tab lives in the URL hash so a reload, a bookmark and the back button all
 * land where you left off. Theme is remembered per device — dark exists for the
 * 6am and late-night reads, and is a designed variant rather than an inversion.
 */

import { useEffect, useState, useCallback } from "react";
import AnalyticsDashboard from "./AnalyticsDashboard";
import Today from "./Today";
import Pipeline from "./Pipeline";
import Letters from "./Letters";
import { LIGHT, DARK, FONT, FS, RADIUS, type Tokens } from "./tokens";
import { readAdminKey, saveAdminKey, clearAdminKey, ADMIN_KEY_EVENT } from "./adminKey";

type Tab = "today" | "pipeline" | "analytics" | "letters";
const THEME_STORE = "admin_theme";

export default function AdminShell() {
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

/** The key prompt, for whichever tab is opened first. Saving unlocks all tabs. */
/**
 * The first thing he sees every morning, so it is the first thing that has to
 * belong to the system. It used to carry six colours of its own — a lavender
 * button and a near-black field — under a warm-paper header, which meant the
 * dashboard introduced itself as two different products before he had typed
 * anything. Now it takes the same tokens as every other surface and follows
 * the theme switch with them.
 */
function KeyGate({ t }: { t: Tokens }) {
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
        Open Today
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

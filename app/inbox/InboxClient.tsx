"use client";

/**
 * Mobile WhatsApp inbox for the Cloud API number.
 *
 * A number registered to the Cloud API cannot be opened in the WhatsApp app —
 * Meta blocks it — so these conversations exist nowhere else. This is the
 * phone-shaped view of them: thread list, media, free-form reply, tags.
 *
 * Installable: public/inbox.webmanifest (linked from app/inbox/page.tsx only)
 * + "Add to Home Screen" gives it an icon and a
 * fullscreen shell, so on Android it behaves like any other chat app.
 *
 * The key lives in localStorage, not sessionStorage like /admin. An installed
 * app that logged you out on every close would not get used, and this is the
 * coach's own phone.
 *
 * Layout: on a phone the list and the conversation are two screens (tap a
 * row, Back to return). From 1000px wide they sit side by side, the list in a
 * 340px column on the left. Both panes are always rendered; the stylesheet
 * below decides which one shows.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readAdminKey, saveAdminKey, clearAdminKey, markOwnerDevice } from "../admin/adminKey";
import { LIGHT, DARK, FONT, FS, RADIUS, EASE, type Tokens } from "../admin/tokens";
import { mediaSrc, useMediaPass, type MediaPass } from "@/app/admin/useMediaPass";
import { canSaveToDrive } from "@/lib/admin-actions";
import { explainFailure } from "@/lib/inbox-thread";

/**
 * The palette is app/admin/tokens.ts, the measured system Today and Pipeline
 * render from. Every colour is mapped by what it means:
 *
 *  - Surfaces: paper under the conversation, card for the list column, the
 *    bars and her bubbles, sunk for read avatars, files and the automatic
 *    messages. Hairlines, not boxes.
 *  - Teal (wine) is movement and links: unread, his own bubbles (the lightest
 *    teal fill), the ↗ out to WhatsApp, links inside a message.
 *  - Send is the one primary action, so it is the /decode red (action).
 *  - A selected filter or an applied tag is ink, not teal. Selection is not
 *    progress.
 *  - Her 24-hour window is neutral while open and amber once closed: a closed
 *    window needs attention, but nothing failed.
 *  - Clay means one thing: something that didn't happen. A send, a load, a
 *    tag save, a rejected key, a message WhatsApp did not deliver.
 *
 * Text is ink1 or ink2 on every surface here; both clear 4.5:1 on paper,
 * card, sunk, his bubble and the amber and clay tints. ink3 draws input
 * boundaries and the disabled Send label only.
 */

/** The dashboard's theme switch: THEME_STORE in app/admin/page.tsx. */
const THEME_STORE = "admin_theme";

/**
 * Dark if the dashboard's switch says so on this device, otherwise whatever
 * the phone itself is set to. The inbox has no switch of its own, and an app
 * added to an iPhone home screen keeps storage of its own, so there it never
 * sees the dashboard's choice and the phone's setting is the only signal.
 */
function wantsDark(): boolean {
  try {
    const chosen = localStorage.getItem(THEME_STORE);
    if (chosen === "dark" || chosen === "light") return chosen === "dark";
  } catch { /* storage blocked: use the phone's setting */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

type WaMessage = {
  ts: string;
  phone: string;
  direction: "in" | "out";
  text: string;
  messageId: string;
  name: string;
  read: boolean;
  mediaId: string;
  mediaType: string;
  mediaMime: string;
  mediaName: string;
  /** Her copy of this attachment in Drive, or null when there is none (media messages only). */
  driveUrl?: string | null;
};

type Thread = {
  phone: string;
  name: string;
  messages: WaMessage[];
  lastTs: string;
  unread: number;
  windowMinutesLeft: number;
  tags: string[];
  /** She replied STOP: no automated message reaches her (your replies still do). */
  optedOut?: boolean;
};

const initials = (name: string, phone: string) => {
  const n = (name || "").trim();
  if (!n) return phone.slice(-2);
  const parts = n.split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || phone.slice(-2);
};

const firstName = (name: string) => (name || "").trim().split(/\s+/)[0] || "";

const clock = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
};

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** One key per calendar day on this device, for the day separators. */
function dayKey(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday", or "Wed 9 Dec" (with the year once it is not this year). */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (sameDay(d, now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return "Yesterday";
  const weekday = d.toLocaleDateString("en-IN", { weekday: "short" });
  const date = d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" as const } : {}),
  });
  return `${weekday} ${date}`;
}

/** The time beside a row in the list: "now", "12m", "3:40 pm", "Yesterday", "Wed", "9 Dec". */
function listStamp(iso: string): string {
  const d = new Date(iso);
  const ms = d.getTime();
  if (Number.isNaN(ms)) return "";
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (sameDay(d, new Date())) return clock(iso);
  const label = dayLabel(iso);
  if (label === "Yesterday") return label;
  if (Date.now() - ms < 6 * 86_400_000) return d.toLocaleDateString("en-IN", { weekday: "short" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/**
 * Who a message is from, read from its stored text for display only. The text
 * itself is never changed.
 *
 *  - his:    a reply he typed (outgoing, no leading label).
 *  - auto:   outgoing text that starts with a bracketed label, which is how the
 *            automations mirror what they sent: "[booking_confirmed_free_v4] …",
 *            "[confirm reply] …", "[precall story video] …".
 *  - failed: "[delivery failed] …", a message WhatsApp did not deliver.
 *  - tap:    her "[tapped: …]" or "[chose: …]" on a button or list.
 *  - her:    anything else she sent; a leading label (an attachment's name)
 *            becomes a small note above it.
 *
 * A "[buttons] A | B" line is lifted out and drawn as the buttons she saw.
 */
type Kind = "his" | "her" | "auto" | "failed" | "tap";
type ReadMessage = { kind: Kind; label: string; raw: string; body: string; buttons: string[] };

const LEAD = /^\[([^\]\n]{1,80})\]\s?/;
const BUTTONS_LINE = /^\[buttons\]\s*(.*)$/i;

/** "booking_confirmed_free_v4" → "booking confirmed free". */
const humanLabel = (raw: string) => raw.replace(/_v\d+$/i, "").replace(/[_]+/g, " ").trim();

function readMessage(m: WaMessage): ReadMessage {
  const text = m.text || "";
  const buttons: string[] = [];
  let body = text;
  if (m.direction === "out") {
    body = text
      .split("\n")
      .filter((line) => {
        const b = line.match(BUTTONS_LINE);
        if (!b) return true;
        buttons.push(...b[1].split("|").map((s) => s.trim()).filter(Boolean));
        return false;
      })
      .join("\n");
  }
  const lead = body.match(LEAD);
  if (m.direction === "out") {
    if (!lead) return { kind: "his", label: "", raw: "", body, buttons };
    const raw = lead[1];
    const rest = body.slice(lead[0].length);
    if (/^delivery failed$/i.test(raw.trim())) {
      // Plain words for the codes the funnel meets (lib/inbox-thread); Meta's own text stays in `raw`'s title.
      const plain = explainFailure(rest);
      return { kind: "failed", label: plain.title, raw: rest.trim(), body: plain.body, buttons };
    }
    return { kind: "auto", label: humanLabel(raw), raw, body: rest, buttons };
  }
  if (lead) {
    const raw = lead[1];
    const rest = body.slice(lead[0].length);
    const tap = raw.match(/^(tapped|chose):\s*([\s\S]*)$/i);
    if (tap) {
      const label = tap[1].toLowerCase() === "chose" ? "Chose from a list" : "Tapped a button";
      return { kind: "tap", label, raw, body: [tap[2].trim(), rest].filter(Boolean).join("\n"), buttons };
    }
    return { kind: "her", label: raw.trim(), raw, body: rest, buttons };
  }
  return { kind: "her", label: "", raw: "", body, buttons };
}

/** One line for the thread list, saying who the last message was from. */
function preview(m: WaMessage | undefined): string {
  if (!m) return "";
  const r = readMessage(m);
  let body = r.body.replace(/\s+/g, " ").trim();
  if (!body && r.buttons.length) body = r.buttons.join(" · ");
  if (!body && m.mediaId) body = "Attachment";
  switch (r.kind) {
    case "his": return `You: ${body}`;
    case "auto": return `Automation · ${r.label}${body ? `: ${body}` : ""}`;
    case "failed": return r.label;
    case "tap": return `${r.label}${body ? `: ${body}` : ""}`;
    default: return r.label ? `${r.label}${body ? `: ${body}` : ""}` : body;
  }
}

/** A web link, or a WhatsApp *bold* run. Links stop before trailing punctuation. */
const RICH = /(https?:\/\/[^\s<>"]*[^\s<>".,:;!?)\]'])|\*(\S(?:[^*\n]*?\S)?)\*/g;

/** Message text with its links clickable and *bold* drawn bold. Line breaks are kept by the container. */
function Rich({ text, t }: { text: string; t: Tokens }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const hit of text.matchAll(RICH)) {
    const at = hit.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (hit[1]) {
      out.push(
        <a key={n++} href={hit[1]} target="_blank" rel="noopener noreferrer"
          style={{ color: t.teal, textDecoration: "underline", textUnderlineOffset: 2, overflowWrap: "anywhere" }}>
          {hit[1]}
        </a>,
      );
    } else {
      out.push(<strong key={n++} style={{ fontWeight: 650 }}>{hit[2]}</strong>);
    }
    last = at + hit[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/**
 * Renders an attachment inline. <img> cannot send headers, so the URL carries a
 * short-lived pass (lib/media-pass.ts), never the admin key itself.
 */
function Media({ m, apiKey, pass, passFailed, phone, clientName, t }: {
  m: WaMessage; apiKey: string; pass: MediaPass | null; passFailed: boolean;
  phone: string; clientName: string; t: Tokens;
}) {
  const src = pass ? mediaSrc(m.mediaId, pass) : "";
  const [failed, setFailed] = useState(false);

  let media: React.ReactNode;
  if (failed) {
    media = (
      <div style={{ fontSize: FS.xs, lineHeight: 1.45, color: t.amber, padding: "4px 0 8px" }}>
        Attachment unavailable — WhatsApp deletes media after about 30 days.
      </div>
    );
  } else if (!src) {
    media = (
      <div style={{ fontSize: FS.xs, lineHeight: 1.45, color: passFailed ? t.clay : t.ink2, padding: "4px 0 8px" }}>
        {passFailed ? "Attachments can't load right now. Retrying every minute." : "Loading attachment…"}
      </div>
    );
  } else if (m.mediaType === "image" || m.mediaType === "sticker") {
    media = (
      <a href={src} target="_blank" rel="noopener noreferrer" className="ib-media" style={{ display: "block", marginBottom: 8 }}>
        {/* next/image cannot sign this request; the bytes come from an
            authenticated proxy, not a public URL. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={m.mediaName || "attachment"}
          onError={() => setFailed(true)}
          style={{ maxWidth: "100%", maxHeight: 420, borderRadius: 12, display: "block" }}
        />
      </a>
    );
  } else if (m.mediaType === "audio") {
    media = <audio controls src={src} style={{ width: "100%", minWidth: 220, marginBottom: 8 }} />;
  } else if (m.mediaType === "video") {
    media = <video controls src={src} style={{ maxWidth: "100%", maxHeight: 420, borderRadius: 12, marginBottom: 8, display: "block" }} />;
  } else {
    // A document, usually her blood report: recessed like a file in a folder,
    // its name in teal because the whole chip is a link.
    media = (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="ib-file"
        style={{
          display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", marginBottom: 8, minHeight: 44,
          background: t.sunk, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.cell, color: t.teal,
          textDecoration: "none", fontSize: FS.sm, fontWeight: 600,
        }}
      >
        <span aria-hidden="true" style={{ fontSize: FS.lg, lineHeight: 1 }}>📄</span>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {m.mediaName || "Open document"}
        </span>
      </a>
    );
  }
  // Under the media even when WhatsApp has deleted it: past 30 days the Drive
  // copy is the only one that still opens.
  return (
    <>
      {media}
      <DriveCopy m={m} apiKey={apiKey} phone={phone} clientName={clientName} t={t} />
    </>
  );
}

/**
 * Her report's copy in Drive, or the button that makes one. Ported from the
 * dashboard's inbox tile (DriveCopy in app/admin/AnalyticsDashboard.tsx) with
 * the same request, the same conditions and the same states, so a report can
 * be filed from the phone too; only the colours are this screen's.
 *
 * Reports are saved automatically as they arrive; this is the fallback for
 * one that arrived before that existed, or while the save failed. One tap,
 * and the route says in words why when it cannot (not a lead, too large,
 * Drive not connected). A failure is clay, because a save he asked for did
 * not happen. Saved is plain ink: among outcomes only a won client is coloured.
 */
function DriveCopy({ m, apiKey, phone, clientName, t }: { m: WaMessage; apiKey: string; phone: string; clientName: string; t: Tokens }) {
  const [savedUrl, setSavedUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  // disabled lands only after a re-render; a double tap must not save twice.
  const inFlight = useRef(false);

  const url = m.driveUrl || savedUrl;
  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        style={{ display: "inline-block", marginBottom: 8, fontSize: FS.xs, fontWeight: 600, color: t.teal, textDecoration: "underline", textUnderlineOffset: 2 }}>
        In Drive
      </a>
    );
  }
  if (!canSaveToDrive(m)) return null;

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/save-report", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": apiKey },
        body: JSON.stringify({
          mediaId: m.mediaId, phone, name: clientName, messageId: m.messageId ?? "",
          mime: m.mediaMime ?? "", filename: m.mediaName ?? "", kind: m.mediaType ?? "", ts: m.ts,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { saved?: boolean; url?: string; reason?: string; hint?: string; error?: string };
      if (res.ok && j.saved) {
        if (j.url) setSavedUrl(j.url);
        else setNote({ text: "Saved to her Drive folder", ok: true });
      } else {
        setNote({ text: j.hint || j.reason || j.error || `HTTP ${res.status}`, ok: false });
      }
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), ok: false });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 8 }}>
      {!note?.ok && (
        <button type="button" onClick={save} disabled={busy} aria-busy={busy} className="ib-chip"
          style={{ ...chip(t), background: t.card, color: t.ink1, borderColor: t.ink3, fontWeight: 600, cursor: busy ? "wait" : "pointer", whiteSpace: "nowrap" }}>
          {busy ? "Saving…" : "Save to Drive"}
        </button>
      )}
      {note && <span style={{ fontSize: FS.xs, lineHeight: 1.4, color: note.ok ? t.ink2 : t.clay, whiteSpace: "normal" }}>{note.text}</span>}
    </div>
  );
}

/**
 * The ground under the inbox: the body, which shows during overscroll and
 * under short screens, and the placeholder colour, which no inline style can
 * reach. Tailwind's preflight sets placeholders to half-strength text, 3.3:1
 * on a card; ink2 is 6.0:1.
 */
function Ground({ t }: { t: Tokens }) {
  return <style>{`body{background:${t.paper};margin:0}[data-inbox] ::placeholder{color:${t.ink2};opacity:1}`}</style>;
}

/**
 * What inline styles cannot do: the two-pane layout, hover, focus rings,
 * transitions and reduced motion. It holds no colour of its own; every colour
 * arrives as a --ib-* custom property set from the tokens on <main>.
 */
const KIT = [
  ".ib-shell{height:100dvh;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);overflow:hidden}",
  ".ib-pane{min-height:0;min-width:0;display:flex;flex-direction:column}",
  ".ib-shell[data-open=\"true\"] .ib-list{display:none}",
  ".ib-shell[data-open=\"false\"] .ib-convo{display:none}",
  "@media (min-width:1000px){.ib-shell{grid-template-columns:340px minmax(0,1fr)}.ib-shell[data-open] .ib-list,.ib-shell[data-open] .ib-convo{display:flex}.ib-back{display:none}}",
  "[data-inbox] :focus-visible{outline:2px solid var(--ib-ring);outline-offset:2px}",
  "[data-inbox] ::selection{background:var(--ib-marker);color:var(--ib-marker-ink)}",
  ".ib-scroll{overscroll-behavior:contain;scrollbar-color:var(--ib-hairline) transparent;-webkit-overflow-scrolling:touch}",
  `.ib-row{transition:background-color .18s ${EASE},box-shadow .2s ${EASE}}`,
  ".ib-row:focus-visible{outline-offset:-3px}",
  ".ib-clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
  `.ib-chip,.ib-icon,.ib-file{transition:background-color .18s ${EASE},border-color .18s ${EASE},color .18s ${EASE}}`,
  `.ib-field{transition:border-color .18s ${EASE},box-shadow .18s ${EASE}}`,
  ".ib-field:focus{border-color:var(--ib-ring);box-shadow:0 0 0 3px var(--ib-ring-soft)}",
  ".ib-field:focus-visible{outline:none}",
  `.ib-send{transition:background-color .18s ${EASE},transform .2s ${EASE},box-shadow .2s ${EASE}}`,
  ".ib-send:not(:disabled):active{background-color:var(--ib-action-press);transform:translateY(1px) scale(.98)}",
  "@media (hover:hover){",
  ".ib-row:hover{background-color:var(--ib-hover)}",
  ".ib-row[aria-current=\"true\"]:hover{background-color:var(--ib-sel)}",
  ".ib-chip:hover,.ib-icon:hover,.ib-file:hover{border-color:var(--ib-ink3)}",
  ".ib-send:not(:disabled):hover{background-color:var(--ib-action-hover);box-shadow:var(--ib-sh2);transform:translateY(-1px)}",
  ".ib-pill:hover{box-shadow:var(--ib-sh2)}",
  "}",
  `@keyframes ib-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}`,
  `.ib-pill{animation:ib-rise .22s ${EASE} both;transition:box-shadow .2s ${EASE}}`,
  `.ib-enter{animation:ib-rise .24s ${EASE} both}`,
  "@keyframes ib-spin{to{transform:rotate(1turn)}}",
  ".ib-spin{animation:ib-spin .8s linear infinite}",
  "@media (pointer:coarse){.ib-tap{min-height:44px}}",
  "@media (prefers-reduced-motion:reduce){[data-inbox] *,[data-inbox] *::before,[data-inbox] *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}",
].join("");

/** Present for screen readers, absent for everyone else. */
const SR_ONLY: React.CSSProperties = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1,
  overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

/** Small line icons, drawn in the colour of the text around them. */
function Icon({ name, size = 20 }: { name: "back" | "refresh" | "out" | "search" | "auto" | "down" | "tap" | "alert" | "chat"; size?: number }) {
  const paths: Record<typeof name, React.ReactNode> = {
    back: <path d="M15 5l-7 7 7 7" />,
    refresh: <><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></>,
    out: <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
    search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>,
    auto: <path d="M13 3L5 13.5h6L10 21l8-10.5h-6L13 3z" />,
    down: <><path d="M12 5v14" /><path d="M6 13l6 6 6-6" /></>,
    tap: <><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10" /><path d="M12 10.5V9a1.5 1.5 0 0 1 3 0v2" /><path d="M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-.5a6 6 0 0 1-5-2.7L5 15.5a1.6 1.6 0 0 1 2.6-1.8L9 15" /></>,
    alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5" /><path d="M12 16.5v.01" /></>,
    chat: <path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-7l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: "none", display: "block" }}>
      {paths[name]}
    </svg>
  );
}

/** The day a run of messages was sent on, between the last message of the day before and the first of this one. */
function DayMark({ label, t }: { label: string; t: Tokens }) {
  return (
    <div role="separator" aria-label={label} style={{ display: "flex", justifyContent: "center", margin: "18px 0 10px", pointerEvents: "none" }}>
      <span style={{
        fontSize: FS.xs, fontWeight: 600, color: t.ink2, background: t.card, border: `1px solid ${t.hairline}`,
        borderRadius: RADIUS.chip, padding: "4px 12px", boxShadow: `0 1px 2px ${t.shadowSoft}`,
      }}>
        {label}
      </span>
    </div>
  );
}

/** The small label at the top of a bubble that is not plain text from him or her. */
function KindLabel({ r, t }: { r: ReadMessage; t: Tokens }) {
  if (!r.label) return null;
  const base: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%",
    fontSize: FS.xs, fontWeight: 600, lineHeight: 1.3, marginBottom: 6,
  };
  if (r.kind === "auto") {
    return (
      <span title={r.raw} style={{ ...base, color: t.ink2, background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.chip, padding: "3px 10px 3px 8px" }}>
        <Icon name="auto" size={14} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Automation · {r.label}</span>
      </span>
    );
  }
  if (r.kind === "failed") {
    return (
      <span title={r.raw} style={{ ...base, color: t.clay }}>
        <Icon name="alert" size={15} />
        {r.label}
      </span>
    );
  }
  if (r.kind === "tap") {
    return (
      <span style={{ ...base, color: t.ink2 }}>
        <Icon name="tap" size={15} />
        {r.label}
      </span>
    );
  }
  return <span style={{ ...base, color: t.ink2, fontStyle: "italic", fontWeight: 500, overflowWrap: "anywhere" }}>{r.label}</span>;
}

export default function InboxClient() {
  const [apiKey, setApiKey] = useState<string>("");
  const { pass: mediaPass, failed: mediaPassFailed } = useMediaPass(apiKey);
  const [keyInput, setKeyInput] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [suggested, setSuggested] = useState<string[]>([]);
  const [openPhone, setOpenPhone] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  // True while he is scrolled up and a newer message has arrived below him.
  const [newBelow, setNewBelow] = useState(false);
  // null until the device has been read. The server cannot know which theme
  // this phone wants, so nothing coloured is rendered before then.
  const [dark, setDark] = useState<boolean | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  // Whether the conversation is scrolled to its newest message.
  const pinned = useRef(true);
  // The conversation and message count last scrolled for.
  const seen = useRef<{ phone: string; count: number }>({ phone: "", count: 0 });

  useEffect(() => {
    let alive = true;
    void (async () => {
      // Deferred a tick: reading storage and setting state synchronously inside
      // an effect cascades a second render before the first has painted.
      await Promise.resolve();
      if (!alive) return;
      let k = "";
      k = readAdminKey();
      if (!alive) return;
      setApiKey(k);
      setDark(wantsDark());
    })();
    return () => { alive = false; };
  }, []);

  // A phone can turn dark at sunset with the app still open. The status bar's
  // theme-color follows it by itself, so the page has to as well.
  useEffect(() => {
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!scheme) return;
    const follow = () => setDark(wantsDark());
    scheme.addEventListener("change", follow);
    return () => scheme.removeEventListener("change", follow);
  }, []);

  // page.tsx colours the status bar by the phone's setting. When the
  // dashboard's switch overrides that, repaint it to this header's surface so
  // the bar never sits in the other theme's colour above the header.
  useEffect(() => {
    if (dark === null) return;
    const header = (dark ? DARK : LIGHT).card;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", header));
  }, [dark]);

  const load = useCallback(async (k: string) => {
    if (!k) return;
    await Promise.resolve(); // callers include effects; never set state in their tick
    setLoading(true);
    setErr("");
    try {
      const [mRes, tRes] = await Promise.all([
        fetch("/api/admin/messages", { headers: { "x-admin-key": k } }),
        fetch("/api/admin/tags", { headers: { "x-admin-key": k } }),
      ]);
      if (mRes.status === 401) {
        setErr("That key was rejected.");
        setApiKey("");
        clearAdminKey();
        return;
      }
      const m = (await mRes.json()) as { threads?: Thread[] };
      const t = (await tRes.json()) as { suggested?: string[] };
      if (mRes.ok) markOwnerDevice();
      setThreads(m.threads ?? []);
      setSuggested(t.suggested ?? []);
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load whenever the key changes — on restore from storage, and on login.
  // load() defers its first setState by a microtask, so the cascading render
  // this rule guards against cannot happen here.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (apiKey) void load(apiKey); }, [apiKey, load]);

  // Poll while the app is in the foreground so a new message appears without a
  // manual pull. Stops when backgrounded — no point burning battery.
  useEffect(() => {
    if (!apiKey) return;
    const tick = () => { if (document.visibilityState === "visible") void load(apiKey); };
    const id = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [apiKey, load]);

  const open = useMemo(
    () => threads.find((t) => t.phone === openPhone) ?? null,
    [threads, openPhone],
  );
  const openKey = open?.phone ?? "";

  // Newest message in view: on opening a conversation, and whenever a new one
  // arrives while he is already at the bottom (or it is his own reply). If he
  // has scrolled up to read, his place is kept and a pill offers the jump.
  useEffect(() => {
    const el = scrollRef.current;
    if (!open || !el) {
      seen.current = { phone: "", count: 0 };
      return;
    }
    const count = open.messages.length;
    const before = seen.current;
    seen.current = { phone: open.phone, count };
    const toEnd = () => { el.scrollTop = el.scrollHeight; };
    if (before.phone !== open.phone) {
      pinned.current = true;
      toEnd();
      return;
    }
    if (count <= before.count) {
      if (pinned.current) toEnd();
      return;
    }
    const newest = open.messages[count - 1];
    if (pinned.current || (newest && readMessage(newest).kind === "his")) {
      toEnd();
      return;
    }
    void Promise.resolve().then(() => setNewBelow(true));
  }, [open]);

  // Images and videos load after the first scroll and push the newest message
  // down; while he is at the bottom, stay there.
  useEffect(() => {
    const el = scrollRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (pinned.current) el.scrollTop = el.scrollHeight; });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [openKey]);

  // The reply box grows with what he types, up to about six lines.
  useEffect(() => {
    const el = draftRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`;
  }, [draft, openKey]);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const t of threads) for (const tag of t.tags) s.add(tag);
    return [...s].sort();
  }, [threads]);

  const visible = useMemo(() => {
    let list = threads;
    if (filter === "Unread") list = threads.filter((t) => t.unread > 0);
    else if (filter === "Open window") list = threads.filter((t) => t.windowMinutesLeft > 0);
    else if (filter !== "All") list = threads.filter((t) => t.tags.includes(filter));
    const q = query.trim().toLowerCase();
    if (!q) return list;
    const digits = q.replace(/\D/g, "");
    return list.filter((t) =>
      (t.name || "").toLowerCase().includes(q) ||
      (digits.length >= 3 && t.phone.includes(digits)) ||
      t.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [threads, filter, query]);

  const openThread = async (t: Thread) => {
    setOpenPhone(t.phone);
    setDraft("");
    setTagDraft("");
    if (t.unread > 0) {
      // Optimistic: clearing the badge should not wait on a round trip.
      setThreads((prev) => prev.map((x) => (x.phone === t.phone ? { ...x, unread: 0 } : x)));
      try {
        await fetch("/api/admin/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-key": apiKey },
          body: JSON.stringify({ phone: t.phone, markRead: true }),
        });
      } catch { /* badge already cleared locally */ }
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || !open || sending) return;
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": apiKey },
        body: JSON.stringify({ phone: open.phone, text }),
      });
      const j = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) { setErr(j.error || "Send failed"); return; }
      setDraft("");
      await load(apiKey);
    } catch {
      setErr("Send failed");
    } finally {
      setSending(false);
    }
  };

  const saveTags = async (phone: string, tags: string[]) => {
    setThreads((prev) => prev.map((t) => (t.phone === phone ? { ...t, tags } : t)));
    try {
      await fetch("/api/admin/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": apiKey },
        body: JSON.stringify({ phone, tags }),
      });
    } catch { setErr("Tag not saved"); }
  };

  /** Opens a row: the pill belongs to the conversation he is leaving. */
  const pick = (th: Thread) => {
    setNewBelow(false);
    void openThread(th);
  };

  const onConvoScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
    pinned.current = atEnd;
    if (atEnd && newBelow) setNewBelow(false);
  };

  const jumpToNewest = () => {
    const el = scrollRef.current;
    if (!el) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: still ? "auto" : "smooth" });
    pinned.current = true;
    setNewBelow(false);
  };

  // Up and down arrows move between rows; Home and End jump to the ends.
  const onListKey = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button.ib-row"));
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home" ? 0
        : e.key === "End" ? rows.length - 1
          : at < 0 ? 0
            : Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    e.preventDefault();
    rows[next]?.focus();
  };

  // ── before the device has been read ──────────────────────────────────────
  // Nothing coloured until the theme is known. The server-rendered key gate
  // used to flash for a moment on every open, saved key or not; in a theme
  // chosen on the device it would flash in the wrong one, white on a phone at
  // night. page.tsx paints the body by the phone's own setting, so this frame
  // is plain ground.
  if (dark === null) return <main data-inbox style={{ minHeight: "100dvh" }} />;

  const t: Tokens = dark ? (DARK as unknown as Tokens) : LIGHT;

  // ── key gate ─────────────────────────────────────────────────────────────
  if (!apiKey) {
    const unlock = () => {
      const k = keyInput.trim();
      if (!k) return;
      saveAdminKey(k);
      setApiKey(k);
    };
    return (
      <main data-inbox style={{ ...page(t, dark), ...kitVars(t), minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, boxSizing: "border-box" }}>
        <Ground t={t} />
        <style href="inbox-kit" precedence="inbox">{KIT}</style>
        <div className="ib-enter" style={{ width: "100%", maxWidth: 380, background: t.card, borderRadius: RADIUS.card, boxShadow: elev(t), padding: "32px 28px", boxSizing: "border-box" }}>
          <div aria-hidden="true" style={{ width: 44, height: 44, borderRadius: "50%", background: t.tealFill1, color: t.teal, display: "grid", placeItems: "center", marginBottom: 16 }}>
            <Icon name="chat" size={22} />
          </div>
          <h1 style={{ fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 600, letterSpacing: "-.015em", lineHeight: 1.15, color: t.ink1, margin: "0 0 8px" }}>Inbox</h1>
          <p style={{ color: t.ink2, fontSize: FS.sm, lineHeight: 1.5, margin: "0 0 20px" }}>
            WhatsApp conversations for your business number.
          </p>
          <label htmlFor="ib-key" style={{ display: "block", fontSize: FS.xs, fontWeight: 600, color: t.ink2, marginBottom: 6 }}>Admin key</label>
          <input
            id="ib-key"
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") unlock(); }}
            placeholder="Admin key"
            className="ib-field"
            style={input(t)}
          />
          <button
            type="button"
            onClick={unlock}
            className="ib-send"
            style={{ ...primaryBtn(t), width: "100%", marginTop: 12 }}
          >
            Open inbox
          </button>
          {err && <p role="alert" style={{ color: t.clay, fontSize: FS.xs, lineHeight: 1.45, margin: "12px 0 0" }}>{err}</p>}
        </div>
      </main>
    );
  }

  // ── the inbox: list and conversation ─────────────────────────────────────
  const totalUnread = threads.reduce((n, th) => n + th.unread, 0);
  const filters = ["All", "Unread", "Open window", ...allTags];
  const canReply = open ? open.windowMinutesLeft > 0 : false;
  const hrs = open ? Math.floor(open.windowMinutesLeft / 60) : 0;
  const mins = open ? open.windowMinutesLeft % 60 : 0;
  const openName = open ? open.name || open.phone : "";

  return (
    <main data-inbox className="ib-shell" data-open={open ? "true" : "false"} style={{ ...page(t, dark), ...kitVars(t) }}>
      <Ground t={t} />
      <style href="inbox-kit" precedence="inbox">{KIT}</style>

      {/* ── list ─────────────────────────────────────────────────────────── */}
      <section className="ib-pane ib-list" aria-label="Conversations" style={{ background: t.card, borderRight: `1px solid ${t.hairline}` }}>
        <header style={{ ...bar(t), borderBottom: "none", paddingBottom: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ fontFamily: FONT.serif, fontWeight: 600, fontSize: FS.xl, letterSpacing: "-.015em", lineHeight: 1.2, margin: 0, color: t.ink1 }}>
              Inbox
            </h1>
            <div aria-live="polite" style={{ fontSize: FS.xs, color: t.ink2, marginTop: 2 }}>
              {loading && !threads.length
                ? "Loading…"
                : totalUnread > 0
                  ? `${totalUnread} unread`
                  : threads.length ? "All caught up" : ""}
            </div>
          </div>
          <button type="button" onClick={() => load(apiKey)} className="ib-icon ib-tap" style={iconBtn(t)} aria-label="Refresh" title="Refresh">
            <span className={loading ? "ib-spin" : undefined} style={{ display: "grid" }}><Icon name="refresh" size={19} /></span>
          </button>
        </header>

        <div style={{ padding: "0 16px 10px" }}>
          <label style={{ position: "relative", display: "block" }}>
            <span style={SR_ONLY}>Search conversations</span>
            <span aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: t.ink2, display: "grid" }}>
              <Icon name="search" size={18} />
            </span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, number or tag"
              className="ib-field"
              style={{ ...input(t), background: t.paper, paddingLeft: 40, minHeight: 44 }}
            />
          </label>
        </div>

        <div role="group" aria-label="Filter conversations" className="ib-scroll" style={{ display: "flex", gap: 6, padding: "0 16px 12px", overflowX: "auto", borderBottom: `1px solid ${t.hairline}`, flex: "none" }}>
          {filters.map((f) => {
            const on = filter === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={on}
                className="ib-chip ib-tap"
                style={{ ...chip(t), flex: "none", whiteSpace: "nowrap", fontWeight: on ? 600 : 500, background: on ? t.ink1 : "transparent", color: on ? t.card : t.ink2, borderColor: on ? t.ink1 : t.hairline }}
              >
                {f}
              </button>
            );
          })}
        </div>

        <div className="ib-scroll" style={{ flex: 1, minHeight: 0, overflowY: "auto", paddingBottom: "env(safe-area-inset-bottom)" }}>
          {err && !open && (
            <div role="alert" style={{ margin: "12px 16px 0", padding: "10px 12px", borderRadius: RADIUS.cell, background: t.clayTint, color: t.clay, fontSize: FS.sm, lineHeight: 1.45, display: "flex", alignItems: "center", gap: 10 }}>
              <Icon name="alert" size={18} />
              <span style={{ flex: 1 }}>{err}</span>
              <button type="button" onClick={() => load(apiKey)} className="ib-chip ib-tap" style={{ ...chip(t), background: t.card, color: t.ink1, borderColor: t.ink3, fontWeight: 600 }}>
                Try again
              </button>
            </div>
          )}

          {!threads.length && loading && (
            <p style={{ color: t.ink2, fontSize: FS.sm, padding: "24px 20px", margin: 0 }}>Loading your conversations…</p>
          )}
          {!threads.length && !loading && !err && (
            <div style={{ padding: "32px 20px", textAlign: "center" }}>
              <p style={{ fontFamily: FONT.serif, fontSize: FS.md, fontWeight: 600, color: t.ink1, margin: "0 0 6px" }}>No conversations yet</p>
              <p style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, margin: 0 }}>New WhatsApp messages appear here on their own.</p>
            </div>
          )}
          {threads.length > 0 && !visible.length && (
            <div style={{ padding: "32px 20px", textAlign: "center" }}>
              <p style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink2, margin: "0 0 12px" }}>No conversation matches.</p>
              <button type="button" onClick={() => { setFilter("All"); setQuery(""); }} className="ib-chip ib-tap" style={{ ...chip(t), color: t.ink1, borderColor: t.ink3, fontWeight: 600 }}>
                Show all
              </button>
            </div>
          )}

          <ul onKeyDown={onListKey} style={{ listStyle: "none", margin: 0, padding: "6px 0" }}>
            {visible.map((th) => {
              const last = th.messages[th.messages.length - 1];
              const selected = th.phone === openPhone;
              const unread = th.unread > 0;
              return (
                <li key={th.phone}>
                  <button
                    type="button"
                    onClick={() => pick(th)}
                    className="ib-row"
                    aria-current={selected ? "true" : undefined}
                    style={row(t, selected)}
                  >
                    {/* Unread is teal for the reason his replies are: something
                        moved. The ring is the 3:1 mark; the fill only softens it. */}
                    <span
                      aria-hidden="true"
                      style={{
                        ...avatar,
                        background: unread ? t.tealFill1 : t.sunk,
                        border: `1.5px solid ${unread ? t.teal : t.hairline}`,
                        color: unread ? t.teal : t.ink2,
                      }}
                    >
                      {initials(th.name, th.phone)}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                      <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontFamily: FONT.serif, fontWeight: 600, fontSize: FS.md, lineHeight: 1.3, color: t.ink1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {th.name || th.phone}
                        </span>
                        <span style={{ marginLeft: "auto", fontSize: FS.xs, fontVariantNumeric: "tabular-nums", color: unread ? t.teal : t.ink2, fontWeight: unread ? 600 : 400, flex: "none" }}>
                          {listStamp(th.lastTs)}
                        </span>
                      </span>
                      <span style={{ display: "flex", alignItems: "flex-start", gap: 8, marginTop: 3 }}>
                        <span className="ib-clamp2" style={{ flex: 1, minWidth: 0, fontSize: FS.sm, lineHeight: 1.4, color: unread ? t.ink1 : t.ink2, fontWeight: unread ? 500 : 400, overflowWrap: "anywhere" }}>
                          {preview(last)}
                        </span>
                        {unread && <span style={badge(t)}>{th.unread}<span style={SR_ONLY}> unread</span></span>}
                      </span>
                      {(th.tags.length > 0 || th.windowMinutesLeft > 0 || th.optedOut) && (
                        <span style={{ display: "flex", gap: 6, marginTop: 7, flexWrap: "wrap" }}>
                          {th.windowMinutesLeft > 0 && (
                            // Open is the normal state, so it is neutral; the dot
                            // is the only mark that it is live.
                            <span style={{ ...miniChip(t), display: "inline-flex", alignItems: "center", gap: 5, fontVariantNumeric: "tabular-nums" }}>
                              <span style={{ width: 6, height: 6, borderRadius: "50%", background: t.teal }} />
                              {Math.floor(th.windowMinutesLeft / 60)}h to reply
                            </span>
                          )}
                          {th.optedOut && <span style={miniChip(t)}>Opted out</span>}
                          {th.tags.map((tag) => <span key={tag} style={{ ...miniChip(t), background: t.sunk }}>{tag}</span>)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* ── conversation ─────────────────────────────────────────────────── */}
      <section className="ib-pane ib-convo" aria-label={open ? `Conversation with ${openName}` : "Conversation"} style={{ background: t.paper, position: "relative" }}>
        {!open ? (
          <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 32 }}>
            <div style={{ maxWidth: 340, textAlign: "center" }}>
              <div aria-hidden="true" style={{ width: 52, height: 52, borderRadius: "50%", background: t.card, boxShadow: elev(t), color: t.teal, display: "grid", placeItems: "center", margin: "0 auto 16px" }}>
                <Icon name="chat" size={24} />
              </div>
              <p style={{ fontFamily: FONT.serif, fontSize: FS.lg, fontWeight: 600, color: t.ink1, margin: "0 0 6px" }}>Pick a conversation</p>
              <p style={{ fontSize: FS.sm, lineHeight: 1.55, color: t.ink2, margin: 0 }}>
                Her messages, your replies and the automatic messages all show here, newest at the bottom.
              </p>
            </div>
          </div>
        ) : (
          <>
            <header style={{ ...bar(t), gap: 10 }}>
              <button type="button" onClick={() => setOpenPhone(null)} className="ib-back ib-icon ib-tap" style={{ ...iconBtn(t), border: "none" }} aria-label="Back to all conversations">
                <Icon name="back" size={22} />
              </button>
              <span aria-hidden="true" style={{ ...avatar, width: 40, height: 40, fontSize: FS.xs, background: t.sunk, border: `1px solid ${t.hairline}`, color: t.ink2 }}>
                {initials(open.name, open.phone)}
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 style={{ fontFamily: FONT.serif, fontWeight: 600, fontSize: FS.lg, lineHeight: 1.25, margin: 0, color: t.ink1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {openName}
                </h2>
                <div style={{ fontSize: FS.xs, lineHeight: 1.4, color: canReply ? t.ink2 : t.amber, fontWeight: canReply ? 400 : 600, fontVariantNumeric: "tabular-nums", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {canReply ? `Reply window open · ${hrs}h ${mins}m left` : "Reply window closed · template only"}
                  {open.optedOut ? " · opted out of automatic messages" : ""}
                </div>
              </div>
              <a href={`https://wa.me/${open.phone}`} target="_blank" rel="noopener noreferrer" className="ib-icon ib-tap" style={{ ...iconBtn(t), color: t.teal }} aria-label="Open in WhatsApp" title="Open in WhatsApp">
                <Icon name="out" size={19} />
              </a>
            </header>

            {/* tags */}
            <div style={{ padding: "8px 16px 10px", borderBottom: `1px solid ${t.hairline}`, background: t.card, flex: "none" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", maxWidth: 880, margin: "0 auto" }}>
                {open.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => saveTags(open.phone, open.tags.filter((x) => x !== tag))}
                    className="ib-chip ib-tap"
                    aria-label={`Remove tag ${tag}`}
                    style={{ ...chip(t), background: t.ink1, color: t.card, borderColor: t.ink1, fontWeight: 600 }}
                  >
                    {tag} <span aria-hidden="true" style={{ marginLeft: 4 }}>✕</span>
                  </button>
                ))}
                <input
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    const v = tagDraft.trim();
                    if (!v) return;
                    saveTags(open.phone, [...open.tags, v]);
                    setTagDraft("");
                  }}
                  placeholder="+ tag"
                  aria-label="Add a tag, then press Enter"
                  className="ib-field ib-tap"
                  style={{ ...chip(t), width: 96, background: "transparent", color: t.ink1, borderColor: t.ink3, cursor: "text", fontSize: FS.md, padding: "4px 12px" }}
                />
                {suggested.filter((s) => !open.tags.includes(s)).slice(0, 5).map((s) => (
                  <button key={s} type="button" onClick={() => saveTags(open.phone, [...open.tags, s])} className="ib-chip ib-tap" style={chip(t)}>
                    + {s}
                  </button>
                ))}
              </div>
            </div>

            {/* messages */}
            <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", flexDirection: "column" }}>
              <div ref={scrollRef} onScroll={onConvoScroll} className="ib-scroll" style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
                <div role="log" aria-label={`Messages with ${openName}`} style={{ maxWidth: 880, margin: "0 auto", padding: "4px 16px 20px", boxSizing: "border-box" }}>
                  {!open.messages.length && (
                    <p style={{ textAlign: "center", color: t.ink2, fontSize: FS.sm, margin: "32px 0" }}>No messages in this conversation yet.</p>
                  )}
                  {open.messages.map((m, i) => {
                    const prev = open.messages[i - 1];
                    const day = dayKey(m.ts);
                    const newDay = !!day && (!prev || dayKey(prev.ts) !== day);
                    const r = readMessage(m);
                    const mine = m.direction === "out";
                    const grouped = !newDay && !!prev && prev.direction === m.direction && readMessage(prev).kind === r.kind;
                    const who = r.kind === "his" ? "You · " : r.kind === "auto" ? "Sent automatically · " : "";
                    return (
                      <Fragment key={m.messageId || `${m.ts}-${i}`}>
                        {newDay && <DayMark label={dayLabel(m.ts)} t={t} />}
                        <div style={{ display: "flex", flexDirection: "column", alignItems: mine ? "flex-end" : "flex-start", marginTop: grouped ? 6 : 14 }}>
                          <div style={bubble(r.kind, t)}>
                            <KindLabel r={r} t={t} />
                            {m.mediaId && <Media m={m} apiKey={apiKey} phone={open.phone} clientName={open.name} t={t} pass={mediaPass} passFailed={mediaPassFailed} />}
                            {r.body && (
                              <div style={{ fontSize: FS.base, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: r.kind === "auto" ? t.ink2 : t.ink1 }}>
                                <Rich text={r.body} t={t} />
                              </div>
                            )}
                            {r.buttons.length > 0 && (
                              <div style={{ marginTop: r.body ? 10 : 0 }}>
                                <div style={{ fontSize: FS.xs, color: t.ink2, marginBottom: 6 }}>Buttons she sees</div>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                  {r.buttons.map((b, j) => (
                                    <span key={`${b}-${j}`} style={{ fontSize: FS.xs, fontWeight: 600, color: t.teal, background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.chip, padding: "5px 12px" }}>
                                      {b}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          <div style={{ fontSize: FS.xs, color: t.ink2, fontVariantNumeric: "tabular-nums", margin: "4px 6px 0" }}>
                            {who}{clock(m.ts)}
                          </div>
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              </div>

              {newBelow && (
                <button type="button" onClick={jumpToNewest} className="ib-pill ib-tap"
                  style={{
                    position: "absolute", left: "50%", bottom: 16, transform: "translateX(-50%)", zIndex: 5,
                    display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 16px", minHeight: 40,
                    border: "none", borderRadius: RADIUS.chip, background: t.teal, color: t.card,
                    fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 600, cursor: "pointer",
                    boxShadow: `0 1px 2px ${t.shadowSoft}, 0 8px 20px -8px ${t.shadow}`,
                  }}>
                  New messages <Icon name="down" size={16} />
                </button>
              )}
            </div>

            {/* reply */}
            <div
              style={{
                // A shut window is attention, not failure: amber's tint, not clay's.
                borderTop: `1px solid ${canReply ? t.hairline : `${t.amber}55`}`,
                background: canReply ? t.card : t.amberTint,
                padding: 12, paddingBottom: "calc(12px + env(safe-area-inset-bottom))",
                flex: "none",
              }}
            >
              <div style={{ maxWidth: 880, margin: "0 auto" }}>
                {err && (
                  <div role="alert" style={{ display: "flex", alignItems: "center", gap: 8, color: t.clay, background: t.clayTint, borderRadius: RADIUS.cell, padding: "8px 12px", fontSize: FS.sm, lineHeight: 1.4, marginBottom: 10 }}>
                    <Icon name="alert" size={17} />
                    {err}
                  </div>
                )}
                {canReply ? (
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
                    <label htmlFor="ib-draft" style={SR_ONLY}>Reply to {openName}</label>
                    <textarea
                      id="ib-draft"
                      ref={draftRef}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={`Reply to ${firstName(open.name) || "her"}…`}
                      rows={1}
                      className="ib-field"
                      style={{ ...input(t), flex: 1, resize: "none", minHeight: 48, maxHeight: 168, lineHeight: 1.45, marginBottom: 0, borderRadius: 14, background: t.paper }}
                    />
                    <button
                      type="button"
                      onClick={send}
                      disabled={sending || !draft.trim()}
                      aria-busy={sending}
                      className="ib-send"
                      style={sendBtn(t, sending || !draft.trim())}
                    >
                      {sending ? (
                        <>
                          <span className="ib-spin" aria-hidden="true" style={{ width: 16, height: 16, boxSizing: "border-box", borderRadius: "50%", border: "2px solid currentColor", borderRightColor: "transparent" }} />
                          Sending
                        </>
                      ) : "Send"}
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <span style={{ color: t.amber, marginTop: 1 }}><Icon name="alert" size={20} /></span>
                    <div>
                      <p style={{ fontSize: FS.sm, fontWeight: 600, color: t.amber, margin: "0 0 3px" }}>Her 24-hour window has closed</p>
                      <p style={{ fontSize: FS.sm, lineHeight: 1.5, color: t.ink1, margin: 0 }}>
                        WhatsApp no longer allows a typed reply. Send an approved template from
                        the desktop dashboard. The window opens again as soon as she writes to you.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

// Styles take the tokens as an argument, so one set serves both themes.
const page = (t: Tokens, dark: boolean): React.CSSProperties => ({
  background: t.paper, color: t.ink1, margin: 0, fontFamily: FONT.sans,
  // Native controls (audio, video, scrollbars) follow the theme, not the OS.
  colorScheme: dark ? "dark" : "light",
  WebkitFontSmoothing: "antialiased",
});
/** The custom properties KIT reads: every colour it uses, from the tokens. */
const kitVars = (t: Tokens): React.CSSProperties => ({
  "--ib-ring": t.teal,
  "--ib-ring-soft": `${t.teal}2E`,
  "--ib-hover": t.paper,
  "--ib-sel": t.sunk,
  "--ib-ink3": t.ink3,
  "--ib-hairline": t.hairline,
  "--ib-action-hover": t.actionHover,
  "--ib-action-press": t.actionPress,
  "--ib-marker": t.marker,
  "--ib-marker-ink": t.markerInk,
  "--ib-sh2": `0 2px 4px ${t.shadowSoft}, 0 14px 28px -12px ${t.shadow}`,
} as React.CSSProperties);
/** A resting card, in the theme's own shadow (ELEV e1's shape). */
const elev = (t: Tokens) => `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`;
const bar = (t: Tokens): React.CSSProperties => ({
  display: "flex", alignItems: "center", gap: 8,
  padding: "calc(12px + env(safe-area-inset-top)) 16px 12px",
  borderBottom: `1px solid ${t.hairline}`, background: t.card,
  flex: "none", zIndex: 10,
});
const row = (t: Tokens, selected: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "flex-start", gap: 12, width: "100%", boxSizing: "border-box",
  padding: "12px 14px", background: selected ? t.sunk : "transparent",
  // The selected row is outlined all round; every other row keeps the same
  // 1px of space, so the list does not shift when the selection moves.
  border: `1px solid ${selected ? t.ink3 : "transparent"}`, borderRadius: RADIUS.cell,
  color: t.ink1, cursor: "pointer", textAlign: "left", fontFamily: FONT.sans, minHeight: 72,
});
const avatar: React.CSSProperties = {
  width: 44, height: 44, borderRadius: "50%", flex: "none", boxSizing: "border-box",
  display: "grid", placeItems: "center", fontSize: FS.sm, fontWeight: 600, fontFamily: FONT.sans,
};
const badge = (t: Tokens): React.CSSProperties => ({
  background: t.teal, color: t.card, fontSize: FS.xs, fontWeight: 700, lineHeight: 1,
  fontVariantNumeric: "tabular-nums", minWidth: 22, height: 22, boxSizing: "border-box",
  display: "inline-grid", placeItems: "center",
  borderRadius: RADIUS.chip, padding: "0 7px", flex: "none", marginTop: 1,
});
const chip = (t: Tokens): React.CSSProperties => ({
  fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.2, padding: "7px 13px", minHeight: 34, boxSizing: "border-box",
  borderRadius: RADIUS.chip, border: `1px solid ${t.hairline}`, background: "transparent", color: t.ink2, cursor: "pointer",
  display: "inline-flex", alignItems: "center",
});
const miniChip = (t: Tokens): React.CSSProperties => ({
  fontSize: FS.xs, lineHeight: 1.3, padding: "2px 9px", borderRadius: RADIUS.chip,
  border: `1px solid ${t.hairline}`, color: t.ink2,
});
const input = (t: Tokens): React.CSSProperties => ({
  width: "100%", boxSizing: "border-box", padding: "12px 14px", borderRadius: RADIUS.cell,
  // ink3, not the hairline: a field is a boundary he has to find, and the
  // hairline is 1.2:1 on purpose. ink3 clears the 3:1 a boundary needs.
  border: `1px solid ${t.ink3}`, background: t.card, color: t.ink1,
  fontFamily: FONT.sans,
  fontSize: 16, // 16px stops Android/iOS zooming the page on focus
  outline: "none",
});
const primaryBtn = (t: Tokens): React.CSSProperties => ({
  minHeight: 48, padding: "12px 20px", borderRadius: RADIUS.chip, border: "none",
  background: t.action, color: t.onAction, fontFamily: FONT.sans, fontWeight: 600, fontSize: FS.base, cursor: "pointer",
  boxShadow: `0 1px 2px ${t.shadowSoft}, 0 6px 16px -8px ${t.shadow}`,
});
/** Send: the one red button. Disabled is recessed sand with quiet ink, never a faded red. */
const sendBtn = (t: Tokens, disabled: boolean): React.CSSProperties => ({
  ...primaryBtn(t),
  flex: "none", minWidth: 96, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
  ...(disabled ? { background: t.sunk, color: t.ink3, boxShadow: "none", cursor: "not-allowed", border: `1px solid ${t.hairline}` } : {}),
});
const iconBtn = (t: Tokens): React.CSSProperties => ({
  width: 44, height: 44, borderRadius: RADIUS.chip, border: `1px solid ${t.hairline}`, boxSizing: "border-box",
  background: "transparent", color: t.ink1, cursor: "pointer", padding: 0,
  display: "grid", placeItems: "center", textDecoration: "none", flex: "none",
});
/**
 * His replies, her messages and the automatic ones, told apart at a glance:
 * his are the lightest teal on the right, hers are white cards on the left,
 * automatic ones are recessed sand with a dashed edge on the right, and an
 * undelivered one sits on the clay tint.
 */
const bubble = (kind: Kind, t: Tokens): React.CSSProperties => {
  const base: React.CSSProperties = {
    maxWidth: "min(82%, 65ch)", minWidth: 0, boxSizing: "border-box",
    padding: "10px 14px", borderRadius: 18, color: t.ink1,
  };
  switch (kind) {
    case "his":
      return { ...base, background: t.tealFill1, border: `1px solid ${t.tealFill1}`, borderBottomRightRadius: 6 };
    case "auto":
      return { ...base, background: t.sunk, border: `1px dashed ${t.ink3}`, borderBottomRightRadius: 6 };
    case "failed":
      return { ...base, background: t.clayTint, border: `1px solid ${t.clay}55`, borderBottomRightRadius: 6 };
    default:
      // Hers is a card on the paper, edged with a hairline because white on
      // paper is a 1.1:1 lift a bright screen washes out.
      return { ...base, background: t.card, border: `1px solid ${t.hairline}`, borderBottomLeftRadius: 6, boxShadow: `0 1px 2px ${t.shadowSoft}` };
  }
};

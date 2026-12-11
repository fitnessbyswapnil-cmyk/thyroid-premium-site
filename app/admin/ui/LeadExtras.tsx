"use client";

/**
 * Two small pieces every lead row on the desk shows:
 *
 *   ScoreChip     her Lead score out of 100 with its band (Hot, Warm, Cool):
 *                 how likely she is to start, from her quiz answers and what
 *                 she did after. A click opens the parts that make it up, each
 *                 as points got out of points possible with a thin bar.
 *                 "No lead score" in quiet ink when she has none.
 *   ReportButton  one click to read the report she sent. A report already in
 *                 her Drive folder opens there; one the save job has not
 *                 copied yet opens straight from WhatsApp through
 *                 /api/admin/media with a short-lived pass (the admin key
 *                 never goes into a URL). Nothing when she sent none.
 */
import { useId, useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "../tokens";
import { mediaSrc, type MediaPass } from "../useMediaPass";
import { Button } from "./Button";

export type LeadBand = "Hot" | "Warm" | "Cool";
export type LeadPart = { id: string; label: string; got: number; max: number };

const LEAD_SCORE_TITLE = "Lead score: how likely she is to start, from her quiz answers and what she did after";

/** Text, ground, border and part-bar fill for each band: Hot red, Warm amber, Cool neutral. */
function bandColours(t: Tokens, band: LeadBand | undefined) {
  if (band === "Hot") return { ink: t.clay, bg: t.clayTint, border: t.clayTint, bar: t.clay };
  if (band === "Warm") return { ink: t.amber, bg: t.amberTint, border: t.amberTint, bar: t.amber };
  return { ink: t.ink2, bg: t.card, border: t.hairline, bar: t.ink3 };
}

export function ScoreChip({ t, score, band, parts }: {
  t: Tokens;
  score: number | null | undefined;
  band?: LeadBand | null;
  parts?: LeadPart[] | null;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (typeof score !== "number") {
    return (
      <span title={LEAD_SCORE_TITLE} style={{ flex: "none", fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.4, color: t.ink3, whiteSpace: "nowrap" }}>
        No lead score
      </span>
    );
  }

  const c = bandColours(t, band ?? undefined);
  const shown = (parts ?? []).filter((p) => p.max > 0);

  return (
    <span style={{ position: "relative", display: "inline-flex", flexDirection: "column", alignItems: "flex-start", flex: "none", maxWidth: "100%" }}>
      <button
        type="button"
        title={LEAD_SCORE_TITLE}
        aria-label={`${LEAD_SCORE_TITLE}. ${score} out of 100${band ? `, ${band}` : ""}. ${open ? "Hide" : "Show"} the parts.`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32,
          padding: "4px 12px", borderRadius: RADIUS.chip, cursor: "pointer",
          background: c.bg, border: `1px solid ${c.border}`, color: c.ink,
          fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.4, whiteSpace: "nowrap",
        }}
      >
        Lead score
        <strong style={{ fontSize: FS.sm, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{score}/100</strong>
        {band ? (
          <>
            <span aria-hidden="true">·</span>
            <span style={{ fontWeight: 700 }}>{band}</span>
          </>
        ) : null}
        <span aria-hidden="true" style={{ fontSize: 10, transform: open ? "rotate(180deg)" : "none" }}>▾</span>
      </button>
      {open ? (
        <span
          id={panelId}
          role="group"
          aria-label="Lead score parts"
          style={{
            // Floats under the chip, so opening it never moves the rest of the card.
            position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 20,
            display: "grid", gap: 8, width: 260, maxWidth: "80vw", padding: "10px 12px",
            borderRadius: RADIUS.cell, background: t.card, border: `1px solid ${t.hairline}`,
            boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
            fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.4, color: t.ink2,
          }}
        >
          {shown.length === 0 ? (
            <span style={{ color: t.ink3 }}>No parts to show.</span>
          ) : (
            shown.map((p) => {
              const pct = Math.max(0, Math.min(100, (p.got / p.max) * 100));
              return (
                <span key={p.id} style={{ display: "grid", gap: 3 }}>
                  <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                    <span>{p.label}</span>
                    <span style={{ color: t.ink1, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {p.got}/{p.max}
                    </span>
                  </span>
                  <span aria-hidden="true" style={{ display: "block", height: 4, borderRadius: 2, background: t.sunk, overflow: "hidden" }}>
                    <span style={{ display: "block", height: "100%", width: `${pct}%`, background: c.bar }} />
                  </span>
                </span>
              );
            })
          )}
        </span>
      ) : null}
    </span>
  );
}

type Saved = { url: string; count: number } | null | undefined;
type Pending = { mediaId: string; count: number } | null | undefined;

export function ReportButton({ t, adminKey, name, report, reportPending, size = "sm" }: {
  t: Tokens;
  adminKey: string;
  name: string;
  report: Saved;
  reportPending: Pending;
  size?: "sm" | "md";
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const who = name || "her";

  if (report?.url) {
    return (
      <Button t={t} variant="secondary" size={size} href={report.url} target="_blank" title="Opens the newest report she sent, in her Drive folder" ariaLabel={`View ${who}'s report`}>
        {report.count > 1 ? `View report (${report.count})` : "View report"}
      </Button>
    );
  }
  if (!reportPending?.mediaId) return null;

  // The tab opens inside the click, so the browser does not block it; it is
  // pointed at the report once the pass arrives.
  const open = async () => {
    if (busy) return;
    setFailed(false);
    const tab = window.open("", "_blank");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/media-pass", { method: "POST", headers: { "x-admin-key": adminKey } });
      if (!res.ok) throw new Error(`media-pass ${res.status}`);
      const j = (await res.json()) as MediaPass;
      const src = mediaSrc(reportPending.mediaId, { exp: j.exp, sig: j.sig });
      if (tab) {
        tab.opener = null;
        tab.location.href = src;
      } else {
        window.location.assign(src);
      }
    } catch {
      tab?.close();
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      t={t}
      variant="secondary"
      size={size}
      busy={busy}
      status={failed ? "failed" : undefined}
      onClick={() => void open()}
      title="Not in her Drive folder yet: opens straight from WhatsApp"
      ariaLabel={`View ${who}'s report`}
    >
      {failed ? "Could not open, try again" : reportPending.count > 1 ? `View report (${reportPending.count})` : "View report"}
    </Button>
  );
}

"use client";

/**
 * Two small pieces every lead row on the desk shows:
 *
 *   ScoreChip     her quiz "Thyroid Score" out of 100, the number her own
 *                 result screen showed her. Nothing when she has none.
 *   ReportButton  one click to read the report she sent. A report already in
 *                 her Drive folder opens there; one the save job has not
 *                 copied yet opens straight from WhatsApp through
 *                 /api/admin/media with a short-lived pass (the admin key
 *                 never goes into a URL). Nothing when she sent none.
 */
import { useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "../tokens";
import { mediaSrc, type MediaPass } from "../useMediaPass";
import { Button } from "./Button";

export function ScoreChip({ t, score }: { t: Tokens; score: number | null | undefined }) {
  if (typeof score !== "number") return null;
  return (
    <span
      title="Her quiz score out of 100: the number her result showed her"
      style={{
        display: "inline-flex", alignItems: "baseline", gap: 4, flex: "none",
        padding: "3px 10px", borderRadius: RADIUS.chip,
        background: t.sunk, border: `1px solid ${t.hairline}`,
        fontFamily: FONT.sans, fontSize: FS.xs, lineHeight: 1.4, color: t.ink2, whiteSpace: "nowrap",
      }}
    >
      Score
      <strong style={{ fontFamily: FONT.serif, fontSize: FS.sm, fontWeight: 700, color: t.ink1, fontVariantNumeric: "tabular-nums" }}>{score}</strong>
      <span aria-hidden="true">/100</span>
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

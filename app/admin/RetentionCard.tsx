"use client";

/**
 * Retention, report only: a block in Today's settings (WA-06).
 *
 * One button. Pressing it asks GET /api/admin/retention how many old message
 * rows and report folders belong to women who are not clients, and shows the
 * count and, behind a tap, a list of first names with the last four digits.
 * Nothing is read until he presses it, and the press changes nothing: there
 * is no switch here and no way to clear or move anything from this card.
 *
 * Imports only TYPES from lib/retention.
 */
import { useRef, useState } from "react";
import type { RetentionReport } from "@/lib/retention";
import { readAdminKey } from "./adminKey";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";

type Reply = { ok?: boolean; report?: RetentionReport; checkedAt?: string; hint?: string; error?: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function RetentionCard(p: { t: Tokens; apiKey?: string }) {
  const { t } = p;
  const [report, setReport] = useState<RetentionReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  const check = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/admin/retention", {
        headers: { "x-admin-key": p.apiKey ?? readAdminKey() },
        cache: "no-store",
      });
      const j = (await r.json().catch(() => ({}))) as Reply;
      if (!r.ok || !j.ok || !j.report) throw new Error(j.hint || j.error || `HTTP ${r.status}`);
      setReport(j.report);
    } catch (e) {
      setReport(null);
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const small: React.CSSProperties = { fontSize: FS.base, lineHeight: 1.5, color: t.ink2 };
  const kept = report?.kept;

  return (
    <section aria-label="Retention" aria-busy={busy}>
      <div style={{ fontFamily: FONT.sans, fontSize: FS.md, fontWeight: 600, lineHeight: 1.2, color: t.ink1 }}>Retention</div>
      <div style={{ fontSize: FS.base, lineHeight: 1.5, marginTop: 8, color: t.ink2 }}>
        Report only. This counts what is old and does not belong to a client. It clears nothing and moves nothing.
      </div>
      <div style={{ marginTop: 16 }}>
        <Button t={t} variant="secondary" size="md" busy={busy} onClick={() => void check()}>
          {report ? "Check again" : "Check now"}
        </Button>
      </div>

      {error && (
        <div role="alert" style={{ marginTop: 12, fontSize: FS.base, lineHeight: 1.5, color: t.clay }}>
          The check did not finish ({error}). Nothing was changed.
        </div>
      )}

      {report && (
        <div style={{ marginTop: 16, background: t.sunk, borderRadius: RADIUS.cell, padding: 16 }}>
          <div style={{ fontSize: FS.base, fontWeight: 600, lineHeight: 1.5, color: t.ink1 }}>{report.line}</div>
          {kept && (
            <div style={{ ...small, marginTop: 6 }}>
              Kept and not listed: {kept.client + kept.part_payment} who paid, {kept.upcoming_booking} with a call
              booked, {kept.recent} active in the last {report.limits.nonClientDays} days
              {kept.unreadable_date > 0 ? `, ${kept.unreadable_date} with a date that could not be read` : ""}.
            </div>
          )}
          {report.list.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer", fontSize: FS.base, fontWeight: 600, color: t.teal, padding: "10px 0", minHeight: 24 }}>
                Show the list ({report.people})
              </summary>
              <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0 }}>
                {report.list.map((row, i) => (
                  <li key={`${row.who}-${i}`} style={{ ...small, borderTop: `1px solid ${t.hairline}`, padding: "10px 0" }}>
                    <span style={{ fontWeight: 600, color: t.ink1 }}>{row.who}</span>
                    {row.lastActive ? ` · last active ${row.lastActive}` : ""}
                    {row.messageRows ? ` · ${row.messageRows} message rows` : ""}
                    {row.folder ? ` · report folder${row.folder === "unmatched" ? " (Unmatched)" : ""}` : ""}
                  </li>
                ))}
              </ul>
              {report.more > 0 && <div style={{ ...small, marginTop: 8 }}>and {report.more} more.</div>}
            </details>
          )}
        </div>
      )}
    </section>
  );
}

export default RetentionCard;

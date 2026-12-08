/**
 * lib/thyrowell-note.ts — what /admin says about the ThyroWell result that
 * /api/admin/mark returns beside `meta` when a win is marked (see
 * lib/thyrowell-provision.ts). Kept apart from that module, with no imports,
 * because the dashboard is a client component and must not pull in the
 * Sheets code.
 *
 * Short and plain on purpose: it sits on one line under "→ Meta ✓".
 */
export type ThyrowellReply = {
  status?: string;
  earlier?: boolean;
  warning?: string;
  error?: string;
  reason?: string;
  unstamped?: boolean;
};

export type ThyrowellNote = {
  text: string;
  /** ok = she has her account; neutral = nothing to do; bad = the coach has to act. */
  tone: "ok" | "neutral" | "bad";
  /** Longer explanation for a tooltip. */
  detail: string;
  /**
   * Show "Retry" (POST /api/admin/mark field "thyrowell"). Only where another
   * try can change the answer: no email (after she is added), refused details
   * (after they are fixed), a failure, or an account whose stamp did not land.
   */
  retry: boolean;
};

export function thyrowellNote(r: ThyrowellReply | null | undefined): ThyrowellNote | null {
  if (!r || !r.status) return null;
  const base = baseNote(r);
  return { ...base, retry: canRetryThyrowell(r) };
}

/** PURE. True for no_email, invalid, failed, and for any result that came back unstamped. */
export function canRetryThyrowell(r: ThyrowellReply | null | undefined): boolean {
  if (!r || !r.status) return false;
  return r.status === "no_email" || r.status === "invalid" || r.status === "failed" || r.unstamped === true;
}

function baseNote(r: ThyrowellReply): Omit<ThyrowellNote, "retry"> {
  switch (r.status) {
    case "invited":
      return r.earlier
        ? { text: "ThyroWell: invite sent earlier", tone: "neutral", detail: "ThyroWell already had her from an earlier mark. No second invite." }
        : {
            text: "ThyroWell: invite sent",
            tone: "ok",
            detail: r.warning ? `Account created and invite emailed. Note: ${r.warning}` : "Account created and invite emailed.",
          };
    case "exists":
      return { text: "ThyroWell: already had an account", tone: "neutral", detail: "She already had a ThyroWell account, so no new invite was sent." };
    case "no_email":
      return { text: "ThyroWell: add her email, then retry", tone: "bad", detail: "Her row has no email, so ThyroWell was not asked." };
    case "invalid":
      return { text: "ThyroWell: details refused, fix them, then retry", tone: "bad", detail: r.error || "ThyroWell refused her details." };
    case "not_configured":
      return { text: "ThyroWell: not connected", tone: "neutral", detail: "THYROWELL_PROVISION_URL / THYROWELL_PROVISION_SECRET are not set on the worker." };
    default:
      return { text: "ThyroWell: failed, try again", tone: "bad", detail: r.reason ? `ThyroWell did not confirm (${r.reason}).` : "ThyroWell did not confirm." };
  }
}

/**
 * What "Retry" does: POST /api/admin/mark { row, field: "thyrowell" }, which
 * only asks ThyroWell again (no amount, no dates, no Meta), and the line to
 * show for the answer. Never throws.
 */
export async function retryThyrowell(
  adminKey: string,
  row: number,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<ThyrowellNote> {
  try {
    const res = await fetcher("/api/admin/mark", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-key": adminKey },
      body: JSON.stringify({ row, field: "thyrowell" }),
    });
    const json = (await res.json().catch(() => null)) as { thyrowell?: ThyrowellReply; error?: string } | null;
    if (res.status === 400 && json?.error === "not_closed") {
      return { text: "ThyroWell: no paid amount on this row, mark the win first", tone: "bad", detail: "Only a paying client is given a ThyroWell account.", retry: false };
    }
    return thyrowellNote(json?.thyrowell) ?? thyrowellNote({ status: "failed", reason: `http_${res.status}` })!;
  } catch {
    return thyrowellNote({ status: "failed", reason: "network" })!;
  }
}

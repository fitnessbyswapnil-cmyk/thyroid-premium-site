/**
 * lib/inbox-thread.ts — PURE. How one WhatsApp thread is put in order for the
 * inbox, and what a "Not delivered" line says.
 *
 * ORDER: by the moment each message happened (Date.parse), not by the text of
 * its timestamp. Rows reach the Messages tab from different writers, and a
 * failure line written from Meta's status carries its own time format, so a
 * text sort could put today's failure above yesterday's messages.
 *
 * ONE LINE PER FAILURE: Meta can report the same failed message more than once
 * (its webhook retries), and each report used to add a "[delivery failed]"
 * row. Rows for the same message id, or with the same text in the same
 * minute when there is no id, are shown once. The stored rows are unchanged.
 */

export type ThreadRow = { ts: string; direction: "in" | "out"; text: string; messageId: string };

const FAILED = /^\[delivery failed\]/i;

const timeOf = (ts: string): number => {
  const n = Date.parse(ts);
  return Number.isFinite(n) ? n : NaN;
};

/** The thread in time order, each failure once. A row with no readable time keeps its place after the dated ones. */
export function orderThread<T extends ThreadRow>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const r of rows) {
    if (r.direction === "out" && FAILED.test(r.text)) {
      const t = timeOf(r.ts);
      const key = r.messageId ? `id:${r.messageId}` : `tx:${r.text}|${Number.isFinite(t) ? Math.floor(t / 60_000) : r.ts}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(r);
  }
  return kept
    .map((r, i) => ({ r, i, t: timeOf(r.ts) }))
    .sort((a, b) => {
      const an = Number.isFinite(a.t), bn = Number.isFinite(b.t);
      if (an && bn && a.t !== b.t) return a.t - b.t;
      if (an !== bn) return an ? -1 : 1;
      return a.i - b.i;
    })
    .map((x) => x.r);
}

/** The Meta error code in a failure line's text, e.g. "131049", or "". */
export function failureCode(text: string): string {
  return text.match(/\(#(\d{3,7})\)/)?.[1] ?? "";
}

/**
 * What a failure means, in plain words, for the codes the funnel meets. Any
 * other code keeps Meta's own words.
 */
export function explainFailure(details: string): { title: string; body: string } {
  switch (failureCode(details)) {
    case "131049":
      return {
        title: "Held back by WhatsApp",
        body: "WhatsApp limits how many marketing messages one person gets, and held this one back. Nothing is broken. Her utility messages and your own replies still reach her, and the automation waits 24 hours before trying a marketing message again.",
      };
    case "131047":
      return {
        title: "Not delivered",
        body: "Her 24-hour window had closed, so only an approved template can reach her now.",
      };
    case "131026":
      return {
        title: "Not delivered",
        body: "This number could not receive the message. It may not be on WhatsApp, or her app may be out of date.",
      };
    case "131050":
      return {
        title: "Not delivered",
        body: "She has turned off marketing messages from businesses on WhatsApp.",
      };
    default:
      return { title: "Not delivered", body: details.trim() };
  }
}

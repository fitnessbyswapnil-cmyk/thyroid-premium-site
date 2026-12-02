/**
 * app/lib/clarity.ts — Microsoft Clarity custom tags for the funnel.
 *
 * WHY (2-Dec-2026). Clarity records public-page sessions (GTM tag 121, strict
 * masking), but the owner could not filter the recordings by how far a woman
 * got or how good a lead she was, so watching where IDEAL clients drop off
 * meant scrolling through every session. Two session tags fix that:
 *
 *   funnel_stage  quiz_started | quiz_completed | booked
 *   lead_tier     best | average | low   (lib/lead-scoring tier: Best/Average/Worst)
 *
 * NOTHING ELSE. Clarity tags are visible to anyone with access to the project,
 * so no name, phone, email, city, budget, answer, score number or health
 * detail is ever sent. Both keys accept only the fixed values above; anything
 * else is dropped at runtime, not just at compile time.
 *
 * Clarity is loaded by GTM, so it may not exist yet when the quiz starts. A
 * tag set before it loads is queued and flushed once `window.clarity` appears
 * (polled every CLARITY_POLL_MS, given up after CLARITY_WAIT_MS). Off the
 * production host and on operator pages (/admin, /crm, /inbox) it does
 * nothing, the same fence as every other tracker (lib/tracking-host). It never
 * throws.
 *
 * Imports only lib/tracking-host.ts (which imports nothing), with an explicit
 * .ts extension, so `node --test` can load it.
 */
import { isInternalPath, isTrackingHost } from "../../lib/tracking-host.ts";

export const FUNNEL_STAGES = ["quiz_started", "quiz_completed", "booked"] as const;
export const LEAD_TIER_TAGS = ["best", "average", "low"] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];
export type LeadTierTag = (typeof LEAD_TIER_TAGS)[number];
type TagMap = { funnel_stage: FunnelStage; lead_tier: LeadTierTag };

const ALLOWED: { [K in keyof TagMap]: readonly string[] } = {
  funnel_stage: FUNNEL_STAGES,
  lead_tier: LEAD_TIER_TAGS,
};

/** The quiz's lead tier (lib/lead-scoring LeadTier) as a Clarity tag value. */
export function leadTierTag(tier: string | null | undefined): LeadTierTag | null {
  if (tier === "Best") return "best";
  if (tier === "Average") return "average";
  if (tier === "Worst") return "low";
  return null;
}

export const CLARITY_POLL_MS = 500;
export const CLARITY_WAIT_MS = 10_000;

type ClarityFn = (command: "set", key: string, value: string) => void;
type ClarityWindow = { clarity?: unknown; location?: { hostname?: string; pathname?: string } };

export type ClarityEnv = {
  win: () => ClarityWindow | undefined;
  setTimer: (fn: () => void, ms: number) => unknown;
  now: () => number;
};

export function createClarityTagger(env: ClarityEnv) {
  let queue: [string, string][] = [];
  let firstQueuedAt = 0;
  let polling = false;

  const loaded = (): ClarityFn | null => {
    const c = env.win()?.clarity;
    return typeof c === "function" ? (c as ClarityFn) : null;
  };
  const flush = (c: ClarityFn) => {
    const pending = queue;
    queue = [];
    for (const [k, v] of pending) {
      try { c("set", k, v); } catch { /* one bad call must not drop the rest */ }
    }
  };
  const poll = () => {
    polling = false;
    const c = loaded();
    if (c) return flush(c);
    if (env.now() - firstQueuedAt >= CLARITY_WAIT_MS) {
      queue = [];
      return;
    }
    polling = true;
    env.setTimer(poll, CLARITY_POLL_MS);
  };

  return function clarityTag<K extends keyof TagMap>(key: K, value: TagMap[K]): void {
    try {
      if (!ALLOWED[key]?.includes(value)) return;
      const w = env.win();
      if (!w || !isTrackingHost(w.location?.hostname) || isInternalPath(w.location?.pathname)) return;
      const c = loaded();
      if (c) {
        flush(c);
        c("set", key, value);
        return;
      }
      if (!queue.length) firstQueuedAt = env.now();
      queue.push([key, value]);
      if (!polling) {
        polling = true;
        env.setTimer(poll, CLARITY_POLL_MS);
      }
    } catch { /* tagging must never break the page */ }
  };
}

export const clarityTag = createClarityTagger({
  win: () => (typeof window === "undefined" ? undefined : (window as unknown as ClarityWindow)),
  setTimer: (fn, ms) => (typeof setTimeout === "function" ? setTimeout(fn, ms) : undefined),
  now: () => Date.now(),
});

/**
 * Cloudflare Worker entry point.
 *
 * `fetch` is the Next.js app exactly as OpenNext builds it. `scheduled` replaces
 * the two jobs Vercel Cron used to run from vercel.json — same routes, same
 * CRON_SECRET bearer header, so neither route changes.
 *
 * The request is handed straight to the app's own fetch handler rather than
 * sent over the network, so a cron run never depends on DNS or the public URL.
 *
 * Plain JS on purpose: Next's type-check covers **\/*.ts and would reject the
 * Workers-only types this file uses.
 */
import { default as handler } from "./.open-next/worker.js";

/**
 * Cron expression (UTC) → route, or routes run one after another. Must match
 * `triggers.crons` in wrangler.jsonc. The site uses 4 triggers and the account
 * limit is 5, shared across the account: a new job shares a trigger here (a value may
 * be an array of routes) or swaps one, never adds a fifth.
 */
const CRON_ROUTES = {
  "30 2 * * *": "/api/cron/journey", // 08:00 IST: pipeline housekeeping (stages, nurture)
  // The timed WhatsApp messages, every five minutes, on the worker's own
  // schedule. It replaced the once-a-day "52 23 * * *" run of the same route.
  // Two callers can no longer both send: the route claims a run lock in D1
  // before it reads anything (lib/poll-health.ts), and writes a heartbeat that
  // GET /api/health reports on.
  "*/5 * * * *": "/api/cron/payment-reminder",
  // Two routes on one trigger, in this order: resend failed Meta CAPI events
  // recorded in the D1 ledger, then send the ThyroWell invites whose 15 minutes
  // are up (it does nothing until THYROWELL_INVITE is switched on).
  "*/15 * * * *": ["/api/cron/meta-retry", "/api/cron/thyrowell-invites"],
  // Hourly: cache Windsor ad spend in D1 (pages never call Windsor), then the
  // owner's nightly summary, which answers "not_time" in every hour but 21 IST
  // (the 16:07 UTC run) and sends only while its switch is on.
  "7 * * * *": ["/api/cron/ads-refresh", "/api/cron/owner-summary"],
};

/** The bare domain answers only with a redirect to www, exactly as Vercel did. */
const APEX = "swapnilumbarkarfitness.in";
const CANONICAL = "www.swapnilumbarkarfitness.in";

export default {
  /**
   * 307, not 301: it preserves the method and body, so a webhook or form POST
   * that still targets the bare domain is replayed at www instead of turning
   * into a GET — and browsers do not cache it forever if the rule ever changes.
   */
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    // One hop to https://www — Vercel did both of these for free; here the
    // worker must, or http:// visitors would be served (and pay) unencrypted.
    if (url.hostname === APEX || url.protocol === "http:") {
      if (url.hostname === APEX) url.hostname = CANONICAL;
      url.protocol = "https:";
      return Response.redirect(url.toString(), 307);
    }
    return handler.fetch(request, env, ctx);
  },

  /** @param {{ cron: string }} controller */
  async scheduled(controller, env, ctx) {
    const route = CRON_ROUTES[controller.cron];
    if (!route) {
      console.warn(`[cron] no route for "${controller.cron}"`);
      return;
    }
    const paths = Array.isArray(route) ? route : [route];
    const run = async () => {
      // In order: a failure is logged and the next route still runs.
      for (const path of paths) {
        const req = new Request(`https://www.swapnilumbarkarfitness.in${path}`, {
          headers: { authorization: `Bearer ${env.CRON_SECRET}` },
        });
        try {
          const res = await handler.fetch(req, env, ctx);
          console.log(`[cron] ${path} → ${res.status}`);
        } catch (err) {
          console.error(`[cron] ${path} failed:`, err);
        }
      }
    };
    ctx.waitUntil(run());
  },
};

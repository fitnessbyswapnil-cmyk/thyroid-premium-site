/**
 * lib/desk-session.ts — PURE. The desk's sign-in, as the browser sees it (SEC-04).
 *
 * The desk has two locks. The first is a sign-in held in front of the site by
 * Cloudflare Access: it is set up in the Cloudflare console, on the www host,
 * for exactly the four addresses in DESK_SIGN_IN_PATHS. The second is the desk
 * key every /api/admin route checks itself (lib/admin-key.ts). Nothing in this
 * file switches the first lock on or off; it only knows which addresses it
 * covers and what a desk screen sees when that sign-in is no longer there.
 *
 * WHAT STAYS OUTSIDE, ON PURPOSE
 * Everything that runs with no browser: /api/cron/*, the four webhooks
 * (/api/cal-webhook, /api/whatsapp-webhook, /api/cashfree-webhook,
 * /api/fathom-webhook), /api/health, the routine's /api/ai-runner/*, and the
 * funnel's own APIs. Each keeps its own check (a bearer secret, a signature, a
 * job token) and none of them reads a browser session. lib/admin-lock.test.ts
 * holds that line.
 *
 * WHAT A SCREEN SEES WHEN THE SIGN-IN HAS ENDED
 * Its calls to /api/admin stop reaching the site: the answer is a redirect to
 * the sign-in page, or that page itself. Depending on how the call was made
 * the browser reports that as a redirected response, a web page where data was
 * expected, or a call that failed outright. watchDeskFetch recognises all
 * three, says so once (onEnded), and from then on answers the desk's calls
 * itself, so a screen that refreshes on a timer is not left asking over and
 * over. Reloading the page is what signs him in again.
 *
 * Where no sign-in sits in front of the site (a local run, a host without
 * one), none of those shapes can occur: the desk's own routes never redirect
 * and never answer a successful or refused call with a web page. There the
 * watcher changes nothing.
 */

/** The four addresses the sign-in covers. The console step lists the same four. */
export const DESK_SIGN_IN_PATHS = ["/admin", "/crm", "/inbox", "/api/admin"] as const;

/** The exact words the desk shows. Change them only with the owner's yes. */
export const SIGN_IN_ENDED_MESSAGE = "Your sign-in has ended. Reload the page to sign in again.";

/** What the watcher answers once the sign-in has ended. Never 401: that means "wrong key" to the desk. */
export const SIGN_IN_ENDED_STATUS = 503;
export const SIGN_IN_ENDED_ERROR = "sign_in_ended";

/**
 * Asked with no key and `redirect: "manual"` after a desk call fails outright.
 * With the sign-in in place the route refuses it at its first line, before any
 * read; with the sign-in ended the browser reports the redirect.
 */
export const SIGN_IN_PROBE_PATH = "/api/admin/health";
const PROBE_EVERY_MS = 30_000;

/** True for a covered address and everything under it: /admin, /admin/x, never /administrator. */
export function behindDeskSignIn(pathname: string): boolean {
  return DESK_SIGN_IN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** A same-origin call to one of the desk's own API routes. */
export function isDeskApiUrl(url: string, origin: string): boolean {
  try {
    const u = new URL(url, origin);
    return u.origin === origin && u.pathname.startsWith("/api/") && behindDeskSignIn(u.pathname);
  } catch {
    return false;
  }
}

/** The parts of a fetch Response this file reads. */
export type DeskResponse = {
  type?: string;
  redirected?: boolean;
  url?: string;
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
};

/**
 * Does this answer to a desk API call mean the sign-in has ended?
 *
 *  - a redirect the browser was told not to follow (the probe);
 *  - a followed redirect that landed anywhere but a desk API route;
 *  - a web page where the call succeeded or was refused (200, 401, 403).
 *
 * NOT an ended sign-in: the desk's own JSON answers, whatever their status
 * (its 401 is the key lock, and stays the screen's to handle); a file from
 * /api/admin/media; and a web page with any other status. An error page from
 * the host (a 5xx when the worker runs out of time) or the site's 404 is a
 * failed call, not a missing sign-in, and must not stop the desk.
 */
export function signInEnded(res: DeskResponse, origin: string): boolean {
  if (res.type === "opaqueredirect") return true;
  if (res.redirected && !isDeskApiUrl(res.url ?? "", origin)) return true;
  const isPage = /^text\/html\b/i.test(res.headers.get("content-type") ?? "");
  return isPage && (res.ok || res.status === 401 || res.status === 403);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function endedResponse(): Response {
  return new Response(JSON.stringify({ error: SIGN_IN_ENDED_ERROR }), {
    status: SIGN_IN_ENDED_STATUS,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * Wraps a fetch so the desk's API calls notice an ended sign-in.
 *
 * Calls to anything else pass straight through, untouched. A desk API call is
 * sent exactly as the screen made it; only its answer is looked at. Once the
 * sign-in is known to have ended, `onEnded` has been called once and every
 * later desk API call is answered here with SIGN_IN_ENDED_STATUS and no
 * request is made, until the page is reloaded.
 */
export function watchDeskFetch(opts: {
  fetch: typeof fetch;
  origin: string;
  onEnded: () => void;
  now?: () => number;
}): typeof fetch {
  const { origin, onEnded } = opts;
  const send = opts.fetch;
  const now = opts.now ?? Date.now;
  let ended = false;
  let lastProbeAt = -Infinity;
  let probing: Promise<boolean> | null = null;

  const end = (): Response => {
    if (!ended) {
      ended = true;
      onEnded();
    }
    return endedResponse();
  };

  /**
   * One keyless, redirect-reporting ask, at most every PROBE_EVERY_MS. Calls
   * that fail together share the one answer. Never throws.
   */
  const probe = (): Promise<boolean> => {
    if (probing) return probing;
    const at = now();
    if (at - lastProbeAt < PROBE_EVERY_MS) return Promise.resolve(false);
    lastProbeAt = at;
    probing = (async () => {
      try {
        return signInEnded(await send(SIGN_IN_PROBE_PATH, { redirect: "manual", cache: "no-store" }), origin);
      } catch {
        return false; // offline, or the site is down: not a sign-in matter
      } finally {
        probing = null;
      }
    })();
    return probing;
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!isDeskApiUrl(requestUrl(input), origin)) return send(input, init);
    if (ended) return endedResponse();
    let res: Response;
    try {
      res = await send(input, init);
    } catch (err) {
      // A call the screen cancelled itself is not a failure to look into.
      const cancelled = (err as { name?: string } | null)?.name === "AbortError";
      if (!cancelled && (ended || (await probe()))) return end();
      throw err;
    }
    return signInEnded(res, origin) ? end() : res;
  };
}

/**
 * lib/bot-check-post.ts — how the browser posts a form that carries the bot
 * check, and how it reads the answer (SEC-06). No React and no DOM here, so
 * the rules can be tested; app/components/TurnstileWidget.tsx is the caller.
 *
 * THE POST
 *   - One request when the server answers below 500.
 *   - A 5xx answer, or a request that never got an answer, is tried again
 *     after 1 second and again after 3 seconds: three requests at most. Every
 *     try carries the SAME body, so the same lead id and the same Meta event
 *     id; the server finds her row by lead id and its ledger sends each event
 *     id once, so a repeat cannot make a second row or a second event.
 *   - A 403 is tried again ONCE with a fresh token, as before: for a real
 *     person the likely cause is a token that expired or was already spent.
 *   - Each try asks the bot check for its own token. A token is single-use,
 *     and the server has already spent the first one by the time it answers
 *     5xx.
 *   - It is sent with keepalive, so the browser finishes it when she closes
 *     the page. Browsers refuse keepalive bodies over 64 KB, added up over the
 *     requests in flight, so a body over KEEPALIVE_MAX_BYTES, and any try
 *     after one that got no answer, goes without it.
 *
 * THE ANSWER
 * leadCountedFrom says whether the browser may count this submission as a
 * lead. A 5xx does not count: the server did not keep her, so the browser
 * says nothing about her either.
 */

/** Waits before the second and third try, in order. Its length is the number of retries. */
export const POST_RETRY_WAITS_MS: readonly number[] = [1000, 3000];

/** The largest body sent with keepalive: the browser's 64 KB, less room for other requests in flight. */
export const KEEPALIVE_MAX_BYTES = 48 * 1024;

/**
 * Does a 5xx answer still count as a lead in the browser? false: it does not.
 * The one place this decision lives; true restores the earlier behaviour.
 */
export const COUNT_LEAD_ON_SERVER_ERROR = false;

/** The part of the bot check a post needs (BotCheck in TurnstileWidget.tsx has these). */
export type BotCheckForPost = {
  enabled: boolean;
  getToken: () => Promise<string | null>;
  reset: () => void;
};

export type PostIo = {
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function postJsonWithBotCheck(
  bot: BotCheckForPost,
  url: string,
  body: Record<string, unknown>,
  io: PostIo = {},
): Promise<Response> {
  const doFetch = io.fetchImpl ?? ((u: string, init: RequestInit) => fetch(u, init));
  const sleep = io.sleep ?? wait;

  let keepalive = true;
  const send = async (): Promise<Response> => {
    const token = bot.enabled ? await bot.getToken() : null;
    const text = JSON.stringify(token ? { ...body, turnstileToken: token } : body);
    try {
      return await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
        keepalive: keepalive && new TextEncoder().encode(text).length <= KEEPALIVE_MAX_BYTES,
      });
    } finally {
      if (token) bot.reset();
    }
  };

  let freshTokenTried = false;
  for (let tries = 0; ; tries++) {
    // undefined once the waits are used up: this try's result is final.
    const pause = POST_RETRY_WAITS_MS[tries];
    try {
      let res = await send();
      if (res.status === 403 && bot.enabled && !freshTokenTried) {
        freshTokenTried = true;
        res = await send();
      }
      if (res.status < 500 || pause === undefined) return res;
    } catch (err) {
      if (pause === undefined) throw err;
      keepalive = false;
    }
    await sleep(pause);
  }
}

/**
 * Did the server count this as a real lead? False when it refused the token
 * (403), when it answered 5xx, or when it saved the lead as unverified. A
 * lead the server kept for a later sheet write (`queued: true`) counts: it is
 * saved. Anything unreadable counts, as it always has.
 */
export async function leadCountedFrom(res: Response): Promise<boolean> {
  if (res.status === 403) return false;
  if (res.status >= 500 && !COUNT_LEAD_ON_SERVER_ERROR) return false;
  try {
    const j = (await res.clone().json()) as { botCheck?: string } | null;
    return j?.botCheck !== "unverified";
  } catch {
    return true;
  }
}

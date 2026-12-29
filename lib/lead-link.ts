/**
 * lib/lead-link.ts. How the lead id in a link reaches the page that needs it.
 *
 * WhatsApp links open /decode/quiz?leadId=<id> and /session-booked?leadId=<id>,
 * and those pages need the id for as long as they are open: on a reload, on
 * Back, in a reopened tab.
 *
 * leadLinkSnippet() is a plain inline <script> inside those two pages. It runs
 * while the HTML is still being parsed, before Next starts, so before the GTM
 * snippet (next/script afterInteractive, which runs in an effect). It moves
 * LINK_PARAMS out of the address and into this history entry's own state. The
 * rest of the address (fbclid, utm_*, any other parameter) stays as it was,
 * byte for byte.
 *
 * The browser keeps an entry's state through a reload, Back and a reopened tab,
 * and needs no storage for it. A new visit to the bare address is a new entry,
 * so /decode/quiz is then a new quiz, as it always was. Next keeps the state of
 * the entry it loads on (preserveCustomHistoryState); the test checks that.
 *
 * Every reader takes the parameters from linkParams() (or bookingLinkParams()
 * on /session-booked), never from location.search. If the address could not be
 * rewritten they are still in it, and are read from there.
 *
 * No imports, so `node --test` can load this file directly.
 */

/** Her lead id (both spellings), the score she saw, and an order id (both spellings). */
export const LINK_PARAMS = ["leadId", "lead", "s", "order_id", "orderId"] as const;

/** The key in history.state that holds the moved parameters, as a query string. */
export const LINK_STATE_KEY = "leadLink";

/** This tab's lead id, written by the booking card before it opens /session-booked. */
export const BOOKING_LEAD_KEY = "booking_lead_id";

type LinkWindow = { location: { search: string }; history: { state: unknown } };
type LinkPage = LinkWindow & { history: { replaceState(state: unknown, title: string): void } };
type LeadStore = Pick<Storage, "getItem" | "setItem">;

/** The inline script. ES5, like the head snippets: it runs before any polyfill. */
export function leadLinkSnippet(): string {
  return (
    "(function(){try{" +
    "var l=location,h=history,keep=[],moved=[],state={},k;" +
    `l.search.slice(1).split("&").forEach(function(p){(/^(?:${LINK_PARAMS.join("|")})(?:=|$)/.test(p)?moved:keep).push(p);});` +
    "if(!moved.length)return;" +
    "for(k in h.state||{})state[k]=h.state[k];" +
    `state[${JSON.stringify(LINK_STATE_KEY)}]=moved.join("&");` +
    'h.replaceState(state,"",l.pathname+(keep.length?"?"+keep.join("&"):"")+l.hash);' +
    "}catch(e){}})();"
  );
}

/** The parameters this page was opened with: the address, and what was moved out of it. */
export function linkParams(w: LinkWindow = window): URLSearchParams {
  const params = new URLSearchParams(w.location.search);
  const kept = (w.history.state as Record<string, unknown> | null)?.[LINK_STATE_KEY];
  if (typeof kept === "string") {
    for (const [key, value] of new URLSearchParams(kept)) if (!params.has(key)) params.set(key, value);
  }
  return params;
}

/**
 * Keeps the lead id of a quiz she did on this page in this history entry, as if
 * the page had been opened with it. Called before she leaves to pay: when Back
 * loads the page again, it shows her result. The address does not change.
 * Never throws.
 */
export function keepLeadInPage(leadId: string, w: LinkPage = window): void {
  try {
    if (!leadId || linkParams(w).get("leadId")) return;
    const state = (w.history.state ?? {}) as Record<string, unknown>;
    const kept = typeof state[LINK_STATE_KEY] === "string" ? `${state[LINK_STATE_KEY]}&` : "";
    w.history.replaceState({ ...state, [LINK_STATE_KEY]: `${kept}leadId=${encodeURIComponent(leadId)}` }, "");
  } catch {
    // She can still open her link from WhatsApp.
  }
}

/**
 * Keeps the lead id for this tab, so /session-booked can be opened without it
 * in the address. Returns whether it is really there. Never throws.
 */
export function keepBookingLead(store: LeadStore | null | undefined, leadId: string): boolean {
  if (!store || !leadId) return false;
  try {
    store.setItem(BOOKING_LEAD_KEY, leadId);
    return store.getItem(BOOKING_LEAD_KEY) === leadId;
  } catch {
    return false;
  }
}

/**
 * linkParams() for /session-booked. Opened with neither a lead id nor an order
 * id, it takes the lead id the booking card kept for this tab.
 */
export function bookingLinkParams(store: LeadStore | null | undefined, w: LinkWindow = window): URLSearchParams {
  const params = linkParams(w);
  if (params.get("leadId") || params.get("order_id") || params.get("orderId")) return params;
  try {
    const leadId = store?.getItem(BOOKING_LEAD_KEY);
    if (leadId) params.set("leadId", leadId);
  } catch {
    /* blocked storage: the booking card left the id in the address instead */
  }
  return params;
}

/** Opened from a link that carries her lead id, not by the booking card's bare address. */
export function openedFromLink(w: LinkWindow = window): boolean {
  return !!linkParams(w).get("leadId");
}

/**
 * The first line of /session-booked. The booking card opens the page for a
 * place she has just asked for. A link from WhatsApp opens it for a woman who
 * holds none, so with no time picked it only says that her calendar is open.
 */
export function bookingHeading(fullName: string | undefined, o: { fromLink: boolean; slot: string }): string {
  const first = (fullName ?? "").trim().split(/\s+/)[0];
  if (o.fromLink && !o.slot) return first ? `Hi ${first}, your calendar is open.` : "Your calendar is open.";
  return `Your place is held${first ? `, ${first}` : ""}.`;
}

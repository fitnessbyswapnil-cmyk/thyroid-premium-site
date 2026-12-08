// Explicit .ts extensions: `node --experimental-strip-types` (the test runner)
// resolves ESM paths literally, and lib/datalayer-identity.test.ts loads this
// file to check what each push carries. Neither target imports anything.
import { FREE_CALL_VALUE, SESSION_PRICE } from "./pricing.ts";
import {
  claimOnce,
  consumeHeadPageViewId,
  isFlagOn,
  isPurchaseEventId,
  type PixelWindow,
} from "../components/tracking/pixel-core.ts";
import { isOwnerDevice, markOwnerDevice as writeOwnerDeviceMarker } from "../../lib/pageview-beacon.ts";
import { browserFbc } from "../../lib/fbc.ts";
import {
  createIdentityHasher,
  normalizeEmail,
  normalizePhone,
  type HashedIdentity,
} from "../../lib/identity-hash.ts";

// Default OFF. When ON, app/components/tracking/MetaPixel.tsx initialises the
// pixel from <head> and this file sends the pixel's PageViews itself. Must be
// switched on together with the GTM changes in docs/tracking-cutover-plan.md.
const DIRECT_PIXEL = isFlagOn(process.env.NEXT_PUBLIC_DIRECT_PIXEL);

type DLPayload = Record<string, unknown>;

export function pushDL(payload: DLPayload) {
  if (typeof window === "undefined") return;
  const w = window as typeof window & { dataLayer?: DLPayload[] };
  w.dataLayer = w.dataLayer ?? [];
  w.dataLayer.push(payload);
}

// ── The owner's own devices ─────────────────────────────────────────────────
// When the owner tests his own funnel, the server legs already go to Test
// Events or are not sent (lib/owner-filter metaRoutingFor). The browser legs
// are GTM tags that fire on the `lead`, `schedule` and `purchase` pushes below,
// and they cannot tell it is him. So on one of his own devices those three
// pushes, and persistUserIdentity's metaUserDataReady, are withheld: the push
// becomes { event: "owner_test", of: "lead" | "schedule" | "purchase" }, which
// no GTM trigger listens for and which he can still see in GTM preview.
//
// "His own device" is lib/pageview-beacon isOwnerDevice: the owner-device
// marker or the dashboard key is in this browser's storage. The marker is set
// by the desk, and by markOwnerDevice() below when /api/quiz-lead answers that
// a submission was his own test (an in-app browser shares no storage with the
// browser he uses the desk in). A browser with neither is a visitor's, and
// every push below is exactly what it was.
//
// Event ids are untouched: nothing here mints, changes or reuses one.

// Set by markOwnerDevice(), so the guard holds for the rest of this page even
// in a browser whose storage refuses the write.
let markedThisPage = false;

/** True in a browser that is one of the owner's own. Always false on the server. */
export function ownerDevice(): boolean {
  if (typeof window === "undefined") return false;
  if (markedThisPage) return true;
  try {
    return isOwnerDevice(window);
  } catch {
    return false;
  }
}

/** Remembers, in this browser, that it is one of the owner's own. */
export function markOwnerDevice(): void {
  if (typeof window === "undefined") return;
  markedThisPage = true;
  try {
    writeOwnerDeviceMarker(window);
  } catch {
    /* storage blocked: markedThisPage still covers this page */
  }
}

type OwnerTestOf = "lead" | "schedule" | "purchase";

/** What an owner device pushes in place of a conversion. Nothing about anyone. */
function pushOwnerTest(of: OwnerTestOf) {
  pushDL({ event: "owner_test", of });
}

/**
 * persistUserIdentity's one push (metaUserDataReady, the identity carrier the
 * browser Lead tag matches on). Withheld on an owner device; a visitor's goes
 * out unchanged. Returns whether it was pushed.
 */
export function pushIdentityReady(payload: DLPayload): boolean {
  if (ownerDevice()) return false;
  pushDL(payload);
  return true;
}

// ── Browser Pixel leg ───────────────────────────────────────────────────────
// Used ONLY by trackPageView, and only when NEXT_PUBLIC_DIRECT_PIXEL is on.
// Every other event's browser leg is a web GTM Meta tag reading the dataLayer
// push. Do NOT add a direct fbq to Schedule or Purchase — see those functions.
//
// The original note here claimed the web GTM container never asks the browser
// pixel to send these events, and that extra legs sharing one event_id are
// collapsed anyway ("deduplication is by event_id, not by count"). A live test
// booking disproved both. Test Events showed FOUR Schedule rows for one
// booking, all carrying schedule_<uid>, and every one marked "Processed" —
// none "Deduplicated". PageView, which has exactly two legs, does show
// "Deduplicated". Meta pairs one browser leg with one server leg; it does not
// fold four into one.
type FbqParams = Record<string, string | number | undefined>;

function fbqTrack(eventName: string, eventId: string, params?: FbqParams) {
  if (typeof window === "undefined") return;
  const w = window as typeof window & { fbq?: (...args: unknown[]) => void };
  if (typeof w.fbq !== "function") return; // pixel not loaded — server leg still goes
  try {
    w.fbq("track", eventName, params ?? {}, { eventID: eventId });
  } catch {
    /* never let a tracking call break the page */
  }
}

export function generateEventId(eventName: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${eventName}_${ts}_${rand}`;
}

// Neutral labels: which product the push is about, nothing about her.
// content_name matches CALL_CONTENT_NAME in lib/meta-custom-data.ts, the label
// the server Schedule carries. Both keys stay (renamed, never removed): a GTM
// variable reading a missing key would send the text "undefined".
const PRODUCT = {
  content_name: "strategy_call",
  content_category: "coaching",
  // The consultation is free. See FREE_CALL_VALUE in app/lib/pricing.
  value: FREE_CALL_VALUE,
  currency: "INR",
} as const;

export type UserData = {
  email?: string;
  phone?: string;
  first_name?: string;
  last_name?: string;
};

const STORAGE_KEY = "meta_user_identity";
const EXTERNAL_ID_KEY = "meta_external_id";

// ── Meta signal helpers ────────────────────────────────────────────────────────

// Stable anonymous ID used as external_id for CAPI. Prefers the first-party
// `_visitor_id` cookie (set by middleware, 180-day, server-readable) so the
// browser Pixel and every server CAPI call share the SAME external_id — which
// is what lets Meta match them. Falls back to a localStorage id only if the
// cookie is unavailable (e.g. cookies disabled).
export function getOrCreateExternalId(): string {
  if (typeof window === "undefined") return "";
  try {
    const cookieMatch = document.cookie.match(/(?:^|;\s*)_visitor_id=([^;]+)/);
    if (cookieMatch) return decodeURIComponent(cookieMatch[1]);
    const existing = localStorage.getItem(EXTERNAL_ID_KEY);
    if (existing) return existing;
    const id = `u_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(EXTERNAL_ID_KEY, id);
    return id;
  } catch {
    return "";
  }
}

// fbc = Facebook Click ID. The rules are lib/fbc.ts browserFbc (TRK-07): the
// `_fbc` cookie first, because it is the value the server reads too, so the
// browser and server legs of one event carry the same string. Only without a
// cookie is a value built from the fbclid on the address, ONCE, and cached
// whole with its time in sessionStorage, so it survives same-tab navigation
// and every later call returns that same string. (It used to be rebuilt with a
// new time on every call while fbclid was on the address.)
const FBC_CACHE_KEY = "_fbc_cache";

export function getFbc(): string {
  if (typeof window === "undefined") return "";
  try {
    return browserFbc({
      cookie: () => {
        const match = document.cookie.match(/(?:^|;\s*)_fbc=([^;]+)/);
        return match ? match[1] : "";
      },
      urlFbclid: () => new URLSearchParams(window.location.search).get("fbclid"),
      readCache: () => sessionStorage.getItem(FBC_CACHE_KEY),
      writeCache: (fbc) => sessionStorage.setItem(FBC_CACHE_KEY, fbc),
      nowMs: () => Date.now(),
    });
  } catch {
    return "";
  }
}

// fbp = Facebook Browser Pixel ID, set automatically by the Meta Pixel script.
export function getFbp(): string {
  if (typeof window === "undefined") return "";
  try {
    const match = document.cookie.match(/(?:^|;\s*)_fbp=([^;]+)/);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

// Read persisted identity from localStorage (browser only).
function getStoredIdentity(): UserData | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const parsed: UserData = JSON.parse(raw);
    return Object.keys(parsed).length > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// ── Meta normalization helpers ──────────────────────────────────────────────────
// Meta hashes/matches normalized values. Email → lowercase + trimmed.
// Phone → digits only, with country code (no '+', no leading zeros). India default.
// Both live in lib/identity-hash.ts since 9-Dec-2026, unchanged, so the readable
// keys below and the hashed keys are made from the same text.
export { normalizeEmail, normalizePhone };

// ── Hashed identity (TRK-03, PR 1 of 2) ───────────────────────────────────────
// Beside the readable keys, the pushes that carry her identity now carry
// em_sha256, ph_sha256 and fn_sha256: the SHA-256 the server legs send for the
// same person (lib/identity-hash.ts). Hashing is asynchronous and the track
// functions are not, so persistUserIdentity starts it (prepareIdentityHashes)
// and each push reads what is ready (readyIdentityHashes). Not ready yet: the
// push goes out as it always did, without those keys, same event id.
//
// Additive only. No readable key, no event name and no event id changes here;
// the readable keys come out in PR 2, after the GTM tags read the hashed ones.
const identityHasher = createIdentityHasher({
  storage: () => (typeof window === "undefined" ? undefined : window.sessionStorage),
  subtle: () => globalThis.crypto?.subtle,
});

/**
 * Starts hashing her identity. Called by persistUserIdentity, the moment she
 * gives her details. Resolves when the hashes are stored; never rejects.
 */
export function prepareIdentityHashes(identity: UserData | undefined): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return identityHasher.prepare(identity);
}

/**
 * The hashed keys that are ready for exactly this identity: only the ones whose
 * own value is in `identity`, and only once their hash exists. Empty until then.
 */
export function readyIdentityHashes(identity: UserData | undefined): HashedIdentity {
  if (typeof window === "undefined") return {};
  return identityHasher.ready(identity);
}

// Builds the `metaUserData` object the GA4 "meta_userdata" tag reads.
// CRITICAL: only includes keys that have REAL values — a missing field is
// omitted entirely, never written as the string "undefined" (which Meta would
// hash into a junk match and tank EMQ). event_id should equal the dedup id of
// the event this object is attached to.
export function buildMetaUserData(
  identity: UserData | undefined,
  eventId?: string,
): Record<string, string> {
  const md: Record<string, string> = {};
  const em = normalizeEmail(identity?.email);
  const ph = normalizePhone(identity?.phone);
  const external_id = getOrCreateExternalId();
  const fbp = getFbp();
  const fbc = getFbc();

  if (em) md.em = em;
  if (ph) md.ph = ph;
  if (identity?.first_name) md.fn = identity.first_name.trim().toLowerCase();
  if (identity?.last_name) md.ln = identity.last_name.trim().toLowerCase();
  if (external_id) md.external_id = external_id;
  if (eventId) md.event_id = eventId;
  if (fbp) md.fbp = fbp;
  if (fbc) md.fbc = fbc;
  md.country = "in"; // 2-letter ISO, lowercased — how Meta expects it
  return md;
}

// ── Core signal attachment ─────────────────────────────────────────────────────
//
// WHY flat fields: GA4 Event Tags in Web GTM forward event params to sGTM as
// flat key-value pairs (ep.email, ep.phone, …). A nested user_data object is
// NOT automatically unwrapped by GTM — so sGTM receives email = undefined.
// Solution: push the nested user_data (for browser pixel / direct CAPI tags),
// flat top-level fields (for GTM DLVs → GA4 event params → sGTM), AND a
// `metaUserData` object with the exact keys the GA4 "meta_userdata" tag reads.
//
// WHO GETS HER EMAIL AND PHONE (since 30-Nov-2026): only the four conversion
// pushes — lead, initiate_checkout, purchase and schedule — and only because
// the caller says so with `conversion: true`. Every other push (page_view,
// view_content, cta_click, symptom_pattern_reached, video_*) is anonymous:
// external_id, fbc and fbp, never email, phone or name.
//
// Before this, every push fell back to the identity stored on the device, so
// once she had typed her number, every page she opened afterwards put her
// unhashed email and phone into the dataLayer again, for any tag that cared to
// read it. The conversion pushes are the only ones a Meta tag matches on, and
// the lead moment itself still carries everything (persistUserIdentity's
// metaUserDataReady, then trackLead), so nothing that needs her identity
// loses it.
type SignalOptions = {
  /** Only lead, initiate_checkout, purchase and schedule pass this. */
  conversion: true;
  /** What the caller knows about her right now. */
  userData?: UserData;
  /**
   * Fill the gaps in userData from the stored identity rather than using one
   * or the other. Schedule needs it: /booking-confirmed knows only her first
   * name, and tag 77 reads metaUserData.em/ph from this push.
   */
  mergeStored?: boolean;
};

function conversionIdentity(opts: SignalOptions): UserData | undefined {
  const stored = getStoredIdentity();
  if (!opts.mergeStored) return opts.userData ?? stored;
  const merged: UserData = { ...(stored ?? {}) };
  for (const [k, v] of Object.entries(opts.userData ?? {}) as [keyof UserData, string | undefined][]) {
    if (v) merged[k] = v;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function withUserSignals(payload: DLPayload, opts?: SignalOptions): DLPayload {
  const identity = opts?.conversion ? conversionIdentity(opts) : undefined;
  const external_id = getOrCreateExternalId();
  const fbc = getFbc();
  const fbp = getFbp();

  if (identity && Object.keys(identity).length > 0) {
    payload.user_data = { ...identity };
    // Flat fields — mapped in GTM as DLVs → GA4 event params → sGTM event data
    if (identity.email) payload.email = normalizeEmail(identity.email);
    if (identity.phone) payload.phone = normalizePhone(identity.phone);
    if (identity.first_name) payload.first_name = identity.first_name;
    if (identity.last_name) payload.last_name = identity.last_name;
    // em_sha256 / ph_sha256 / fn_sha256, where ready (see "Hashed identity").
    // Inside this block on purpose: a push without her identity gets none.
    Object.assign(payload, readyIdentityHashes(identity));
  }
  if (external_id) payload.external_id = external_id;
  if (fbc) payload.fbc = fbc;
  if (fbp) payload.fbp = fbp;

  // Attach the metaUserData object with the current event's dedup id so the
  // GA4 tag gets real values instead of "undefined". On an anonymous push it
  // carries external_id, event_id, fbp, fbc and country only.
  payload.metaUserData = buildMetaUserData(
    identity,
    typeof payload.event_id === "string" ? payload.event_id : undefined,
  );

  return payload;
}

// ── Tracking functions ─────────────────────────────────────────────────────────

// PageView — fired on every route. Routed through withUserSignals so it carries
// metaUserData with external_id, fbc and fbp (the anonymous match keys). It
// does NOT carry her email, phone or name, even when they are stored on the
// device: see "WHO GETS HER EMAIL AND PHONE" above.
//
// NEXT_PUBLIC_DIRECT_PIXEL (default off; off = exactly the behaviour above):
// the <head> script has already sent this document's PageView to the pixel.
// The first call here reuses that id, so the dataLayer page_view (and any
// server PageView GTM builds from it) carries the SAME event_id and Meta can
// pair the two. Later calls are client-side route changes: the head script
// cannot see them, so the pixel PageView is sent from here, with the id the
// dataLayer push carries.
export function trackPageView(pagePath?: string) {
  const headId =
    DIRECT_PIXEL && typeof window !== "undefined"
      ? consumeHeadPageViewId(window as unknown as PixelWindow)
      : "";
  const event_id = headId || generateEventId("page_view");
  pushDL(
    withUserSignals({
      event: "page_view",
      event_id,
      ...(pagePath ? { page_path: pagePath } : {}),
    }),
  );
  if (DIRECT_PIXEL && !headId) fbqTrack("PageView", event_id);
  return event_id;
}

export function trackViewContent(pageType = "landing") {
  const event_id = generateEventId("view_content");
  pushDL(
    withUserSignals({
      event: "view_content",
      event_id,
      page_type: pageType,
      content_type: "service",
      ...PRODUCT,
    }),
  );
}

export function trackCtaClick(location: string, buttonLabel?: string) {
  const event_id = generateEventId("cta_click");
  pushDL(
    withUserSignals({
      event: "cta_click",
      event_id,
      location,
      button_label: buttonLabel ?? "",
      page_section: location,
      page_type: "landing",
      ...PRODUCT,
    }),
  );
}

/**
 * `eventId` lets the caller MINT the id first and hand the same one to a server
 * leg, so the two Leads deduplicate into one. /decode's quiz gate does exactly
 * that: it generates the id, passes it to /api/quiz-lead, and passes it here.
 * Omit it and the id is generated as before — the browser-only behaviour every
 * other caller still relies on.
 */
export function trackLead(userData?: UserData, eventId?: string) {
  // The owner's own device: no `lead` push, so no browser Lead (see ownerDevice).
  if (ownerDevice()) {
    pushOwnerTest("lead");
    return eventId ?? "";
  }
  const event_id = eventId || generateEventId("lead");
  const payload = withUserSignals(
    { event: "lead", event_id, ...PRODUCT },
    { conversion: true, userData },
  );
  pushDL(payload);
  return event_id;
}

export function trackInitiateCheckout() {
  const event_id = generateEventId("initiate_checkout");
  // Reads identity from localStorage — called just before Cashfree redirect,
  // so persistUserIdentity() has already merged URL params + existing storage.
  const payload = withUserSignals(
    {
      event: "initiate_checkout",
      event_id,
      ...PRODUCT,
    },
    { conversion: true },
  );
  pushDL(payload);
  return event_id;
}

// DEDUP CONTRACT: a Purchase event_id is ALWAYS `Purchase_<orderId>` — the id
// the Cashfree webhook's CAPI Purchase carries. The old fallback minted a
// random id, which can never pair with the webhook, so a Purchase without the
// contract id is now refused rather than sent. (The /api/events Purchase POST
// from /session-booked is rejected with 400 — Purchase is not in that route's
// allow-list — so the webhook is the only server leg the code sends.)
//
// ONE browser leg per order. This pushes the dataLayer `purchase` event and
// nothing else; the web GTM tag "Meta Pixel – Purchase" (trigger `purchase`,
// Event ID {{DL - event_id}}) is the browser leg. There used to be a direct
// fbq("track", "Purchase") here as well, added on the belief that Purchase had
// no GTM browser tag. It does, so every order sent TWO browser Purchases with
// the same id, and Meta counts those rather than folding them — exactly the
// failure found and removed for Schedule (see trackSchedule). A real ₹299
// payment showed as 2 Purchases / ₹598 on 10 Sep 2026.
//
// Once per order per browser, durable across tabs: /session-booked's own guard
// is sessionStorage, which a new tab (or the WhatsApp booking link reopening
// the page) does not share. Uses its own key — /session-booked sets
// `purchase_fired_<orderId>` BEFORE calling this, so reusing that key would
// block the first, genuine fire.
//
// The dataLayer payload itself is unchanged, so GTM receives exactly what it
// did on the first fire for an order; only repeats and contract violations
// are suppressed.
//
// value: pass the REAL charged amount (₹1 in test mode, SESSION_PRICE live).
export function trackPurchase(userData?: UserData, eventId?: string, transactionId?: string, value?: number) {
  // The owner's own device: no `purchase` push (see ownerDevice).
  if (ownerDevice()) {
    pushOwnerTest("purchase");
    return eventId ?? "";
  }
  if (!isPurchaseEventId(eventId)) {
    console.warn(`[analytics] trackPurchase skipped — event_id "${eventId ?? ""}" violates the Purchase_<orderId> contract`);
    return "";
  }
  const event_id = eventId;
  if (!claimPurchaseOnce(event_id)) return event_id;
  const payload = withUserSignals(
    {
      event: "purchase",
      event_id,
      content_type: "service",
      ...PRODUCT,
      // A real Purchase reports the charged amount, never the free-call zero
      // that PRODUCT now carries.
      value: value ?? SESSION_PRICE,
      ...(transactionId ? { transaction_id: transactionId } : {}),
    },
    { conversion: true, userData },
  );
  pushDL(payload);
  return event_id;
}

// localStorage survives new tabs and restarts; sessionStorage is the fallback
// where localStorage throws. Same approach as claimScheduleOnce below.
function claimPurchaseOnce(eventId: string): boolean {
  if (typeof window === "undefined") return false;
  const box = (kind: "localStorage" | "sessionStorage"): Storage | undefined => {
    try { return window[kind]; } catch { return undefined; }
  };
  return claimOnce(`meta_purchase_claimed_${eventId}`, [box("localStorage"), box("sessionStorage")]);
}

/**
 * Claims the single Schedule allowed for a booking. Returns true exactly once
 * per booking uid, per browser — every later call returns false.
 *
 * Two pages can fire Schedule: /confirm-session (the live funnel) and
 * /booking-confirmed (the dormant pay-first flow). Both used to guard with
 * sessionStorage, which only holds inside ONE tab. Reopening the confirmation
 * link in a new tab started a fresh session, found no key, and fired a second
 * Schedule for a booking Meta had already counted — and Meta does not collapse
 * two browser events that share an event_id.
 *
 * localStorage survives new tabs and restarts. sessionStorage is kept as a
 * fallback for browsers where localStorage throws (private mode, blocked site
 * data); both are written so either one alone still blocks a repeat.
 */
export function claimScheduleOnce(uid: string): boolean {
  if (!uid || typeof window === "undefined") return false;
  const key = `schedule_fired_${uid}`;
  const box = (kind: "localStorage" | "sessionStorage"): Storage | undefined => {
    try { return window[kind]; } catch { return undefined; }
  };
  const seen = (s?: Storage) => { try { return !!s?.getItem(key); } catch { return false; } };
  const mark = (s?: Storage) => { try { s?.setItem(key, "1"); } catch { /* non-critical */ } };

  const local = box("localStorage");
  const session = box("sessionStorage");
  if (seen(local) || seen(session)) return false;
  mark(local);
  mark(session);
  return true;
}

// Schedule = a confirmed Cal.com booking (the Meta optimization event).
// eventId: pass the deterministic `schedule_<cal_booking_uid>` so the browser
// Pixel and the Cal.com webhook CAPI share ONE id and Meta deduplicates to a
// single Schedule. Falls back to a generated id only when the uid is unknown.
// Pushes dataLayer event "schedule" (the GTM web trigger must listen for this).
// DEDUP CONTRACT: a Schedule event_id is ALWAYS `schedule_<cal_booking_uid>` —
// shared with the /api/cal-webhook server leg so Meta collapses the pair.
// eventId is therefore REQUIRED; a Schedule with a random/timestamp id can
// never dedupe, so if there is no uid we don't fire at all.
//
// WHAT THE PUSH CARRIES (since 9-Dec-2026, TRK-02): the event id, the product
// labels and the user signals. Her name, the date and the time of her slot
// used to ride along as top-level `name`, `date` and `time` keys. The Schedule
// tag matches on the event id and metaUserData, so they are no longer pushed.
// Her first name still reaches the match keys through userData
// (metaUserData.fn), as before.
export function trackSchedule(
  eventId: string,
  userData?: UserData,
) {
  // The owner's own device: no `schedule` push (see ownerDevice). The caller
  // has already made its claimScheduleOnce(uid) claim, so a later reload of the
  // page cannot fire this booking's Schedule either.
  if (ownerDevice()) {
    pushOwnerTest("schedule");
    return eventId;
  }
  if (!eventId.startsWith("schedule_")) {
    console.warn(`[analytics] trackSchedule skipped — event_id "${eventId}" violates the schedule_<uid> contract`);
    return "";
  }
  const payload = withUserSignals(
    {
      event: "schedule",
      event_id: eventId,
      ...PRODUCT,
    },
    // Merged, not either-or: /booking-confirmed passes only her first name,
    // and the email and phone she gave earlier (stored by persistUserIdentity)
    // are what tag 77 matches on. Without the merge they reached tag 77 only
    // if GTM happened to still hold an earlier push's metaUserData.
    { conversion: true, userData, mergeStored: true },
  );
  pushDL(payload);
  // No direct fbq here, deliberately. This pushDL already drives the browser
  // leg: the web GTM container has its own Meta tag on the `schedule` event,
  // and it fires with the same schedule_<uid>. Calling fbq as well produced a
  // SECOND browser Schedule (identifiable in Test Events by carrying
  // value/currency where the GTM tag carries page_location), which Meta counted
  // rather than deduplicated.
  //
  // Intended shape, one pair: browser = web GTM Meta tag, server =
  // /api/cal-webhook CAPI. The server leg is the reliable one — it fires from
  // Cal.com's BOOKING_CREATED even if she closes the tab.
  return eventId;
}

// She ticked three symptoms — the point where the checklist stops being a
// widget and becomes self-identification. The strongest intent signal the
// landing page produces, and until now it pushed a bare event with no
// event_id and no user signals, so Meta could neither match nor dedupe it.
//
// Custom event, no server leg. It does NOT count toward the Schedule
// learning phase — Meta optimises one event per ad set — but it enriches the
// dataset and can seed a warm audience of people who self-identified.
export function trackSymptomPattern(count: number) {
  const event_id = generateEventId("symptom_pattern");
  pushDL(
    withUserSignals({
      event: "symptom_pattern_reached",
      event_id,
      symptom_count: count,
      page_type: "landing",
    }),
  );
  return event_id;
}

// Cal.com booker became visible and interactive.
//
// This is the mid-funnel signal the account has never actually had. The GTM
// tag named "CalcomView" exists but is wired to an obsolete Case Studies page
// trigger and has recorded zero events in 90 days; there was no dataLayer push
// behind it. This supplies one.
//
// It is a browser-only signal — there is no server leg and no CAPI pair — so
// unlike Schedule it carries a generated id rather than a deterministic one.
// It must never reuse the schedule_<uid> namespace: that id belongs to the
// dedup contract with /api/cal-webhook, and polluting it would break the
// pairing that makes bookings count once instead of twice.
export function trackCalcomView(pageType = "book_session") {
  const event_id = generateEventId("calcom_view");
  pushDL({ event: "calcom_view", event_id, page_type: pageType });
  return event_id;
}

export function trackScrollDepth(depth: number, pageType = "landing") {
  pushDL({ event: "scroll_depth", depth, page_type: pageType });
}

// ── VSL engagement ─────────────────────────────────────────────────────────────
// Same contract as every other event: generated event_id so the server-side
// leg (GTM/CAPI) dedupes, full user signals for EMQ. The component guarantees
// each milestone fires at most once (no re-fire on scrub); video_play is
// additionally once-per-session there.
export type VideoEventName =
  | "video_play"
  | "video_progress_25"
  | "video_progress_50"
  | "video_progress_75"
  | "video_progress_95"
  | "video_complete";

export function trackVideoEvent(
  name: VideoEventName,
  position: number,
  duration: number,
) {
  const event_id = generateEventId(name);
  pushDL(
    withUserSignals({
      event: name,
      event_id,
      video_position: Math.round(position),
      video_duration: Math.round(duration),
      video_percent: duration ? Math.round((position / duration) * 100) : 0,
      page_type: "landing",
    }),
  );
  return event_id;
}

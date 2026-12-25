"use client";

import {
  pushIdentityReady,
  getOrCreateExternalId,
  getFbc,
  getFbp,
  generateEventId,
  buildMetaUserData,
  normalizeEmail,
  normalizePhone,
  prepareIdentityHashes,
  readyIdentityHashes,
} from "../../lib/analytics";

const STORAGE_KEY = "meta_user_identity";

export type UserIdentity = {
  email?: string;
  phone?: string;
  first_name?: string;
  last_name?: string;
};

declare global {
  interface Window {
    user_identity?: UserIdentity;
  }
}

// Builds a complete metaUserDataReady payload: nested user_data, flat top-level
// fields and the metaUserData object, all with real, normalized values, never
// "undefined". No live GTM tag listens for this event.
//
// Since 9-Dec-2026 (TRK-03, PR 1 of 2) it also carries em_sha256, ph_sha256 and
// fn_sha256 where their hashes are ready (lib/identity-hash.ts). Added beside
// the keys above; nothing is taken away here.
function buildIdentityPayload(identity: UserIdentity): Record<string, unknown> {
  const event_id = generateEventId("meta_userdata");
  const payload: Record<string, unknown> = {
    event: "metaUserDataReady",
    event_id,
    user_data: { ...identity },
  };
  if (identity.email) payload.email = normalizeEmail(identity.email);
  if (identity.phone) payload.phone = normalizePhone(identity.phone);
  if (identity.first_name) payload.first_name = identity.first_name;
  if (identity.last_name) payload.last_name = identity.last_name;
  const external_id = getOrCreateExternalId();
  const fbc = getFbc();
  const fbp = getFbp();
  if (external_id) payload.external_id = external_id;
  if (fbc) payload.fbc = fbc;
  if (fbp) payload.fbp = fbp;
  payload.metaUserData = buildMetaUserData(identity, event_id);
  Object.assign(payload, readyIdentityHashes(identity));
  return payload;
}

// There used to be a <UserIdentityTracker /> component here, mounted on every
// page by app/layout.tsx. On each page load it read the identity stored on the
// device and pushed metaUserDataReady with her email and phone, normalised but
// NOT hashed, into the dataLayer, where any tag could read it. Removed
// 30-Nov-2026.
//
// metaUserDataReady now fires only from persistUserIdentity below, at the
// moments she actually gives her details (the /decode gate, the /schedule
// form, /session-booked, /booking-confirmed), and always BEFORE the Lead push
// that follows it. The browser Lead tag (GTM tag 96) does not read this push:
// it takes its match keys from metaUserData on the `lead` push itself.
// persistUserIdentity is still what the Schedule push depends on, because
// trackSchedule merges in the identity it stores on the device.
//
// On one of the owner's own devices the push is withheld (pushIdentityReady in
// app/lib/analytics.ts), like the Lead that would follow it. The identity is
// still stored on the device, as before.

export function persistUserIdentity(data: Partial<UserIdentity>) {
  if (typeof window === "undefined") return;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const existing: UserIdentity = stored ? JSON.parse(stored) : {};
    const merged: UserIdentity = { ...existing, ...data };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    window.user_identity = merged;
    // Start hashing what she just gave, before anything is pushed, so the
    // conversion push that follows can read the hashes once they are ready.
    // Asynchronous: this call returns at once and never throws.
    void prepareIdentityHashes(merged);
    pushIdentityReady(buildIdentityPayload(merged));
  } catch {
    // non-critical
  }
}

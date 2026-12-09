/**
 * lib/consent-wording.ts: the questions she is asked, and the version of each.
 *
 * WHY ITS OWN FILE. The booking card (a client component) shows the label and
 * the server stores the version, and both must come from one place: a stored
 * row then always names the exact words she saw. This file imports nothing, so
 * the card can read it without pulling the D1 code in lib/consent.ts into the
 * browser bundle. lib/consent.ts re-exports everything here.
 *
 * CHANGING A SENTENCE. Never edit `text` on its own. Change `text` and give it
 * a new `version` in the same commit; old rows keep the old version, which is
 * the point of storing it.
 */

/** Every kind of consent the `consents` table holds. */
export const CONSENT_KINDS = ["call_recording", "quiz_gate"] as const;

export type ConsentKind = (typeof CONSENT_KINDS)[number];

export type ConsentWording = { version: string; text: string };

/**
 * The words shown, by kind. `null` means the question is not asked anywhere
 * yet, so nothing can be recorded for it: a row without the words she saw
 * would prove nothing.
 */
export const CONSENT_WORDING = {
  // The tick box on the booking card (app/schedule/ScheduleClient.tsx).
  // Optional, never pre-ticked. Her answer is stored whether she ticks or not.
  call_recording: {
    version: "rec-2026-12-a",
    text: "I record these calls for my own notes. It stays private, and I delete it if you don't join. Is that okay?",
  },
  // The quiz gate's box. Not asked yet; its wording arrives with that change.
  quiz_gate: null,
} as const satisfies Record<ConsentKind, ConsentWording | null>;

export function isConsentKind(kind: unknown): kind is ConsentKind {
  return typeof kind === "string" && (CONSENT_KINDS as readonly string[]).includes(kind);
}

/**
 * Her answer to the recording question as the Cal.com booking shows it:
 * "yes", "no", or "" when this device holds no answer (a booking finished on
 * another phone). Only a real boolean counts, so a missing or mangled stored
 * value can never read as a yes.
 */
export function recordingOkLabel(stored: unknown): "yes" | "no" | "" {
  if (stored === true) return "yes";
  if (stored === false) return "no";
  return "";
}

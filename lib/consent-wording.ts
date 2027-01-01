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
export const CONSENT_KINDS = ["call_recording", "quiz_gate", "report_reading"] as const;

export type ConsentKind = (typeof CONSENT_KINDS)[number];

export type ConsentWording = { version: string; text: string };

/**
 * The words shown, by kind. `null` means the question is not asked anywhere
 * yet, so nothing can be recorded for it: a row without the words she saw
 * would prove nothing.
 */
export const CONSENT_WORDING = {
  // Not asked on any page since 1-Jan-2027 (owner): he asks at the start of the
  // call. Until then a tick box on the booking card held it, and a page still
  // open from before may post an answer.
  call_recording: {
    version: "rec-2026-12-a",
    text: "I record these calls for my own notes. It stays private, and I delete it if you don't join. Is that okay?",
  },
  // The sentence under the quiz gate's button (app/decode/DecodeQuiz.tsx). Her
  // tap on the button is the yes. Until 1-Jan-2027 it stood beside a tick box
  // (gate-2026-12-a). Its last two words are the link to the privacy page
  // (QUIZ_GATE_PRIVACY_LINK below).
  quiz_gate: {
    version: "gate-2027-01-a",
    text: "By tapping Show my score, you confirm that you are 18 or older and agree that I can use your answers and reports to prepare your call and message you on WhatsApp. Privacy policy.",
  },
  // One sentence inside the WhatsApp message that asks for her report
  // (lib/confirm-reply.ts). A report she sends after that message went out is
  // stored as a yes under this version (lib/jobs/report-read.ts); nothing else
  // records this kind.
  report_reading: {
    version: "read-2026-12-a",
    text: "When you send your report, our software reads the values so I can prepare your map before the call.",
  },
} as const satisfies Record<ConsentKind, ConsentWording | null>;

/** The report-reading sentence, as the report-ask message carries it. */
export const REPORT_READING_SENTENCE: string = CONSENT_WORDING.report_reading.text;

/**
 * The words inside the quiz gate's sentence that are the link, and where the
 * link goes. The gate finds them in the sentence by text, so the label and
 * the link cannot drift apart (a test holds that the sentence contains them).
 */
export const QUIZ_GATE_PRIVACY_LINK = { label: "Privacy policy", href: "/privacy" } as const;

/**
 * The quiz gate's sentence in three parts: the words before the link, the
 * link's own words, and what follows. Split on the label itself, never on a
 * position, so editing the sentence cannot cut it in the wrong place.
 */
export function quizGateLabelParts(): { before: string; link: string; after: string } {
  const text: string = CONSENT_WORDING.quiz_gate.text;
  const link: string = QUIZ_GATE_PRIVACY_LINK.label;
  const at = text.lastIndexOf(link);
  if (at < 0) return { before: text, link: "", after: "" };
  return { before: text.slice(0, at), link, after: text.slice(at + link.length) };
}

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

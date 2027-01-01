/**
 * lib/quiz-lead-answer.ts — PURE. The JSON /api/quiz-lead answers with, and
 * how the browser reads the one new field in it.
 *
 * WHY
 * When the owner tests his own funnel, the server already knows it is him
 * (lib/meta-test-code routeMetaSend) and routes the server Lead to Test Events
 * or does not send it. The browser did not know, so the browser Lead still
 * went out as a real one. His desk browser carries the owner-device marker
 * (lib/pageview-beacon), but an in-app browser (Instagram, Facebook) shares no
 * storage with it. So the server says so in its answer, the quiz sets the
 * marker in that browser, and from then on the Lead there, and the Schedule on
 * the booking page that follows, are withheld (app/lib/analytics ownerDevice).
 *
 * WHAT A VISITOR GETS
 * Exactly what she always got: { ok: true }, or { ok: true, botCheck } when the
 * bot check could not verify her. The ownerTest key does not exist in her
 * answer at all, and the browser treats anything but the literal `true` as
 * "not the owner".
 *
 * Imports nothing, so the quiz can load it without pulling server code in.
 */

export type QuizLeadAnswer = { ok: true; botCheck?: string; ownerTest?: true };

/**
 * The answer body. `botCheck` is the bot check's "unverified" mark, or
 * undefined when the submission was verified. `ownerTest` is whether the Meta
 * routing treated this submission as the owner's own.
 */
export function quizLeadAnswer(o: { botCheck?: string; ownerTest: boolean }): QuizLeadAnswer {
  const body: QuizLeadAnswer = o.botCheck ? { ok: true, botCheck: o.botCheck } : { ok: true };
  if (o.ownerTest === true) body.ownerTest = true;
  return body;
}

/** Does a parsed answer say "this was the owner's own test"? Only the literal true counts. */
export function saysOwnerTest(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { ownerTest?: unknown }).ownerTest === true;
}

/**
 * The same question, asked of the fetch Response. Reads a clone, so the caller
 * can still read the body. Anything unreadable is "not the owner": a visitor's
 * Lead must never be withheld because an answer could not be parsed.
 */
export async function answerSaysOwnerTest(res: { clone(): { json(): Promise<unknown> } }): Promise<boolean> {
  try {
    return saysOwnerTest(await res.clone().json());
  } catch {
    return false;
  }
}

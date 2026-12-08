/**
 * The quiz's first question, in a plain module so /decode can show it as a
 * one-tap start (Cialdini's commitment and consistency: a small first yes) and
 * the quiz can accept that answer, from ONE source. Every option label is a
 * stored value and a scoring weight (lib/lead-score.ts), so this copy must not
 * drift from the quiz's: lib/decode-landing.test.ts holds this copy identical
 * to the first entry of QUESTIONS in DecodeQuiz.tsx.
 */
export const FIRST_QUESTION = {
  id: "stuck",
  q: "How long has your weight been stuck?",
  options: ["Less than 6 months", "6 months to 1 year", "1 to 3 years", "More than 3 years"],
};

/**
 * How many questions the quiz asks (9-Dec-2026, WP-A5). /decode says it
 * twice, in the line under every button and in the first of its three
 * steps, and the page is a server component that cannot read a value out of
 * the quiz's client file, so the count sits here beside the first question,
 * for the same reason.
 *
 * It is a copy, and a copy can go stale: lib/decode-quiz-order.test.ts holds
 * it equal to the length of QUESTIONS in DecodeQuiz.tsx, so adding or
 * dropping a question fails the suite until this number follows. Nothing a
 * visitor reads types the number again: lib/decode-landing.test.ts refuses a
 * digit written by hand in front of the words quick taps.
 */
export const QUESTION_COUNT = 12;

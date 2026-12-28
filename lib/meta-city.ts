/**
 * lib/meta-city.ts — her city as the text Meta's `ct` match key is hashed from.
 *
 * buildUserData (lib/server-tracking.ts) asks here for every event, so a city
 * answer means the same thing on a Lead, a QuizComplete, a Schedule and a
 * Purchase. Pure: no imports, no hashing, no network.
 *
 * The /decode quiz offers fixed options (app/decode/DecodeQuiz.tsx, "Which
 * city do you live in?"); the booking form takes any text. lib/meta-city.test.ts
 * holds the quiz's list to the rules below.
 */

/** Answers that name no city, in the cleaned form. */
const NO_CITY = new Set(["somewhereelse", "kerala"]);

/** Answers whose city goes by another name, cleaned form → city. */
const CITY_NAME = new Map([["delhincr", "delhi"]]);

/**
 * Meta's form of a city name: lower case, no spaces or punctuation ("New
 * Delhi" → "newdelhi"). "" when the answer is not a city or nothing is left
 * of it, and then no `ct` is sent.
 */
export function metaCity(raw: string | undefined): string {
  const city = (raw ?? "").replace(/[^a-z0-9]/gi, "").toLowerCase();
  return NO_CITY.has(city) ? "" : CITY_NAME.get(city) ?? city;
}

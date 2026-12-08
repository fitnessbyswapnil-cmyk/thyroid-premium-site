/**
 * lib/decode-resume.ts: the result a returning woman is shown.
 *
 * Her WhatsApp result has a "View my result" button that reopens
 * /decode/quiz?leadId=<id>. The link carries her lead id and nothing else, so
 * the page reads the number she saw from her own row (GET /api/lead-status,
 * lib/lead-lookup.ts). These are the rules for that number:
 *
 *  - "no score known" is null, and null is never shown as a number. Only a
 *    value that reads as a whole 0 to 100 counts, and a real 0 stays 0.
 *  - The sheet wins. A score in the address (?s=, which no link of ours
 *    builds) is only a fallback for when her row cannot be read.
 *
 * No imports, so `node --test` and the client bundle can both load it.
 */

const PLAIN_NUMBER = /^\d{1,3}(\.\d+)?$/;

const inRange = (n: number | null | undefined): number | null =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;

/**
 * A score from text (a query value or a sheet cell). null for nothing, blank,
 * anything that is not a plain number, and anything outside 0 to 100. A
 * decimal is rounded to the nearest whole number.
 */
export function parseResumeScore(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (!PLAIN_NUMBER.test(text)) return null;
  const n = Math.round(Number(text));
  return n >= 0 && n <= 100 ? n : null;
}

/** The sheet's score when it has one, else the one from the address, else null. */
export function pickResumeScore(urlScore: number | null, sheetScore: number | null): number | null {
  return inRange(sheetScore) ?? inRange(urlScore);
}

/** The older rows carry the score only inside this sentence. */
const SCORE_IN_SENTENCE = /Pattern score:\s*(\d{1,3})/i;

/**
 * The number she saw, from her row: the score cell first, then the sentence
 * the quiz wrote before that column existed. null when neither reads.
 */
export function storedPatternScore(scoreCell: string, sentenceCell: string): number | null {
  return parseResumeScore(scoreCell) ?? parseResumeScore(sentenceCell.match(SCORE_IN_SENTENCE)?.[1]);
}

/** How many signs her answers showed, from its cell. null when it does not read as a count. */
export function storedMarkersHit(cell: string): number | null {
  const text = cell.trim();
  return /^\d{1,2}$/.test(text) ? Number(text) : null;
}

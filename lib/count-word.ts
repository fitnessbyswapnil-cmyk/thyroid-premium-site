/**
 * lib/count-word.ts: PURE. A count as a word, for a heading that opens with
 * one ("Twelve questions.").
 *
 * The /decode quiz's start screen takes its number from the length of its own
 * question list and words it here, so the heading follows the list instead of
 * a typed word (9-Dec-2026, QZ-05). Past the end of the list below, the count
 * is shown in digits rather than left blank.
 */
const COUNT_WORDS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen",
  "Nineteen", "Twenty",
];

export const countWord = (n: number): string => COUNT_WORDS[n] ?? String(n);

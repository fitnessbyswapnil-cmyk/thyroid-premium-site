/**
 * The score a returning woman is shown (QZ-01).
 *
 * Her WhatsApp result's "View my result" button reopens /decode/quiz with her
 * lead id and no score. These rules decide what number, if any, the page may
 * draw. The guard is tested both ways: a missing or unreadable score is null
 * (never a number), and a real score, including a real 0, comes through.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseResumeScore, pickResumeScore, storedMarkersHit, storedPatternScore } from "./decode-resume.ts";

test("no score in the link reads as no score, not as 0", () => {
  // new URLSearchParams("leadId=x").get("s") is null: the live link's case.
  assert.equal(parseResumeScore(new URLSearchParams("leadId=dq_1764512345678_ab12cd").get("s")), null);
  for (const raw of [null, undefined, "", "  ", "abc", "101", "-1"]) {
    assert.equal(parseResumeScore(raw), null, JSON.stringify(raw));
  }
});

test("anything that is not a plain 0 to 100 number is no score", () => {
  for (const raw of ["NaN", "Infinity", "1e2", "0x10", "57/100", "57%", "1000", "100.6", "=1+1", "5 7"]) {
    assert.equal(parseResumeScore(raw), null, raw);
  }
});

test("a real score comes through, and a real 0 stays 0", () => {
  assert.equal(parseResumeScore("0"), 0);
  assert.equal(parseResumeScore("57"), 57);
  assert.equal(parseResumeScore("100"), 100);
  assert.equal(parseResumeScore(" 71 "), 71, "a padded cell still reads");
  assert.equal(parseResumeScore("56.6"), 57, "a decimal is rounded to the nearest whole number");
  assert.equal(parseResumeScore("14.2"), 14);
});

test("the sheet's score wins, the link's is the fallback, and neither means none", () => {
  assert.equal(pickResumeScore(null, 57), 57);
  assert.equal(pickResumeScore(40, 57), 57);
  assert.equal(pickResumeScore(40, null), 40);
  assert.equal(pickResumeScore(null, null), null);
  assert.equal(pickResumeScore(40, 0), 0, "a stored 0 is a score and still wins");
  assert.equal(pickResumeScore(0, null), 0);
});

test("a value outside 0 to 100 is never picked", () => {
  assert.equal(pickResumeScore(null, 101), null);
  assert.equal(pickResumeScore(null, -1), null);
  assert.equal(pickResumeScore(null, Number.NaN), null);
  assert.equal(pickResumeScore(40, 250), 40, "an unreadable sheet value falls back to the link");
  assert.equal(pickResumeScore(250, null), null);
});

test("her stored score: the score cell first, then the older sentence, else none", () => {
  const sentence = "Report: No, I have not done one | Work: Homemaker | Pattern score: 71/100 (5/7)";
  assert.equal(storedPatternScore("57", ""), 57);
  assert.equal(storedPatternScore("57", sentence), 57, "the cell wins over the sentence");
  assert.equal(storedPatternScore("", sentence), 71);
  assert.equal(storedPatternScore("", ""), null);
  assert.equal(storedPatternScore("", "Report: Yes, but it is older | Work: Homemaker"), null);
  assert.equal(storedPatternScore("abc", ""), null);
  assert.equal(storedPatternScore("", "Pattern score: 250/100"), null, "out of range in the sentence is no score");
  assert.equal(storedPatternScore("0", ""), 0);
});

test("her stored sign count reads only as a small whole number", () => {
  assert.equal(storedMarkersHit("4"), 4);
  assert.equal(storedMarkersHit(" 0 "), 0);
  for (const cell of ["", "  ", "four", "-1", "4.5", "4/7", "123"]) assert.equal(storedMarkersHit(cell), null, JSON.stringify(cell));
});

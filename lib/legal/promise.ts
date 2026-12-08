/**
 * lib/legal/promise.ts — PURE. The written promise, typed once (OFF-02).
 *
 * One promise, the same on the /decode page, in the Terms of Service v1.1
 * (clause 15.4) and on the after-call summary. The page and the summary read
 * it from here. The Terms text is a frozen literal (lib/legal/terms-v1-1.ts),
 * so it carries the sentence typed out, and lib/legal/promise.test.ts fails
 * if the two ever differ by a character.
 *
 * THE WORDS ARE THE OWNER'S AND THE LAWYER'S. Do not reword, shorten or
 * "improve" either sentence here. A change to the promise is a new Terms
 * version (a new terms-v1-N.ts), never an edit to this file alone.
 *
 * WHAT IT PROMISES. More coaching, which is his to give. It does not promise
 * a result, and its last sentence keeps medicine and dose with her doctor.
 *
 * No imports, on purpose: the page can read it without pulling anything else
 * into its bundle.
 */

/** How long she follows and logs the plan before the promise applies, in weeks. */
export const PROMISE_WEEKS = 12;
/** The loss the promise is measured against, in kilograms. */
export const PROMISE_KG = 5;
/** The extra coaching he gives at no cost, in weeks. */
export const PROMISE_EXTRA_WEEKS = 4;

/** The promise in full: the Terms (15.4) and the after-call summary. */
export const PROMISE =
  `Follow the plan and log it: your meals, your walks, your weekly check-in. ` +
  `If you do that for ${PROMISE_WEEKS} weeks and have not lost at least ${PROMISE_KG} kg, ` +
  `I coach you for ${PROMISE_EXTRA_WEEKS} more weeks at no cost. ` +
  `No refund, no fine print beyond this. Your medicine and dose stay with your doctor.`;

/** The short form: the one line under the /decode headline. It says nothing the full promise does not. */
export const PROMISE_SHORT =
  `Follow the plan and log it. ` +
  `If you have not lost ${PROMISE_KG} kg in ${PROMISE_WEEKS} weeks, ` +
  `I coach you ${PROMISE_EXTRA_WEEKS} more weeks at no cost.`;

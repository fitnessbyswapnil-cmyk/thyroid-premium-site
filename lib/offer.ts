/**
 * lib/offer.ts — PURE. The programme's price, typed once (OFF-01).
 *
 * This is the only file where a programme price is typed. The /decode price
 * line, the after-call PDF and the payment-link tiers (lib/payment-links.ts
 * OFFERED_TIERS) all read it from here, so the page, the PDF and the link he
 * sends cannot say three different numbers.
 *
 * THE FIGURE IS THE OWNER'S. To change the price, change the numbers below and
 * nothing else. The two parts must add up to the price (lib/offer.test.ts
 * fails until they do). The second part falls due on a day, never on a result.
 *
 * NEVER IN AN AD. Nothing here may be copied into ad copy, an ad creative or
 * og:description. A price on the page is allowed; a price in an ad is not.
 *
 * No imports, on purpose: a page can read the price without pulling the D1
 * code behind lib/payment-links.ts into its bundle.
 */

/** The 3-month programme, in rupees. */
export const PROGRAMME_PRICE = 25000;
/** Paid in two parts: this much on the day she starts… */
export const PART_ONE = 15000;
/** …and this much on day PART_TWO_DAY. */
export const PART_TWO = 10000;
/** The day of the programme the second part falls due. */
export const PART_TWO_DAY = 30;

/** Indian grouping, the same as lib/payment-links tierLabel (a test holds the two together). */
const rupee = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** "₹25,000" */
export const programmePrice = (): string => rupee(PROGRAMME_PRICE);

/** "₹15,000 now and ₹10,000 on day 30" */
export const twoParts = (): string => `${rupee(PART_ONE)} now and ${rupee(PART_TWO)} on day ${PART_TWO_DAY}`;

/** "₹25,000, or two parts: ₹15,000 now and ₹10,000 on day 30" */
export const programmePriceWithParts = (): string => `${programmePrice()}, or two parts: ${twoParts()}`;

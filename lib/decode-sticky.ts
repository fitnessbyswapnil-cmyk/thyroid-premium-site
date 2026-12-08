/**
 * When the /decode sticky bar stands down (9-Dec-2026, WP-A5: LP-01).
 *
 * The bar is the page's way to start from anywhere. It stands down only while
 * an inline button (a link to the quiz outside the bar) is FULLY on screen:
 * then that button is the one way to start and the bar would only repeat it.
 * A button that is half on screen does not count, so the first screen of a
 * phone always has a whole button: the page's own, or the bar.
 *
 * `ratios` is the share of each inline button that is on screen, 0 to 1, as
 * IntersectionObserver reports it.
 */
export function stickyShouldHide(ratios: readonly number[]): boolean {
  return ratios.some((ratio) => ratio >= 1);
}

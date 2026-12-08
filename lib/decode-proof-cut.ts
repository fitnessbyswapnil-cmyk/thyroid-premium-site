/**
 * The first view of /decode's proof (9-Dec-2026, WP-A5: LP-01).
 *
 * The page opens each kind of proof with a few items and keeps the rest one
 * tap away, behind "See more results", in the same place and the same shape.
 * Nothing is dropped: an item that is not in the first view is in the rest.
 */
export const FIRST_VIEW = { photos: 4, chats: 3, videos: 3 } as const;

/** The first `show` items, and every other one, in their own order. */
export function firstView<T>(items: readonly T[], show: number): { top: T[]; more: T[] } {
  const cut = Math.max(0, Math.floor(show));
  return { top: items.slice(0, cut), more: items.slice(cut) };
}

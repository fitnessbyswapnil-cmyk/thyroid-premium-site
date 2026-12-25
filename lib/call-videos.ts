/**
 * The owner's own videos for a woman who can book a call or has booked one.
 *
 * null means the video does not exist yet, and nothing is shown for it: no
 * card on /booking-confirmed, no row on the quiz's score screen. To put one
 * up, upload the file to the media bucket under a NEW name and write its
 * address and its first picture here:
 *
 *   { src: "https://media.swapnilumbarkarfitness.in/videos/<name>.mp4", poster: "/media/<name>.jpg" }
 */
export type CallVideo = { src: string; poster: string };

/** "How the 90 days work": the booked page, and the score screen. */
export const OFFER_VIDEO: CallVideo | null = null;

/** "On the tablet, and still stuck?": the booked page. */
export const STUCK_VIDEO: CallVideo | null = null;

/** The cards whose video exists, in the order given. */
export function withVideo<T extends { video: CallVideo | null | undefined }>(
  cards: T[],
): (T & { video: CallVideo })[] {
  return cards.filter((c): c is T & { video: CallVideo } => Boolean(c.video?.src));
}

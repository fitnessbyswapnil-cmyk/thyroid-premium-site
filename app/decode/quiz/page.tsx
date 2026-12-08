import type { Metadata } from "next";
import DecodeQuiz from "../DecodeQuiz";
import s from "../DecodeQuiz.module.css";

/**
 * /decode/quiz — the quiz on a page of its own.
 *
 * Once she has tapped "get my score" she has decided to start; from that point
 * every other thing on /decode is a distraction, and on a phone it was a
 * distraction she could scroll into mid-quiz. This page has the brand line, the
 * quiz, and — after the score — the checkout. Nothing else. No sticky bar (the
 * only action is already on screen), no proof sections, no footer CTA.
 *
 * Ad traffic goes to /decode; this is only ever reached from a CTA there, so it
 * is noindex like the other funnel steps.
 */
// 9-Dec-2026 (WP-A5, LP-02): the call has one name in the whole /decode
// funnel, "Thyroid Root Cause Call". The title said "Book your consultation"
// and the header below "Thyroid Root Cause Session". The step count in the
// title was left as it was then.
// 9-Dec-2026 (WP-A14, QZ-06): the title carries no step count. It said
// "Step 1 of 2" while the booking card counted three; the one count in the
// funnel is the booking card's own (BOOKING_CARD in ../DecodeQuiz.tsx).
export const metadata: Metadata = {
  title: "Book your Thyroid Root Cause Call | Swapnil Umbarkar",
  robots: { index: false, follow: false },
};

export default function DecodeQuizPage() {
  return (
    // Same palette as the page she came from. Without theme-decode the brand
    // line, the progress bar and every selected-answer border rendered in the
    // free funnel's electric green, one tap after a red CTA — which is the
    // ad-to-page break the palette exists to close, reopened at the step where
    // she is actually deciding. theme-clinic carries the same rule forward.
    //
    // Cream to the edges (5-Dec-2026): the quiz used to sit in a white block
    // on this page. The header holds the session's name and a quiet close;
    // its old "Back" link (which left the quiz and lost every answer) no
    // longer sits beside the quiz's own Back. Since 6-Dec-2026 the coach's
    // name and photo appear nowhere on the question screens (owner: "it is a
    // distraction"), so each question has the screen to itself.
    //
    // Premium look (6-Dec-2026): the session's name is a sentence-case label in
    // muted ink, the page's label voice, rather than tiny tracked capitals.
    // decode-quiz-page lets app/decode/premium/quiz.css reach this page alone.
    <main className="theme-decode theme-clinic decode-premium decode-quiz-page min-h-screen" style={{ background: "var(--clinic-cream)" }}>
      <header className="mx-auto flex w-full max-w-[600px] items-center justify-between gap-3 pl-5 pr-5 pt-3">
        <p className="m-0 text-[length:var(--fs-2xs)] font-bold text-[var(--dp-muted)]">
          Your free Thyroid Root Cause Call
        </p>
        <a href="/decode" className={s.close} aria-label="Leave the quiz and go back to the page">
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
            <path d="M1.5 1.5l11 11M12.5 1.5l-11 11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </a>
      </header>
      <DecodeQuiz autostart />
    </main>
  );
}

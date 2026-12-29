import type { ReactNode } from "react";
import { COACH_NAME } from "@/app/lib/authority";
import { CALL_FEE_TEXT } from "@/app/lib/pricing";
import { BOOKS } from "@/lib/books";
import BookCover, { coverFont } from "./BookCover";

/** A line of a book, with "2-minute" and words like it kept on one line. */
const kept = (line: string) =>
  line.split(/(\d+-\w+)/).map((part, i) => (i % 2 ? <span key={i} className="co-keep">{part}</span> : part));

/**
 * What the call fee gets her: the 60-minute call and the 4 books, then the form
 * or the pay button handed in as children, then the small print.
 *
 * On a phone it is one column in that order, edge to edge. From 960px the books
 * stand on the left, and the call card with the form on the right. It sets its
 * own width from the window, so its parent must be centred in the window.
 *
 * Once she cannot pay (over), only the children are left, in the same place, so
 * what she typed there stays.
 *
 * The look is in app/decode/premium/call-offer.css (BookCover brings it in). It
 * needs no other stylesheet, and sets the colours the pay step reads (--pay-*).
 */
export default function CallOffer({ heading: Heading = "h2", time, noReport = false, over = false, light = false, id, children }: {
  /** "h1" where the offer is the main heading of its page. */
  heading?: "h1" | "h2";
  /** The call time she has picked, in words. It stands above the heading. */
  time?: string;
  /** She has no thyroid report yet. */
  noReport?: boolean;
  /** She has no pay button (any more): nothing is offered. */
  over?: boolean;
  /** The page around it is light: once over, no dark ground is left. */
  light?: boolean;
  id?: string;
  /** The form or the pay step. */
  children?: ReactNode;
}) {
  return (
    <section className={`co${over ? " co-over" : ""}${light ? " co-light" : ""} ${coverFont}`} id={id}>
      <div className="co-in">
        {!over && <div className="co-head">
          {/* Masked in session recordings, like her name. */}
          {time ? <p className="co-time" data-clarity-mask="true">Your call time: <b>{time}</b></p> : null}
          <Heading className="co-title">{CALL_FEE_TEXT} gets you the <span className="co-keep">60-minute</span> call and 4 books</Heading>
          <p className="co-lead">The books explain thyroid. The call explains yours.</p>
        </div>}

        {!over && <div className="co-stage" aria-hidden="true">
          <BookCover book="stuck" decorative />
          <BookCover book="kitchen" decorative />
          <BookCover book="diary" decorative />
          <BookCover book="report" decorative />
        </div>}

        {!over && <div className="co-call">
          <div className="co-who">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="co-photo" src="/avatars/coach-192.webp" alt={COACH_NAME} width={64} height={64} decoding="async" />
            <div>
              <h3 className="co-sub">1-to-1 call with me</h3>
              <p className="co-soft">60 minutes, on Google Meet</p>
            </div>
          </div>
          <ul className="co-points">
            <li>{noReport ? "I tell you which tests to ask your doctor about" : "I read your report with you"}</li>
            <li>You get your Root Cause Map</li>
            <li>You know if my coaching fits you</li>
          </ul>
        </div>}

        {!over && <div className="co-library">
          <h3 className="co-sub">4 PDF books, yours to keep</h3>
          <ul className="co-books">
            {BOOKS.map((b) => (
              <li key={b.key}>
                <BookCover book={b.key} decorative />
                <div>
                  <p className="co-name">{b.title}</p>
                  <p className="co-soft">{kept(b.line)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>}

        <div className="co-form">
          {children}
          {!over && <p className="co-small">
            The books open as soon as you pay. If no time suits you, I return your {CALL_FEE_TEXT} and the books stay yours.
          </p>}
          {!over && <p className="co-small">3-month coaching is separate.</p>}
        </div>
      </div>
    </section>
  );
}

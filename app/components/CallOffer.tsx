import localFont from "next/font/local";
import { Fragment, type ReactNode } from "react";
import { COACH_NAME } from "@/app/lib/authority";
import { BOOKS, type BookKey } from "@/lib/books";
import BookCover from "./BookCover";
import "@/app/decode/premium/call-offer.css";

/** The heading's face: the file and options /decode uses, so a page outside /decode loads the same one. */
const wide = localFont({
  src: [{ path: "../fonts/archivo-expanded-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-wide",
  adjustFontFallback: false,
});

/** The time in pieces that stay whole, so a line ends after a comma only. */
const inPieces = (time: string) =>
  time.split(", ").map((part, i, all) => (
    <Fragment key={i}><span className="co-keep">{part}{i < all.length - 1 && ","}</span>{i < all.length - 1 && " "}</Fragment>
  ));

/**
 * What the call changes for her: her own question, today beside after the call,
 * who she talks to, the 4 covers in a small row, then the form or the pay button
 * handed in as children, and the books in full.
 *
 * On a phone it is one column in that order, edge to edge. From 960px the books
 * stand on the left, and everything else on the right. It sets its own width
 * from the window, so its parent must be centred in the window.
 *
 * Once she cannot pay (over), only the children are left, in the same place, so
 * what they show stays.
 *
 * The look is in app/decode/premium/call-offer.css. It needs no other
 * stylesheet, and sets the colours the pay step reads (--pay-*).
 */
export default function CallOffer({ heading: Heading = "h2", time, asked, first, books = true, noReport = false, over = false, id, children }: {
  /** "h1" where the offer is the main heading of its page. */
  heading?: "h1" | "h2";
  /** A call time the server keeps for her, in words. It is the heading then. */
  time?: string;
  /** The question she picked in the quiz, as she read it. Masked in session recordings. */
  asked?: string;
  /** The book that stands first. */
  first?: BookKey;
  /** false: no picture, no list and no words about the books. */
  books?: boolean;
  /** She has no thyroid report yet. */
  noReport?: boolean;
  /** She has no pay button (any more): nothing is offered. */
  over?: boolean;
  id?: string;
  /** The form or the pay step. */
  children?: ReactNode;
}) {
  const shelf = [...BOOKS.filter((b) => b.key === first), ...BOOKS.filter((b) => b.key !== first)];
  return (
    <section className={`co${over ? " co-over" : ""}${books ? "" : " co-bare"} ${wide.variable}`} id={id}>
      <div className="co-in">
        {!over && <div className="co-head">
          {time ? (
            // Masked in session recordings, like her name.
            <div className="co-time">
              <Heading className="co-clock" data-clarity-mask="true">{inPieces(time)}</Heading>
              <p className="co-soft">This time is yours once you pay.</p>
            </div>
          ) : (
            <>
              {asked && <p className="co-soft">You asked</p>}
              {asked && <p className="co-asked" data-clarity-mask="true">{asked}</p>}
              <Heading className="co-title">After this call, you stop guessing.</Heading>
            </>
          )}
        </div>}

        {!over && <table className="co-change">
          <thead>
            <tr><th scope="col">Today</th><th scope="col">After our call</th></tr>
          </thead>
          <tbody>
            <tr><td>One more diet to try</td><td>You know what to fix first</td></tr>
            {noReport ? (
              <tr><td>Not sure which test you need</td><td>You know which tests to ask your doctor about</td></tr>
            ) : (
              <tr><td>A report you cannot read</td><td>You know what your numbers mean</td></tr>
            )}
            <tr><td>Blaming yourself</td><td>You know why it stopped working</td></tr>
          </tbody>
        </table>}

        {!over && <div className="co-call">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="co-photo" src="/avatars/coach-192.webp" alt={COACH_NAME} width={58} height={58} decoding="async" />
          <div>
            <h3 className="co-sub">60 minutes, <span className="co-keep">1-to-1</span> with me</h3>
            <p className="co-soft">On Google Meet. Your Root Cause Map is yours to keep, even if you never join my coaching.</p>
          </div>
        </div>}

        <div className="co-form">
          {/* With a time kept for her, the heading holds it already. */}
          {!over && !time && <div className="co-next">
            <h3 className="co-sub">What happens next</h3>
            <ol role="list">
              <li>Pay for your call</li>
              <li>Pick your day and time</li>
              <li>We talk for 60 minutes</li>
            </ol>
          </div>}
          {/* Hidden from 960px, where the books stand beside the button. */}
          {!over && books && <div className="co-row">
            <p>With your call: <span className="co-keep">4 PDF books</span></p>
            <div className="co-covers">{shelf.map((b) => <BookCover key={b.key} book={b.key} />)}</div>
          </div>}
          {children}
        </div>

        {!over && books && <div className="co-library">
          <h3 className="co-sub">With your call: 4 PDF books</h3>
          <p className="co-soft">They open on your phone. The first one opens when your time is booked. The other 3 open after our call.</p>
          {/* The 4 books in one picture. Each is named in the list below, so it has no words of its own. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="co-stage" src="/books/books-set.webp" alt="" width={1170} height={1500} loading="lazy" decoding="async" />
          <ul className="co-points">
            {shelf.map((b) => <li key={b.key}>{b.title}</li>)}
          </ul>
        </div>}
      </div>
    </section>
  );
}

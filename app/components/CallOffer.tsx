import { Fragment, type ReactNode } from "react";
import { BOOKS, type BookKey } from "@/lib/books";
import BookSlides from "./BookSlides";
import "@/app/decode/premium/call-offer.css";

/** The time in pieces that stay whole, so a line ends after a comma only. */
const inPieces = (time: string) =>
  time.split(", ").map((part, i, all) => (
    <Fragment key={i}><span className="co-keep">{part}{i < all.length - 1 && ","}</span>{i < all.length - 1 && " "}</Fragment>
  ));

/**
 * The offer of the call: her own question and what the call does with it, the 4
 * books sliding by themselves, then the pay step handed in as children. One
 * column, 480px at most, on every screen. The pay step stays at the bottom edge
 * until its own place is on the screen. It sets its own width from the window,
 * so its parent must be centred in the window.
 *
 * Once she cannot pay (over), only the children are left, in the same place, so
 * what they show stays.
 *
 * The look is in app/decode/premium/call-offer.css. It needs no other
 * stylesheet, and sets the colours the pay step reads (--pay-*).
 */
export default function CallOffer({ heading: Heading = "h2", time, asked, first, books = true, over = false, id, children }: {
  /** "h1" where the offer is the main heading of its page. */
  heading?: "h1" | "h2";
  /** A call time the server keeps for her, in words. It is the heading then. */
  time?: string;
  /** The question she picked in the quiz, as she read it. Masked in session recordings. */
  asked?: string;
  /** The book that stands first. */
  first?: BookKey;
  /** false: no pictures and no words about the books. */
  books?: boolean;
  /** She has no pay button (any more): nothing is offered. */
  over?: boolean;
  id?: string;
  /** The pay step. */
  children?: ReactNode;
}) {
  const shelf = [...BOOKS.filter((b) => b.key === first), ...BOOKS.filter((b) => b.key !== first)];
  return (
    <section className={`co${over ? " co-over" : ""}`} id={id}>
      <div className="co-in">
        {!over && <div className="co-head">
          {time ? (
            <>
              <p className="co-asked">This time is yours once you pay.</p>
              {/* Masked in session recordings, like her name. */}
              <Heading className="co-title" data-clarity-mask="true">{inPieces(time)}</Heading>
            </>
          ) : asked ? (
            <>
              <p className="co-asked" data-clarity-mask="true">“{asked}”</p>
              <Heading className="co-title">We answer it on your <span className="co-keep">60-minute</span> call.</Heading>
            </>
          ) : (
            <>
              <p className="co-asked">On your <span className="co-keep">60-minute</span> call</p>
              <Heading className="co-title">We find what to fix first.</Heading>
            </>
          )}
        </div>}

        {!over && books && <>
          <BookSlides shelf={shelf} />
          <p className="co-with">4 PDF books come with your call</p>
        </>}

        <div className="co-form">{children}</div>
      </div>
    </section>
  );
}

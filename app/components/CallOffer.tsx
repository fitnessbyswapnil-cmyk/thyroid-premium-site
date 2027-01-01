import localFont from "next/font/local";
import { Fragment, type ReactNode } from "react";
import { COACH_NAME } from "@/app/lib/authority";
import { CALL_FEE_TEXT } from "@/app/lib/pricing";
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

/** A line of a book, with "2-minute" and words like it kept on one line. */
const kept = (line: string) =>
  line.split(/(\d+-\w+)/).map((part, i) => (i % 2 ? <span key={i} className="co-keep">{part}</span> : part));

/** The time in pieces that stay whole, so a line ends after a comma only. */
const inPieces = (time: string) =>
  time.split(", ").map((part, i, all) => (
    <Fragment key={i}><span className="co-keep">{part}{i < all.length - 1 && ","}</span>{i < all.length - 1 && " "}</Fragment>
  ));

/**
 * What the call fee gets her: her time and her question, the 60-minute call and
 * the 4 books, then the form or the pay button handed in as children, then the
 * small print.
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
export default function CallOffer({
  heading: Heading = "h2", step = false, time, onChange, locked = false, question, first, books = true,
  noReport = false, over = false, light = false, id, children,
}: {
  /** "h1" where the offer is the main heading of its page. */
  heading?: "h1" | "h2";
  /** "Step 3 of 3" stands on top. */
  step?: boolean;
  /** The call time she has picked, in words. It is the heading then. */
  time?: string;
  /** Her tap on "Change" beside the time. Without it there is no such button. */
  onChange?: () => void;
  /** The payment is opening: "Change" cannot be tapped. */
  locked?: boolean;
  /** Her question, as she read it. */
  question?: string;
  /** The book that stands first, with a mark. */
  first?: BookKey;
  /** false: no picture, no list and no words about the books. */
  books?: boolean;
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
  const shelf = [...BOOKS.filter((b) => b.key === first), ...BOOKS.filter((b) => b.key !== first)];
  return (
    <section className={`co${over ? " co-over" : ""}${light ? " co-light" : ""}${books ? "" : " co-bare"} ${wide.variable}`} id={id}>
      <div className="co-in">
        {!over && <div className="co-head">
          {step && <p className="co-step">Step 3 of 3</p>}
          {/* Her time and her question are masked in session recordings, like her name. */}
          {time ? (
            <div className="co-time">
              <div className="co-when">
                <Heading className="co-clock" data-clarity-mask="true">{inPieces(time)}</Heading>
                {onChange && <button type="button" className="co-change" disabled={locked} style={{ color: "var(--co-gold)", textDecoration: "underline", opacity: locked ? 0.45 : 1 }} onClick={onChange}>Change</button>}
              </div>
              <p className="co-soft">This time is yours once you pay.</p>
            </div>
          ) : books ? (
            <>
              <Heading className="co-title">{CALL_FEE_TEXT} gets you the <span className="co-keep">60-minute</span> call and <span className="co-keep">4 PDF</span> books</Heading>
              <p className="co-lead">The books explain thyroid. The call explains yours.</p>
            </>
          ) : (
            <Heading className="co-title">Your <span className="co-keep">60-minute</span> call with me</Heading>
          )}
          {question ? (
            <div className="co-ask">
              <p className="co-soft">We start with your question:</p>
              <p className="co-question" data-clarity-mask="true">{question}</p>
            </div>
          ) : null}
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

        {!over && books && <div className="co-library">
          {/* The 4 books in one picture. Each is named in the list below, so it has no words of its own. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="co-stage" src="/books/books-set.webp" alt="" width={1170} height={1040} decoding="async" />
          <h3 className="co-sub">The 4 books, yours to keep</h3>
          <ul className="co-books">
            {shelf.map((b) => (
              <li key={b.key}>
                <BookCover book={b.key} />
                <div>
                  {b.key === first && <p className="co-first">Start with this one tonight</p>}
                  <p className="co-name">{b.title}</p>
                  <p className="co-soft">{kept(b.line)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>}

        <div className="co-form">
          {children}
          {!over && (books || !time) && <p className="co-small">
            {books && "The PDF books open as soon as you pay."}
            {books && !time && " "}
            {!time && `If no time suits you, I return your ${CALL_FEE_TEXT}${books ? " and the books stay yours" : ""}.`}
          </p>}
          {!over && <p className="co-small">After the call, you decide. The <span className="co-keep">3-month</span> coaching is separate.</p>}
        </div>
      </div>
    </section>
  );
}

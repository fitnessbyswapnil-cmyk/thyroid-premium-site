import { Fragment } from "react";
import Image from "next/image";
import { COACH_NAME } from "@/app/lib/authority";
import { COACH_CERTS } from "./certificates";

/**
 * "Your coach" on /decode, kept small on purpose (7-Dec-2026, owner approved
 * Aakash Varma's funnel: the results do the selling, the coach part stays
 * short). One photo, his name, two lines and one line of certificates.
 *
 * What it says, and where each piece comes from:
 * - "5 years, one kind of client: Indian women with hypothyroidism." His own
 *   words in the /decode VSL (26-Nov): "for the last 5 years I have dedicated
 *   my practice to helping only one type of client, which is Indian women with
 *   hypothyroidism".
 * - "100+ thyroid women coached", the count the stat tiles also show. The Book
 *   buttons stopped carrying it on 24-Dec-2026.
 * - The certificates: exactly the four he names in the /decode VSL ("ACE
 *   certified, INFS certified and AIHM certified ... AHA BLS certified"), as
 *   one muted line built from app/decode/certificates.ts, so it can never
 *   name one that is not in that list. Hovering a name shows its issuer.
 *
 * Cut on 7-Dec-2026:
 * - "Scientific Thyroid Lean Method for fat loss" (his words, 14-Sep). The
 *   L.E.A.N. method block sits directly under this section and says it in
 *   full, so here it only repeated the next heading.
 * - The four certificate thumbnails that opened full size on a tap
 *   (CertificateShelf, 5-Dec). Four tiles in a 2x2 grid made this the
 *   longest section on a phone. Each name in the "Qualifications:" line now
 *   links to its scan instead, so the printed dates stay one tap away (see
 *   app/decode/certificates.ts on the lapsed ones). CertificateShelf.tsx stays: HashimotoProof
 *   still offers its single card when rendered without `premium`.
 *
 * No "Certified thyroid fat-loss coach" chip on the photo: none of the four
 * certificates carries that title.
 *
 * Layout (app/decode/premium/coach.css, .coach-intro): the section pill over
 * the centred heading, then the photo beside the two lines at every width,
 * phones included, and the certificate line under them.
 */
export default function CoachIntro() {
  return (
    <section className="coach-intro" aria-labelledby="coach-heading">
      <header className="coach-intro__head">
        <p className="section-label">Your coach</p>
        <h2 id="coach-heading" className="section-title text-balance">
          Hey, I&rsquo;m <span className="decode-gold">Coach Swapnil</span>.
        </h2>
      </header>

      <div className="coach-intro__grid">
        <div className="coach-intro__photo">
          <Image
            src="/hero/swapnil-coach-blazer.webp"
            alt={`${COACH_NAME}, thyroid fat-loss coach`}
            fill
            sizes="(max-width: 767px) 100vw, 480px"
            className="object-cover"
            loading="lazy"
          />
        </div>

        <div className="coach-intro__body">
          <p className="coach-intro__focus">
            5 years, one kind of client: Indian women with hypothyroidism.
          </p>
          {/* Ink, not red: the heading's "Coach Swapnil" is this section's
              one red word (6-Dec colour rule). */}
          <p className="coach-intro__count">
            <span className="coach-intro__num">100+</span> thyroid women coached
          </p>
        </div>

        {/* One line, no pictures (7-Dec-2026). Each name stays whole on a
            wrap ("AHA BLS" never splits), and a line only breaks after a
            dot, never before one. */}
        <p className="coach-intro__certs">
          Qualifications:{" "}
          {COACH_CERTS.map((cert, i) => (
            <Fragment key={cert.id}>
              {i > 0 ? "\u00a0\u00b7 " : null}
              {/* Each name opens its scan in a new tab, so the printed dates
                  stay one tap away (owner, 5-Dec: show all four, never hide
                  the dates; three are past them). */}
              <a
                className="coach-intro__cert"
                href={cert.src}
                target="_blank"
                rel="noopener"
                title={`${cert.issuer}: ${cert.award}`}
              >
                {cert.short}
              </a>
            </Fragment>
          ))}
        </p>
      </div>
    </section>
  );
}

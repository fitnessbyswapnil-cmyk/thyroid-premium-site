import Image from "next/image";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import CertificateShelf from "./CertificateShelf";
import { COACH_CERT_IDS } from "./certificates";

/**
 * "Meet your coach" on /decode, in the owner's own words (14-Sep-2026):
 * "Scientific Thyroid Lean Method for fat loss". The credentials are the four
 * he names himself in the /decode VSL ("ACE certified, INFS certified and AIHM
 * certified ... AHA BLS certified"), shown since 5-Dec-2026 as the certificates
 * themselves (CertificateShelf). The owner chose, on 5-Dec, to show all four
 * as issued, knowing ACE, AHA BLS and INFS are past their printed dates; the
 * dates stay visible in the full-size view. Nothing is added beyond those four.
 *
 * 6-Dec-2026 phase 1+2: the page's section system (a "Your coach" pill over
 * the centred heading), then his photo and, right after his words, the four
 * certificates as white tiles. Phones: one column, the photo about 88% of
 * the screen. Wide screens: photo left, words and certificates right,
 * centred against it. Same words as before; the layout lives in
 * app/decode/premium/coach.css (.coach-intro).
 *
 * No "Certified thyroid fat-loss coach" chip on the photo: none of the four
 * certificates carries that title, and a credential line has to be one a
 * visitor can check by tapping the certificate under it.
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
            src={COACH_IMAGE}
            alt={`${COACH_NAME}, thyroid fat-loss coach`}
            fill
            sizes="(max-width: 959px) min(calc(100vw - 48px), 440px), 450px"
            className="object-cover"
            loading="lazy"
          />
        </div>

        <div className="coach-intro__body">
          <p className="coach-intro__method">Scientific Thyroid Lean Method for fat loss</p>
          {/* 26-Nov, specific authority (Cialdini): his own words from the
              /decode VSL, "for the last 5 years I have dedicated my practice to
              helping only one type of client, which is Indian women with
              hypothyroidism". */}
          <p className="coach-intro__focus">
            5 years, one kind of client: Indian women with hypothyroidism.
          </p>
          {/* Ink, not red: the heading's "Coach Swapnil" is this section's
              one red word (6-Dec colour rule). */}
          <p className="coach-intro__count">
            <span className="coach-intro__num">100+</span> thyroid women coached
          </p>
          {/* 5-Dec-2026: the badges became the certificates themselves
              (owner sent the originals). Each opens full size on a tap. */}
          <CertificateShelf ids={COACH_CERT_IDS} />
          {/* "Your report will show why." was pulled on 08-Nov-2026. Set as a
              gold-ruled blockquote it read as the section's most important
              sentence, and its "why" had no referent — nothing above it asks a
              question. Read cold, it pointed at nothing. */}
        </div>
      </div>
    </section>
  );
}

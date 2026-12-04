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
 * Sits on the light clinic band.
 */
export default function CoachIntro() {
  return (
    <section className="px-4 py-12 md:px-6 md:py-16" aria-labelledby="coach-heading">
      <div className="mx-auto grid w-full max-w-[880px] grid-cols-1 items-center gap-8 md:grid-cols-[280px_1fr] md:gap-12">
        <div className="relative mx-auto aspect-square w-full max-w-[280px] overflow-hidden rounded-2xl">
          <Image
            src={COACH_IMAGE}
            alt={`${COACH_NAME}, thyroid fat-loss coach`}
            fill
            sizes="(max-width: 768px) 280px, 280px"
            className="object-cover"
            loading="lazy"
          />
        </div>

        <div>
          <p className="section-label">Meet your coach</p>
          <h2 id="coach-heading" className="section-title m-0 text-balance">
            Hey, I&rsquo;m <span className="decode-gold">Coach Swapnil</span>.
          </h2>
          <p className="mt-4 text-[length:var(--fs-lg)] font-bold leading-[var(--lh-tight)] text-[var(--t1)]">
            Scientific Thyroid Lean Method for fat loss
          </p>
          {/* 5-Dec-2026: the badges became the certificates themselves
              (owner sent the originals). Each opens full size on a tap. */}
          <CertificateShelf ids={COACH_CERT_IDS} />
          <p className="mt-3 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
            <span className="decode-gold">100+</span> thyroid women coached
          </p>
          {/* 26-Nov, specific authority (Cialdini): his own words from the
              /decode VSL, "for the last 5 years I have dedicated my practice to
              helping only one type of client, which is Indian women with
              hypothyroidism". */}
          <p className="mt-3 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t1)]">
            5 years, one kind of client: Indian women with hypothyroidism.
          </p>
          {/* "Your report will show why." was pulled on 08-Nov-2026. Set as a
              gold-ruled blockquote it read as the section's most important
              sentence, and its "why" had no referent — nothing above it asks a
              question. Read cold, it pointed at nothing. */}
        </div>
      </div>
    </section>
  );
}

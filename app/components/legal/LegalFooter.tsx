"use client";

/**
 * The site-wide legal footer (developer instructions §2, 6-Dec-2026): Terms,
 * No-Refund Policy, Privacy and Contact, the "by using this website" notice
 * and the copyright line, in small text under every public page. Mounted once
 * in app/layout.tsx; styles in app/legal.css (.legal-footer).
 *
 * The markup and the notice are the spec's own, word for word. One addition:
 * a Privacy Policy link, because /privacy exists and the quiz collects her
 * WhatsApp number and health answers. Email and year come from LEGAL_DETAILS,
 * never typed here.
 *
 * A client component only so it can read the path: the operator tools
 * (/admin, /crm, /inbox) and the /quiz-lab design drafts are not public pages
 * and get no footer. usePathname resolves during static prerendering, so a
 * public page's HTML already carries the footer and an operator page's does
 * not; nothing appears or vanishes after load. lib/legal/footer.test.ts
 * renders this file for real and checks both.
 *
 * /decode, /premium-plans and all paths below them get one short line of the same
 * four links instead, with no notice and no copyright line. The path decides
 * that during prerendering too, so the full footer never flashes there. On the
 * quiz, one sentence above the links says what she accepts by paying; legal.css
 * shows it only while the payment is on the page.
 *
 * The spaces around each "·" are the spec's own (its HTML has them). A no-break
 * space before the dot would not keep it off the start of a wrapped line: the
 * links are inline-block for their 24px tap height, and browsers always allow
 * a break beside an inline-block, no-break space or not.
 */
import { usePathname } from "next/navigation";
import { LEGAL_DETAILS } from "@/lib/legal/details";
import { INTERNAL_PATHS } from "@/lib/tracking-host";

/** Whole path segments: /admin and /admin/x hide it, /administrator would not. */
const NO_FOOTER = [...INTERNAL_PATHS, "/quiz-lab"];

const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export default function LegalFooter() {
  const pathname = usePathname() ?? "";
  if (NO_FOOTER.some((p) => isUnder(pathname, p))) return null;
  if (isUnder(pathname, "/decode")) return <ShortFooter pays={isUnder(pathname, "/decode/quiz")} />;
  if (isUnder(pathname, "/premium-plans")) return <ShortFooter />;

  return (
    <footer className="legal-footer">
      <p className="legal-footer__links">
        <a href="/terms-of-service" target="_blank" rel="noopener">
          Terms of Service
        </a>{" "}
        <span aria-hidden="true">·</span>{" "}
        <a href="/refund-policy" target="_blank" rel="noopener">
          No-Refund Policy
        </a>{" "}
        <span aria-hidden="true">·</span>{" "}
        <a href="/privacy" target="_blank" rel="noopener">
          Privacy Policy
        </a>{" "}
        <span aria-hidden="true">·</span> <a href={`mailto:${LEGAL_DETAILS.email}`}>Contact</a>
      </p>
      <p className="legal-footer__notice">
        By using this website, submitting a form, booking or attending a consultation, or making a payment, you
        agree to our{" "}
        <a href="/terms-of-service" target="_blank" rel="noopener">
          Terms of Service
        </a>{" "}
        and{" "}
        <a href="/refund-policy" target="_blank" rel="noopener">
          No-Refund Policy
        </a>
        . Heal Thyroid with Swapnil offers lifestyle coaching only and does not provide medical treatment.
      </p>
      <p className="legal-footer__copy">
        © {LEGAL_DETAILS.copyrightYear} Heal Thyroid with Swapnil · Swapnil Umbarkar · Mumbai, Maharashtra, India
      </p>
    </footer>
  );
}

/** One line of links. Each aria-label starts with the word shown, then names the page in full. */
function ShortFooter({ pays = false }: { pays?: boolean }) {
  return (
    <footer className="legal-footer">
      {pays && <p className="legal-footer__pay">By paying you accept the Terms and refund policy.</p>}
      <p className="legal-footer__links">
        <a href="/terms-of-service" target="_blank" rel="noopener" aria-label="Terms of Service">
          Terms
        </a>{" "}
        <span aria-hidden="true">·</span>{" "}
        <a href="/refund-policy" target="_blank" rel="noopener" aria-label="Refunds: No-Refund Policy">
          Refunds
        </a>{" "}
        <span aria-hidden="true">·</span>{" "}
        <a href="/privacy" target="_blank" rel="noopener" aria-label="Privacy Policy">
          Privacy
        </a>{" "}
        <span aria-hidden="true">·</span> <a href={`mailto:${LEGAL_DETAILS.email}`}>Contact</a>
      </p>
    </footer>
  );
}

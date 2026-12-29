import type { Metadata } from "next";
import Link from "next/link";
import { markdownToHtml } from "@/lib/legal/markdown";
import { fillLegal } from "@/lib/legal/fill";
import { legalDetailsFor, type LegalVersion } from "@/lib/legal/details";
import "./legal-document.css";

type OtherVersion = { lead: string; href: string; label: string };

/**
 * One published policy as a reading page: /terms-of-service, /refund-policy
 * and their per-version copies, /v1-0, /v1-1 and /v1-2 (developer instructions §1,
 * 6-Dec-2026).
 *
 * The policy text is published EXACTLY as supplied. Only its [square-bracket]
 * placeholders are filled (lib/legal/fill.ts, from lib/legal/details.ts), then
 * it is rendered to HTML (lib/legal/markdown.ts). That HTML is our own text,
 * never user input, so it goes in with dangerouslySetInnerHTML.
 *
 * The Effective Date filled in is the date of THIS text's version (`version`,
 * required), never the current version's: an archived copy keeps the date it
 * was accepted under.
 *
 * Version and Effective Date are not added here: they are already the first
 * lines of the text, so they show at the top exactly as written.
 *
 * Server component, zero client JS. Every page that uses it is force-static,
 * so this runs at build time only and costs the worker no CPU per request.
 *
 * Styles: ./legal-document.css (unlayered, so the global `a` reset in
 * globals.css does not strip link underlines).
 */
export default function LegalDocument({
  md,
  version,
  seeAlso,
  archivedNote,
  otherVersion,
}: {
  /** The policy's Markdown, exactly as supplied, placeholders unfilled. */
  md: string;
  /** The version of that text (its meta.version): which Effective Date fills it. */
  version: LegalVersion;
  /** The other policy, linked near the top. */
  seeAlso: { href: string; label: string };
  /** Shown in a small line above the text on an archived version's page. */
  archivedNote?: string;
  /**
   * A small line with a link to another version of the same policy, or a list
   * of them: the earlier versions from the current page, the current page from
   * an earlier version. A client who accepted an earlier version must be able
   * to find it from the page the footer links to.
   */
  otherVersion?: OtherVersion | OtherVersion[];
}) {
  const html = wrapTables(markdownToHtml(fillLegal(md, legalDetailsFor(version))));

  return (
    <>
      <header className="legal-doc__header">
        <Link href="/" className="legal-doc__home">
          Heal Thyroid with Swapnil
        </Link>
      </header>
      <main className="legal-doc">
        <article className="legal-doc__article">
          {archivedNote ? <p className="legal-doc__archived">{archivedNote}</p> : null}
          <p className="legal-doc__see-also">
            See also: <a href={seeAlso.href}>{seeAlso.label}</a>
          </p>
          {[otherVersion ?? []].flat().map((v) => (
            <p key={v.href} className="legal-doc__see-also">
              {v.lead} <a href={v.href}>{v.label}</a>
            </p>
          ))}
          <div className="legal-doc__body" dangerouslySetInnerHTML={{ __html: html }} />
        </article>
      </main>
    </>
  );
}

/**
 * Puts each table in its own horizontally scrolling box, so a wide table
 * scrolls on a phone instead of pushing the whole page sideways. The box is
 * focusable so it can be scrolled from the keyboard too.
 */
function wrapTables(html: string): string {
  return html
    .replace(
      /<table(\s[^>]*)?>/g,
      (open) => `<div class="legal-doc__table" role="region" aria-label="Table" tabindex="0">${open}`,
    )
    .replace(/<\/table>/g, "</table></div>");
}

/**
 * Metadata shared by a policy's main page and its per-version copies. While a
 * version is current, its copy (/v1-2 today) is the same text as the main
 * page, so its canonical is the main URL and search lists the main page only.
 * A copy of an earlier version (/v1-0, /v1-1) is a different text: its
 * canonical is its own path.
 */
export function legalMetadata({
  title,
  description,
  canonicalPath,
}: {
  /** The whole <title>, e.g. "Terms of Service | Heal Thyroid with Swapnil". */
  title: string;
  description: string;
  /** The canonical URL path: "/terms-of-service", or an earlier version's own "/terms-of-service/v1-0". */
  canonicalPath: string;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    robots: { index: true, follow: true },
    // Set here because the root layout's openGraph and twitter carry the
    // homepage's title and url, which a shared policy link would otherwise
    // show. Next merges metadata shallowly, so these replace those whole.
    openGraph: {
      title,
      description,
      url: canonicalPath,
      siteName: "Heal Thyroid with Swapnil",
      type: "website",
    },
    twitter: {
      card: "summary",
      title,
      description,
    },
  };
}

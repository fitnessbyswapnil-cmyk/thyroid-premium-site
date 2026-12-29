import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { TERMS_V1_0_MD, meta } from "@/lib/legal/terms-v1-0";
import { meta as refundMeta } from "@/lib/legal/refund-v1-0";

// Terms of Service v1.0, archived copy (developer instructions §1.7). Never
// edit or delete: clients who accepted v1.0 are bound by this text. It stayed
// on v1.0 when /terms-of-service moved to version 1.1 (WP-A11), and it is
// filled with v1.0's own Effective Date.
//
// Since a newer version is current, this page is a different text from the main
// URL, so its canonical is its own path, and its "See also" goes to the
// No-Refund Policy of the same version.

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.0 of the Terms of Service of Heal Thyroid with Swapnil, kept as an archived copy.",
  canonicalPath: `${meta.path}/v1-0`,
});

export default function TermsOfServiceV1_0Page() {
  return (
    <LegalDocument
      md={TERMS_V1_0_MD}
      version={meta.version}
      seeAlso={{ href: `${refundMeta.path}/v1-0`, label: `${refundMeta.title} (Version 1.0)` }}
      archivedNote="Version 1.0 (archived copy)"
      otherVersion={{ lead: "Current version:", href: meta.path, label: meta.title }}
    />
  );
}

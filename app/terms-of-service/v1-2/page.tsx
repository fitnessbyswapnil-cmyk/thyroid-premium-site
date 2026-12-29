import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { TERMS_V1_2_MD, meta } from "@/lib/legal/terms-v1-2";
import { meta as refundMeta } from "@/lib/legal/refund-v1-2";

// Terms of Service v1.2, its own permanent copy (developer instructions
// §1.7, the same way v1-0 was made on the day v1.0 was published). Never edit
// or delete once v1.2 is live: clients who accept v1.2 are bound by this
// text, and this address keeps showing it after /terms-of-service moves on.
//
// Canonical is the main URL while v1.2 is the current version, since both
// pages then carry the same text. Once a newer version is current, change
// canonicalPath here to this page's own path, "/terms-of-service/v1-2", and
// add the "Current version:" line the v1-0 page has.

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.2 of the Terms of Service of Heal Thyroid with Swapnil, kept as a permanent copy.",
  canonicalPath: meta.path,
});

export default function TermsOfServiceV1_2Page() {
  return (
    <LegalDocument
      md={TERMS_V1_2_MD}
      version={meta.version}
      seeAlso={{ href: `${refundMeta.path}/v1-2`, label: `${refundMeta.title} (Version 1.2)` }}
      archivedNote="Version 1.2 (archived copy)"
    />
  );
}

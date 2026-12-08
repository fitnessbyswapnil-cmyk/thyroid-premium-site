import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_1_MD, meta } from "@/lib/legal/refund-v1-1";
import { meta as termsMeta } from "@/lib/legal/terms-v1-1";

// No-Refund Policy v1.1, its own permanent copy (developer instructions
// §1.7, the same way v1-0 was made on the day v1.0 was published). Never edit
// or delete once v1.1 is live: clients who accept v1.1 are bound by this
// text, and this address keeps showing it after /refund-policy moves on.
//
// Canonical is the main URL while v1.1 is the current version, since both
// pages then carry the same text. Once a newer version is current, change
// canonicalPath here to this page's own path, "/refund-policy/v1-1", and add
// the "Current version:" line the v1-0 page has.

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.1 of the No-Refund, Cancellation & Program Deferment Policy of Heal Thyroid with Swapnil, kept as a permanent copy.",
  canonicalPath: meta.path,
});

export default function RefundPolicyV1_1Page() {
  return (
    <LegalDocument
      md={REFUND_V1_1_MD}
      version={meta.version}
      seeAlso={{ href: `${termsMeta.path}/v1-1`, label: `${termsMeta.title} (Version 1.1)` }}
      archivedNote="Version 1.1 (archived copy)"
    />
  );
}

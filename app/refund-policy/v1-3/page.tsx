import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_3_MD, meta } from "@/lib/legal/refund-v1-3";
import { meta as termsMeta } from "@/lib/legal/terms-v1-3";

// No-Refund Policy v1.3, its own permanent copy (developer instructions
// §1.7, the same way v1-0 was made on the day v1.0 was published). Never edit
// or delete: clients who accepted v1.3 are bound by this text, and this
// address keeps showing it after /refund-policy moved on.
//
// Since a newer version is current, this page is a different text from the main
// URL, so its canonical is its own path, and its "See also" goes to the
// Terms of Service of the same version.

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.3 of the No-Refund, Cancellation & Program Deferment Policy of Heal Thyroid with Swapnil, kept as a permanent copy.",
  canonicalPath: `${meta.path}/v1-3`,
});

export default function RefundPolicyV1_3Page() {
  return (
    <LegalDocument
      md={REFUND_V1_3_MD}
      version={meta.version}
      seeAlso={{ href: `${termsMeta.path}/v1-3`, label: `${termsMeta.title} (Version 1.3)` }}
      archivedNote="Version 1.3 (archived copy)"
      otherVersion={{ lead: "Current version:", href: meta.path, label: meta.title }}
    />
  );
}

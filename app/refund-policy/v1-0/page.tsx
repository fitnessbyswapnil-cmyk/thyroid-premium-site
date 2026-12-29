import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_0_MD, meta } from "@/lib/legal/refund-v1-0";
import { meta as termsMeta } from "@/lib/legal/terms-v1-0";

// No-Refund Policy v1.0, archived copy (developer instructions §1.7). Never
// edit or delete: clients who accepted v1.0 are bound by this text. It stayed
// on v1.0 when /refund-policy moved to version 1.1 (WP-A11), and it is filled
// with v1.0's own Effective Date.
//
// Since a newer version is current, this page is a different text from the main
// URL, so its canonical is its own path, and its "See also" goes to the
// Terms of Service of the same version.

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.0 of the No-Refund, Cancellation & Program Deferment Policy of Heal Thyroid with Swapnil, kept as an archived copy.",
  canonicalPath: `${meta.path}/v1-0`,
});

export default function RefundPolicyV1_0Page() {
  return (
    <LegalDocument
      md={REFUND_V1_0_MD}
      version={meta.version}
      seeAlso={{ href: `${termsMeta.path}/v1-0`, label: `${termsMeta.title} (Version 1.0)` }}
      archivedNote="Version 1.0 (archived copy)"
      otherVersion={{ lead: "Current version:", href: meta.path, label: meta.title }}
    />
  );
}

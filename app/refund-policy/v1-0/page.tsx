import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_0_MD, meta } from "@/lib/legal/refund-v1-0";
import { meta as termsMeta } from "@/lib/legal/terms-v1-0";

// No-Refund Policy v1.0, archived copy (developer instructions §1.7). Never
// edit or delete: clients who accepted v1.0 are bound by this text. It stays
// on v1.0 when /refund-policy moves to a newer version.
//
// Canonical is the main URL while v1.0 is the current version, since both
// pages then carry the same text. Once a newer version is current, change
// canonicalPath here to this page's own path, "/refund-policy/v1-0".

export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "Version 1.0 of the No-Refund, Cancellation & Program Deferment Policy of Heal Thyroid with Swapnil, kept as an archived copy.",
  canonicalPath: meta.path,
});

export default function RefundPolicyV1_0Page() {
  return (
    <LegalDocument
      md={REFUND_V1_0_MD}
      version={meta.version}
      seeAlso={{ href: termsMeta.path, label: termsMeta.title }}
      archivedNote="Version 1.0 (archived copy)"
    />
  );
}

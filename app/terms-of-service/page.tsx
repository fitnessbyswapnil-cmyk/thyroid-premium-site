import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { TERMS_V1_1_MD, meta } from "@/lib/legal/terms-v1-1";
import { meta as refundMeta } from "@/lib/legal/refund-v1-1";

// The CURRENT Terms of Service (developer instructions §1): version 1.1 since
// WP-A11. When a new version is published, point this page at the new file,
// add a per-version copy for it (v1-2/page.tsx) and leave the earlier copies
// alone: clients are bound by the version they accepted. Version 1.0 stays at
// v1-0/page.tsx and is linked from here, so a client who accepted it can
// still find it.

// Prerendered once at build: the text never changes per request, and the
// Workers free plan has no ISR, so no `revalidate` here.
export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "The Terms of Service of Heal Thyroid with Swapnil: the agreement that covers the website, consultations and the lifestyle coaching program.",
  canonicalPath: meta.path,
});

export default function TermsOfServicePage() {
  return (
    <LegalDocument
      md={TERMS_V1_1_MD}
      version={meta.version}
      seeAlso={{ href: refundMeta.path, label: refundMeta.title }}
      otherVersion={{ lead: "Earlier version:", href: `${meta.path}/v1-0`, label: "Version 1.0 (archived copy)" }}
    />
  );
}

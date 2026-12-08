import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { TERMS_V1_0_MD, meta } from "@/lib/legal/terms-v1-0";
import { meta as refundMeta } from "@/lib/legal/refund-v1-0";

// The CURRENT Terms of Service (developer instructions §1). When a new version
// is published, point this page at the new file and keep v1-0/page.tsx on
// v1.0: clients are bound by the version they accepted.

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
      md={TERMS_V1_0_MD}
      version={meta.version}
      seeAlso={{ href: refundMeta.path, label: refundMeta.title }}
    />
  );
}

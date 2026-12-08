import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_0_MD, meta } from "@/lib/legal/refund-v1-0";
import { meta as termsMeta } from "@/lib/legal/terms-v1-0";

// The CURRENT No-Refund Policy (developer instructions §1). When a new version
// is published, point this page at the new file and keep v1-0/page.tsx on
// v1.0: clients are bound by the version they accepted.

// Prerendered once at build: the text never changes per request, and the
// Workers free plan has no ISR, so no `revalidate` here.
export const dynamic = "force-static";

export const metadata = legalMetadata({
  title: meta.pageTitle,
  description:
    "The No-Refund, Cancellation & Program Deferment Policy of Heal Thyroid with Swapnil's lifestyle coaching program.",
  canonicalPath: meta.path,
});

export default function RefundPolicyPage() {
  return (
    <LegalDocument
      md={REFUND_V1_0_MD}
      version={meta.version}
      seeAlso={{ href: termsMeta.path, label: termsMeta.title }}
    />
  );
}

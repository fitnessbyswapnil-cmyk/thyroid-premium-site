import LegalDocument, { legalMetadata } from "@/app/components/legal/LegalDocument";
import { REFUND_V1_4_MD, meta } from "@/lib/legal/refund-v1-4";
import { meta as termsMeta } from "@/lib/legal/terms-v1-4";

// The CURRENT No-Refund Policy (developer instructions §1): version 1.4, when
// each PDF book opens. When a new version is published, point this page at the
// new file, add a per-version copy for it (v1-5/page.tsx) and leave the earlier
// copies alone: clients are bound by the version they accepted. The earlier versions
// stay at v1-0 to v1-3 (page.tsx in each) and are linked from here, so a client
// who accepted one can still find it.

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
      md={REFUND_V1_4_MD}
      version={meta.version}
      seeAlso={{ href: termsMeta.path, label: termsMeta.title }}
      otherVersion={[
        { lead: "Earlier version:", href: `${meta.path}/v1-3`, label: "Version 1.3 (archived copy)" },
        { lead: "Earlier version:", href: `${meta.path}/v1-2`, label: "Version 1.2 (archived copy)" },
        { lead: "Earlier version:", href: `${meta.path}/v1-1`, label: "Version 1.1 (archived copy)" },
        { lead: "Earlier version:", href: `${meta.path}/v1-0`, label: "Version 1.0 (archived copy)" },
      ]}
    />
  );
}

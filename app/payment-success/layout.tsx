import type { Metadata } from "next";

// /payment-success must never reach a search index. It was the return page of
// the Rs 299 checkout, and that checkout is retired (30-Nov-2026). Whether the
// two kept Cashfree programme forms or any payment link return here has NOT
// been checked: that is an owner check (audit INVENTORY #810). The page must
// not be retired until it is done. page.tsx is "use client" and cannot export
// metadata, so this pass-through layout carries the noindex. It renders
// nothing of its own: the page itself is unchanged.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function PaymentSuccessLayout({ children }: { children: React.ReactNode }) {
  return children;
}

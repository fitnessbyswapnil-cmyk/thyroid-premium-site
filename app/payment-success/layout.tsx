import type { Metadata } from "next";

// /payment-success must never reach a search index. It is a leftover: the
// return page of the Rs 299 checkout, retired 30-Nov-2026, and no live
// checkout returns here. page.tsx is "use client" and cannot export metadata,
// so this pass-through layout carries the noindex. It renders nothing of its
// own: the page itself is unchanged.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function PaymentSuccessLayout({ children }: { children: React.ReactNode }) {
  return children;
}

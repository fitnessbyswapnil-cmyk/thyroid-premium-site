import type { Metadata } from "next";

// /booking-confirmed must never reach a search index: she lands here after
// booking, with her name and call time in the URL. page.tsx is "use client"
// and cannot export metadata, so this pass-through layout carries the noindex.
// It renders nothing of its own: the page, and the Schedule event that fires
// on it, are unchanged.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function BookingConfirmedLayout({ children }: { children: React.ReactNode }) {
  return children;
}

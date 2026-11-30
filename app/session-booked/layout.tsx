import type { Metadata } from "next";

// /session-booked must never reach a search index: she lands here with her
// lead id in the URL to pick her call time. page.tsx is "use client" and
// cannot export metadata, so this pass-through layout carries the noindex.
// It renders nothing of its own: the page, and the tracking that fires on it,
// are unchanged.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function SessionBookedLayout({ children }: { children: React.ReactNode }) {
  return children;
}

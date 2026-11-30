import type { Metadata } from "next";

// A per-booking thank-you page: it only makes sense to the woman who just
// booked, so it stays out of search results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function BookingConfirmedLayout({ children }: { children: React.ReactNode }) {
  return children;
}

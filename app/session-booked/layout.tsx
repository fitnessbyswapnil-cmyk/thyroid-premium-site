import type { Metadata } from "next";

// The calendar step of the free booking. It is reached from the /decode quiz
// with her leadId; on its own it is a dead end, so it stays out of search
// results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function SessionBookedLayout({ children }: { children: React.ReactNode }) {
  return children;
}

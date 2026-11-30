import type { Metadata } from "next";
import Link from "next/link";

// Any mistyped or dead URL lands here instead of Next's bare
// "404: This page could not be found." with no way back. The way forward is
// the free assessment, the site's primary entry, and the homepage after it.
//
// Link colours are inline on purpose: globals.css has an unlayered
// `a { color: inherit }` that beats Tailwind colour and underline utilities.

export const metadata: Metadata = {
  title: "Page not found · Swapnil Umbarkar",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center bg-[#ffffff] px-6 py-16 text-[#423b33]">
      <div className="mx-auto max-w-md text-center">
        <p className="mb-3 text-sm font-medium uppercase tracking-[0.08em] text-[#857c6d]">Page not found</p>
        <h1 className="mb-4 text-2xl font-bold leading-snug text-[#241f1a]">
          This page has moved, or the link was mistyped.
        </h1>
        <p className="mb-8 leading-relaxed">
          If you came for the thyroid assessment, it is one tap away.
        </p>
        <Link
          href="/decode"
          className="inline-block rounded-lg px-6 py-3 font-semibold"
          style={{ background: "#241f1a", color: "#ffffff", textDecoration: "none" }}
        >
          Take the free thyroid assessment
        </Link>
        <p className="mt-6 text-sm">
          <Link href="/" style={{ color: "#423b33", textDecoration: "underline" }}>
            Or go to the homepage
          </Link>
        </p>
      </div>
    </main>
  );
}

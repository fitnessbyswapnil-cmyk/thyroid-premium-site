import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [
      // The page where he lets Claude in: no other site may show it in a frame,
      // and its address goes to nobody.
      {
        source: "/admin/connect",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      // /book-session was the old Cal.com booking page. The consultation is
      // FREE and its only entry is now /decode → /decode/quiz, so an old link
      // (WhatsApp, email, a bookmark) lands there.
      { source: "/book-session", destination: "/decode", permanent: false },
      // Rs 299 pages retired 30-Nov-2026 (code kept in retired/2026-11/). An
      // old link lands on the free funnel instead of a 404.
      { source: "/confirm-session", destination: "/decode", permanent: false },
      { source: "/book-confirmed", destination: "/decode", permanent: false },
      { source: "/decode-long", destination: "/decode", permanent: false },
      { source: "/schedule", destination: "/decode", permanent: false },
      { source: "/assessment", destination: "/decode/quiz", permanent: false },
      // The approved welcome template's button deep-links here with ?leadId=.
      // It resumes her at the free quiz (Next keeps the query string). There is
      // no checkout behind it any more: the consultation is free.
      { source: "/complete-payment", destination: "/decode/quiz", permanent: false },
      // Straight to /decode: one hop. It used to go via /book-session, which
      // redirects again, so every visitor took two.
      { source: "/payment", destination: "/decode", permanent: false },
      { source: "/how-it-works", destination: "/decode", permanent: false },
      { source: "/book", destination: "/decode", permanent: false },
      // The masterclass is retired (24-Sep class). Old WhatsApp reminders and
      // the seat-saved page linked /webinar, /webinar/join, /webinar/group and
      // friends; every one of them now lands on the free decode instead.
      { source: "/webinar", destination: "/decode", permanent: false },
      { source: "/webinar/:path*", destination: "/decode", permanent: false },
      // Legal pages (6-Dec-2026): the common guesses land on the one main URL.
      // The spec asks for 301, so statusCode is set; `permanent: true` would
      // send 308. Next and OpenNext both pass statusCode through as written.
      { source: "/terms", destination: "/terms-of-service", statusCode: 301 },
      { source: "/terms-and-conditions", destination: "/terms-of-service", statusCode: 301 },
      { source: "/policy", destination: "/terms-of-service", statusCode: 301 },
      { source: "/refunds", destination: "/refund-policy", statusCode: 301 },
      { source: "/refund", destination: "/refund-policy", statusCode: 301 },
      { source: "/cancellation-policy", destination: "/refund-policy", statusCode: 301 },
      // /crm was a second screen for the Pipeline tab of /admin (OPS-03). It
      // has no page of its own now: an old bookmark or home-screen icon lands
      // on that tab. Temporary (307), so a browser never remembers it. /crm
      // stays in lib/tracking-host INTERNAL_PATHS and in the desk sign-in
      // paths (lib/desk-session), so it is still never tracked.
      { source: "/crm", destination: "/admin#pipeline", permanent: false },
      // /payment-success is NOT redirected, on purpose. It was the return page
      // of the Rs 299 Cashfree checkout, and that checkout is retired
      // (30-Nov-2026). Whether the two kept Cashfree programme forms (Rs 5,000
      // and Rs 15,000) or any payment link return here has NOT been checked:
      // that is an owner check (audit INVENTORY #810). Until it is done, do not
      // redirect or retire this page, because a programme payer may land on
      // it. It is noindex (its layout.tsx).
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // The free consultation is retired. /book-session was its Cal.com page;
      // anyone arriving on an old link (WhatsApp, email, a bookmark) lands on
      // the paid funnel instead of booking a call that no longer exists.
      { source: "/book-session", destination: "/decode", permanent: false },
      // Rs 299 pages retired 30-Nov-2026 (code kept in retired/2026-11/). An
      // old link lands on the free funnel instead of a 404.
      { source: "/confirm-session", destination: "/decode", permanent: false },
      { source: "/book-confirmed", destination: "/decode", permanent: false },
      { source: "/decode-long", destination: "/decode", permanent: false },
      { source: "/schedule", destination: "/decode", permanent: false },
      { source: "/assessment", destination: "/decode/quiz", permanent: false },
      // The approved WhatsApp templates deep-link here with ?leadId=. Only paid-
      // funnel leads receive those messages, so this resumes the Rs 299 checkout
      // (query string is preserved by Next redirects).
      { source: "/complete-payment", destination: "/decode/quiz", permanent: false },
      { source: "/payment", destination: "/book-session", permanent: false },
      { source: "/how-it-works", destination: "/decode", permanent: false },
      { source: "/book", destination: "/decode", permanent: false },
      // The masterclass is retired (24-Sep class). Old WhatsApp reminders and
      // the seat-saved page linked /webinar, /webinar/join, /webinar/group and
      // friends; every one of them now lands on the free decode instead.
      { source: "/webinar", destination: "/decode", permanent: false },
      { source: "/webinar/:path*", destination: "/decode", permanent: false },
      // /payment-success is NOT redirected. On phones the Cashfree checkout runs
      // full-page ("_self") and returns here, and this page is what carries her
      // leadId + order_id on to /session-booked to pick a slot and fire Purchase.
      // Redirecting it sent every mobile payer back to the landing page.
    ];
  },
};

export default nextConfig;

import type { MetadataRoute } from "next";

/**
 * /robots.txt. Cloudflare prepends its own managed block (content signals) to
 * whatever the site serves here; these rules sit under it.
 *
 * Disallowed: the operator tools and the API. They are noindex as well, which
 * stays the real control — robots.txt only asks crawlers not to fetch.
 *
 * NOT disallowed, deliberately: the thank-you pages (/session-booked,
 * /booking-confirmed, /payment-success). A crawler that is told not to fetch a
 * page never reads its noindex tag, and can still list the bare URL if it
 * finds a link to it. Left crawlable, they are seen and dropped by their own
 * noindex layouts.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/crm", "/inbox", "/api/"],
    },
    sitemap: "https://www.swapnilumbarkarfitness.in/sitemap.xml",
  };
}

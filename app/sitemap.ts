import type { MetadataRoute } from "next";

/**
 * /sitemap.xml: the public pages that are meant to be found by search.
 *
 * The home page and the three legal pages. /decode and /decode/quiz are
 * noindex by design (ad landing pages), the thank-you pages are noindex, and
 * the operator tools are private. Archived policy versions (/terms-of-service/
 * v1-0 and the like) stay out: only the current version is listed.
 */
const BASE = "https://www.swapnilumbarkarfitness.in";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${BASE}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${BASE}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE}/terms-of-service`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE}/refund-policy`, changeFrequency: "yearly", priority: 0.3 },
  ];
}

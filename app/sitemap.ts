import type { MetadataRoute } from "next";

/**
 * /sitemap.xml: the public pages that are meant to be found by search.
 *
 * Only two. /decode and /decode/quiz are noindex by design (ad landing pages),
 * the thank-you pages are noindex, and the operator tools are private.
 */
const BASE = "https://www.swapnilumbarkarfitness.in";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${BASE}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${BASE}/privacy`, changeFrequency: "yearly", priority: 0.3 },
  ];
}

import { isFlagOn } from "./pixel-core";
import { pageViewServerLegSnippet } from "@/lib/pageview-beacon";

// Build-time, like MetaPixel.tsx: NEXT_PUBLIC_ values are inlined at build.
const DIRECT_PIXEL = isFlagOn(process.env.NEXT_PUBLIC_DIRECT_PIXEL);

/**
 * The server leg of the landing PageView (lib/pageview-beacon.ts has the why).
 *
 * A plain inline <script>, deliberately NOT next/script: it must set
 * window._pageViewId before GTM (next/script afterInteractive) evaluates the
 * variable tag 75 reads, and a plain <script> in <head> runs while the HTML is
 * still being parsed. It renders on the server only and does not re-run on
 * client-side navigation; RouteTracker sends those.
 *
 * Renders nothing while NEXT_PUBLIC_DIRECT_PIXEL is on: that pixel's PageView
 * carries a page_view_ id and GTM tag 75 is paused with it
 * (docs/tracking-cutover-plan.md §4-B), so a pv_ server leg would pair with
 * nothing and every page would count twice.
 */
export function PageViewServerLeg() {
  if (DIRECT_PIXEL) return null;
  return <script id="meta-pageview-server-leg" dangerouslySetInnerHTML={{ __html: pageViewServerLegSnippet() }} />;
}

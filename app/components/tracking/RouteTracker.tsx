"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { trackPageView } from "../../lib/analytics";
import { isFlagOn } from "./pixel-core";
import { isInternalPath, isTrackingHost } from "@/lib/tracking-host";
import { sendRouteChangePageView, serverLegForRoute } from "@/lib/pageview-beacon";

// Build-time. While the direct pixel is on, its route-change PageViews are
// browser events with page_view_ ids (trackPageView), so a pv_ server leg here
// would count each route change twice. See PageViewServerLeg.tsx.
const SERVER_LEG = !isFlagOn(process.env.NEXT_PUBLIC_DIRECT_PIXEL);

// One per document: RouteTracker lives in the root layout, which a client-side
// navigation never remounts.
const routeLeg: { landingSeen?: boolean } = {};

export function RouteTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined") return;
    // Counted before the checks below, so the document's first run is always
    // the landing (whose server leg the <head> snippet sent, with the pixel's
    // id), even when it lands on a page that is not tracked.
    const leg = serverLegForRoute(routeLeg);
    // Every deployment of this repo used to push page_view on every route
    // change, whatever hostname it was serving — which is how Vercel preview
    // URLs ended up feeding the live dataset. Checked here rather than at
    // render time so static generation is untouched.
    if (!isTrackingHost(window.location.hostname)) return;
    // Operator pages (/admin, /crm, /inbox) are never tracked. A hard load of
    // one already loads no GTM (inlineHostGuard in GTM.tsx), but a client-side
    // navigation INTO one from a public page keeps the GTM that page loaded,
    // so this page_view would still reach the Meta pixel and GA4 as the
    // owner's own visit. Same list as the inline guard (lib/tracking-host).
    if (isInternalPath(pathname)) return;
    // Anonymous: external_id, fbc and fbp only. Her email and phone ride on
    // the conversion pushes, never on page_view (see app/lib/analytics.ts).
    trackPageView(pathname);
    // A client-side route change has no browser PageView (tag 75 fires once
    // per document; the pixel has disablePushState on), so its only Meta
    // PageView is this server one, with a fresh pv_ id (lib/pageview-beacon).
    if (SERVER_LEG && leg === "route_change") {
      sendRouteChangePageView(window);
    }
    // ViewContent fires once, on /book (the offer + checkout page) via
    // BookPageClient — not on the homepage. Keeps the funnel's ViewContent
    // count honest and the ViewContent audience qualified.
  }, [pathname]);

  return null;
}

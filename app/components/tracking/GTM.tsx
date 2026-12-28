import Script from "next/script";
import { inlineHostGuard, inlineNoMetaTest } from "@/lib/tracking-host";

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID || "GTM-P3S5BXQB";

/**
 * The container's Meta pixel template: every Meta tag built on it (PageView 75,
 * Schedule 77, Lead 96, VSLWatch 201 and 202) and nothing else. Naming it in
 * gtm.blocklist, in the dataLayer before GTM starts, keeps those tags from
 * running and fbevents.js from loading on that page. A new Meta template in the
 * container has another id: add it here.
 */
const META_TAG_TEMPLATE = "cvt_5RM3Q";

/**
 * GTM, gated to the production host.
 *
 * The container loads from Google's own host, www.googletagmanager.com, written
 * as a literal in both snippets below. It used to load only from the Stape host
 * lime.swapnilumbarkarfitness.in; the owner cancelled Stape (Nov-2026), that
 * host began answering 404 behind a self-signed certificate, and from about
 * 16-Nov no browser pixel, GA4 or Clarity tag ran at all. There is deliberately
 * no environment override for the host: NEXT_PUBLIC_SGTM_URL may still hold the
 * dead address in the build settings, and a build-time override would bring it
 * back without a single line of code changing.
 *
 * GTM_ID falls back to the production LITERAL, so a deployment with no env vars
 * set — every Vercel preview — would still load the live container and fire the
 * live Meta pixel. That is how three *.vercel.app domains ended up in Meta's
 * Events Manager on 19-Sep-2026, and why the snippet runs inlineHostGuard()
 * first: it loads nothing off the production host or on an operator page.
 *
 * The guard is inside the injected script rather than around the component on
 * purpose. Deciding at render time would mean reading headers(), which in
 * Next 16 is async AND opts the route into dynamic rendering — every static
 * page in the app would lose its static generation to fix a tracking bug.
 * Reading location.hostname at run time costs nothing and is exact.
 *
 * On a page that sends nothing to Meta (NO_META_PATHS) the container still
 * loads, with its Meta template blocked.
 *
 * lib/operator-pages-untracked.test.ts runs this snippet as written.
 */
export function GTMScript() {
  return (
    <Script
      id="gtm-script"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `(function(){${inlineHostGuard()}(function(w,d,s,l,i){w[l]=w[l]||[];if(${inlineNoMetaTest()})w[l].push({'gtm.blocklist':['${META_TAG_TEMPLATE}']});w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_ID}');})();`,
      }}
    />
  );
}

/**
 * The no-JS fallback iframe.
 *
 * KNOWN RESIDUAL: this cannot carry the host guard. A <noscript> body only
 * renders when JavaScript is off, which is precisely when an inline guard
 * cannot run, and gating it at render time needs headers() — see GTMScript for
 * why that is not worth the cost. So on a non-production host, a visitor with
 * JavaScript disabled still loads this iframe.
 *
 * Left as-is deliberately. It requires a JS-disabled client to land on a
 * preview URL, and the fix for that is upstream: disconnecting the Vercel Git
 * integration removes the preview hosts entirely. Making this a client
 * component would render nothing on the production host either, trading a real
 * regression for a hypothetical one.
 */
export function GTMNoScript() {
  return (
    <noscript
      dangerouslySetInnerHTML={{
        __html: `<iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}" height="0" width="0" style="display:none;visibility:hidden"></iframe>`,
      }}
    />
  );
}

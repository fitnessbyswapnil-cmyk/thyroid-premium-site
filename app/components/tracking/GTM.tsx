import Script from "next/script";
import { inlineHostGuard } from "@/lib/tracking-host";

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID || "GTM-P3S5BXQB";

/**
 * GTM, gated to the production host.
 *
 * The container loads from Google's own host, www.googletagmanager.com, written
 * as a literal here and in GTMNoScript.tsx. It used to load only from the Stape host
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
 * first: it loads nothing off the production host, on an operator page or on
 * the plans page (lib/tracking-host UNTRACKED_PATHS).
 *
 * The guard is inside the injected script rather than around the component on
 * purpose. Deciding at render time would mean reading headers(), which in
 * Next 16 is async AND opts the route into dynamic rendering — every static
 * page in the app would lose its static generation to fix a tracking bug.
 * Reading location.hostname at run time costs nothing and is exact.
 *
 * lib/operator-pages-untracked.test.ts runs this snippet as written.
 */
export function GTMScript() {
  return (
    <Script
      id="gtm-script"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `(function(){${inlineHostGuard()}(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_ID}');})();`,
      }}
    />
  );
}

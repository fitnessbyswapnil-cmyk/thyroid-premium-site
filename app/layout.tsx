import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
// The legal footer and consent lines. Unlayered, like globals.css's link reset,
// so their link colour and underline actually apply (see the file's header).
import "./legal.css";
import { ScarcityProvider } from "./context/ScarcityProvider";
import { GTMScript } from "./components/tracking/GTM";
import { GTMNoScript } from "./components/tracking/GTMNoScript";
import { MetaPixelHead } from "./components/tracking/MetaPixel";
import { PageViewServerLeg } from "./components/tracking/PageViewServerLeg";
import { RouteTracker } from "./components/tracking/RouteTracker";
import LegalFooter from "./components/legal/LegalFooter";

// SELF-HOSTED since 30-Nov-2026. The files live in app/fonts/ (made by
// scripts/build-fonts.py from the OFL sources, cut exactly as Google served
// them). next/font/google fetched them from Google at BUILD time, and when that
// fetch flaked the Cloudflare build failed and a merge silently did not deploy.
// Do not switch back to next/font/google.
//
// A variable file is declared once per weight, the way Google's CSS declared
// it, so a weight that is not listed (600 on Inter) resolves to the nearest
// listed face exactly as before, rather than to a new in-between rendering.
//
// Inter + Newsreader. Inter carries all body copy, every label, and every
// headline outside /decode; Newsreader carries /decode's headlines only. It
// replaced Outfit on 08-Nov-2026 — see the note on that font below.
//
// The variable NAMES are kept (--font-display / --font-body) so nothing
// downstream has to change: every component reads the variable, not the family.
//
// THREE WEIGHTS, and only three. 400 for body, 500 for emphasis and UI labels,
// 700 for headings, CTAs and numbers being emphasised — plus 600, used in
// exactly one place, on uppercase eyebrows, where small caps need the extra
// weight to hold. Seven were in play before, including the `bold` keyword
// mixed in with numeric values, and 800 against 900 is not a distinction
// anybody can see at display sizes. Each unused weight was a font file
// downloaded for nothing: dropping 800 and 900 removes two Inter files.
//
// `latin` does NOT cover U+20B9. The rupee sign is set on this site, and
// without latin-ext it falls out of Inter to a system font — at a different
// weight to the digits beside it, mid-price. inter-var.woff2 is ONE file
// holding latin AND latin-ext (scripts/build-fonts.py refuses to build it
// without U+20B9). Do not cut it back to latin.
const inter = localFont({
    src: [
        { path: "./fonts/inter-var.woff2", weight: "400", style: "normal" },
        { path: "./fonts/inter-var.woff2", weight: "500", style: "normal" },
        { path: "./fonts/inter-var.woff2", weight: "700", style: "normal" },
    ],
    display: "swap",
    variable: "--font-body",
});

// The display face is a SERIF since 08-Nov-2026, and it is the whole of the
// "make it look premium" answer that the button colour was not.
//
// Outfit was here before, and it was a sans next to a sans: Inter set every
// headline and Outfit set only the small tracked eyebrows, so the page had two
// grotesques doing nearly the same job and no voice of its own. A page built
// entirely from one sans reads as a document rather than as something made.
//
// Newsreader carries /decode's headlines only. It is scoped to .theme-decode,
// so `/` is untouched. Eyebrows move to Inter: uppercase and
// letter-spacing already make a label a label, which is the argument this file
// makes about colour and applies equally to family.
//
// ONE WEIGHT. 600 is where this face has authority without the heaviness a
// serif picks up at 700, and loading a single weight keeps a third family from
// costing three files. latin + latin-ext in one file, for the same rupee
// reason as Inter.
const newsreader = localFont({
    src: [{ path: "./fonts/newsreader-600.woff2", weight: "600", style: "normal" }],
    display: "swap",
    variable: "--font-display",
    adjustFontFallback: "Times New Roman",
});

// Handwritten annotation font (hero "Watch 45 Sec Video" note only). Latin only.
const caveat = localFont({
    src: [{ path: "./fonts/caveat-600.woff2", weight: "600", style: "normal" }],
    display: "swap",
    variable: "--font-hand",
});

export const metadata: Metadata = {
    // www is the canonical host: the worker redirects the bare domain to it,
    // so relative metadata URLs (og:url below) resolve here, not to the apex.
    metadataBase: new URL("https://www.swapnilumbarkarfitness.in"),
    // The public site's own manifest. The operator inbox's install manifest
    // is /inbox.webmanifest, linked from app/inbox/page.tsx only — it used to
    // be app/manifest.ts, which Next links on EVERY page, so /decode offered
    // to install "Thyroid Coach Inbox".
    manifest: "/site.webmanifest",
    title: "Private Thyroid Strategy Session · Swapnil Umbarkar",
    description:
          "On thyroid medication but the weight won't move? Your weight isn't stuck. It's blocked. A private 1-on-1 consultation to find your blocker and get your 90-day plan. Real Indian food, no starving. Works alongside your doctor.",
    openGraph: {
          title: "Private Thyroid Strategy Session · Swapnil Umbarkar",
          description:
                  "Finally, a thyroid-specific plan: one private 60-minute consultation call to find your root cause and get your 90-day plan. Limited weekly slots.",
          // Every page inherits this, so every page's og:url is the homepage.
          // Per-page og:url and canonical are still open (audit row #1). A page
          // that sets its own openGraph REPLACES this whole object (Next merges
          // metadata shallowly), so it must repeat the title, image and type.
          url: "/",
          images: [
            {
                      url: "https://swapnilumbarkarfitness.in/og-image.jpg",
                      width: 1200,
                      height: 630,
                      alt: "Private Thyroid Strategy Session · Swapnil Umbarkar",
            },
                ],
          type: "website",
    },
    twitter: {
          card: "summary_large_image",
          title: "Private Thyroid Strategy Session · Swapnil Umbarkar",
          description:
                  "One private 60-minute consultation call: your root cause found, your 90-day plan mapped. Limited weekly slots.",
          images: ["https://swapnilumbarkarfitness.in/og-image.jpg"],
    },
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
          <html
                  lang="en"
                  className={`${newsreader.variable} ${inter.variable} ${caveat.variable} h-full antialiased`}
                >
                <head>
                        {/* Renders nothing unless NEXT_PUBLIC_DIRECT_PIXEL is on — see docs/tracking-cutover-plan.md */}
                        <MetaPixelHead />
                        {/* Sets window._pageViewId before GTM reads it, and sends the landing PageView's server leg with it (lib/pageview-beacon.ts) */}
                        <PageViewServerLeg />
                        <GTMScript />
                </head>
                <body className="min-h-full flex flex-col">
                        <GTMNoScript />
                        <RouteTracker />
                        <ScarcityProvider>{children}</ScarcityProvider>
                        {/* Terms, No-Refund, Privacy and Contact under every public page
                            (developer instructions §2). A direct child of this flex
                            column, so margin-top: auto (app/legal.css) holds it at the
                            bottom of a short page. It renders nothing on the operator
                            tools; see the component. */}
                        <LegalFooter />
                </body>
          </html>
        );
}

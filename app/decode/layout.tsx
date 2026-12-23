import localFont from "next/font/local";
import "./premium/base.css";
import "./premium/page.css";
import "./premium/hero-media.css";
import "./premium/stats.css";
import "./premium/wall.css";
import "./premium/video.css";
import "./premium/proof.css";
import "./premium/coach.css";
import "./premium/whatsapp.css";
import "./premium/case-wall.css";
import "./premium/more-results.css";
import "./premium/client-stories.css";
import "./premium/lean.css";
import "./premium/loop.css";
import "./premium/quiz.css";
import "./premium/score-sticky.css";
import "./premium/motion.css";
import "./premium/night.css";
import "./premium/night-motion.css";
import "./premium/night-desktop.css";
import "./premium/night-quiz.css";

// /decode PREMIUM LOOK (6-Dec-2026, owner: "Yes, build it" on
// docs/decode-premium-plan-2026-12-06.md).
//
// FONTS (7-Dec-2026, owner: "use the same fonts as Aakash Varma's page").
// Measured with getComputedStyle on dfy.independentonlinecoach.com, desktop
// and 390px: his CSS variables name Montserrat and Lato, but what actually
// renders is
//   headlines            Poppins 700, normal tracking
//   body, pill, button   Inter 400 / 700 runs, the button Inter 600
//   video-story names    Montserrat 700
// (Lato sets only his video player's "Enable sound" chip.) So /decode and its
// quiz use the same three, in our own colours. They replace Plus Jakarta Sans
// (6-Dec) HERE ONLY: the root layout's faces and `/` do not change, because
// nothing outside `.theme-clinic.decode-premium` reads these variables.
//
// Self-hosted like every other face (scripts/build-fonts.py's cut, OFL texts
// in app/fonts/). Nothing is requested from fonts.googleapis.com.
//
// --font-dp-head  Poppins 700, latin + latin-ext (the rupee sign), 1 file.
// --font-dp-body  Inter, the SAME inter-var.woff2 the root layout already
//                 preloads on every page, declared with the default options
//                 the root uses so the build emits one file and one URL: no
//                 extra bytes. Declared as one 400-700 range (the root lists
//                 400/500/700 only) so his button weight, 600, is a true 600.
// --font-dp-name  Montserrat 700, latin. Not preloaded: the browser fetches it
//                 only once a rule uses it (the video-story name lines).
//
// premium/base.css maps them: --font-display = Poppins (h1-h4,
// .section-title, the quiz question), --font-body = Inter (everything else).
//
// The CSS files above hold every premium rule, each scoped to
// `.theme-clinic.decode-premium`, so a client-side visit that carries this
// CSS onto another page styles nothing there.
const poppins = localFont({
  src: [{ path: "../fonts/poppins-700.woff2", weight: "700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-head",
  preload: false,
  adjustFontFallback: "Arial",
});

// No preload / adjustFontFallback options on purpose: they must stay the
// defaults app/layout.tsx uses for this file, or the build emits a second copy.
const inter = localFont({
  src: [{ path: "../fonts/inter-var.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-body",
});

const montserrat = localFont({
  src: [{ path: "../fonts/montserrat-700.woff2", weight: "700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-name",
  preload: false,
  adjustFontFallback: "Arial",
});

// NIGHT LOOK: two static cuts of Archivo (OFL, app/fonts/OFL-Archivo.txt),
// Latin letters, digits and punctuation, about 7 KB each; the rupee sign is not
// in them. --font-dp-title sets section titles; --font-dp-wide sets the hero's
// first line, client results and big numbers. night.css carries the sized
// stand-in faces, so Next's own Arial fallback is off here.
const title = localFont({
  src: [{ path: "../fonts/archivo-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-title",
  adjustFontFallback: false,
});
const wide = localFont({
  src: [{ path: "../fonts/archivo-expanded-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-wide",
  adjustFontFallback: false,
});

export default function DecodeLayout({ children }: { children: React.ReactNode }) {
  // display: contents keeps the page's own layout exactly as it was; the
  // wrapper exists only to hand the three font variables down.
  return (
    <div className={`${poppins.variable} ${inter.variable} ${montserrat.variable} ${title.variable} ${wide.variable}`} style={{ display: "contents" }}>
      {children}
    </div>
  );
}

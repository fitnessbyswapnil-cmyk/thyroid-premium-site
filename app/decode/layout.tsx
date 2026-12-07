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
import "./premium/client-stories.css";
import "./premium/client-messages.css";
import "./premium/lean.css";
import "./premium/loop.css";
import "./premium/quiz.css";
import "./premium/score-sticky.css";
import "./premium/motion.css";

// /decode PREMIUM LOOK (6-Dec-2026, owner: "Yes, build it" on
// docs/decode-premium-plan-2026-12-06.md).
//
// One family for the whole of /decode and its quiz: Plus Jakarta Sans, the
// face Miracle Veda's /apply page uses. It replaces Newsreader + Inter HERE
// ONLY. The root layout still loads those for every other page, and nothing
// under `/` reads --font-pjs, so the homepage cannot change.
//
// Self-hosted like every other face (scripts/build-fonts.py, OFL text in
// app/fonts/OFL-PlusJakartaSans.txt). One variable file, weights 400 to 800,
// latin + latin-ext so the rupee sign stays in the face. 37 KB.
//
// The CSS files above hold every premium rule, each scoped to
// `.theme-clinic.decode-premium`, so a client-side visit that carries this
// CSS onto another page styles nothing there.
const pjs = localFont({
  src: [{ path: "../fonts/plus-jakarta-sans-var.woff2", weight: "400 800", style: "normal" }],
  display: "swap",
  variable: "--font-pjs",
  adjustFontFallback: "Arial",
});

export default function DecodeLayout({ children }: { children: React.ReactNode }) {
  // display: contents keeps the page's own layout exactly as it was; the
  // wrapper exists only to hand --font-pjs down.
  return (
    <div className={pjs.variable} style={{ display: "contents" }}>
      {children}
    </div>
  );
}

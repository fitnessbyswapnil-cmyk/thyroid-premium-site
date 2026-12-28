import type { Metadata } from "next";
import localFont from "next/font/local";
// css/look/ holds this page's own copies of the shared look.
import "./css/look/base.css";
import "./css/look/page.css";
import "./css/look/coach.css";
import "./css/look/motion.css";
import "./css/look/night.css";
import "./css/look/night-motion.css";
import "./css/look/night-desktop.css";
import "./premium-plans.css";
import "./css/hero.css";
import "./css/method.css";
import "./css/results.css";
import "./css/work-on.css";
import "./css/why.css";
import "./css/inside.css";
import "./css/app.css";
import "./css/plans.css";
import "./css/start.css";
import "./css/coach.css";
import "./css/who.css";
import "./css/faq.css";
import "./css/last.css";
import "./css/sticky.css";
import "./css/start-quiz.css";

// The same five self-hosted faces and options as the other sales page, so the
// build emits one copy of each file.
const poppins = localFont({
  src: [{ path: "../fonts/poppins-700.woff2", weight: "700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-head",
  preload: false,
  adjustFontFallback: "Arial",
});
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

const TITLE = "3-Month Fat Loss Plans | Swapnil Umbarkar";
const DESCRIPTION =
  "3 diet plans and 3 workout plans for 3 months, made for your body, your food and your work hours. Home food, home or gym, all in one app.";

// openGraph and twitter are written out whole: Next replaces the root layout's
// objects, it does not merge into them.
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/premium-plans",
    images: [{ url: "/premium-plans/share.jpg", width: 1200, height: 630, alt: TITLE }],
    type: "website",
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/premium-plans/share.jpg"] },
};

export default function PremiumPlansLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${poppins.variable} ${inter.variable} ${montserrat.variable} ${title.variable} ${wide.variable}`} style={{ display: "contents" }}>
      {children}
    </div>
  );
}

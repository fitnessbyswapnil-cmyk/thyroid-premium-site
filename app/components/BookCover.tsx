import localFont from "next/font/local";
import type { ReactNode } from "react";
import { bookOf, type BookKey } from "@/lib/books";
import "@/app/decode/premium/call-offer.css";

/**
 * A standing book: the cover drawn as an SVG (300 x 415), with a spine and a
 * shadow. Its width is --w (132px unless a rule sets another). The look is in
 * app/decode/premium/call-offer.css, which this file brings with it.
 *
 * The cover letters are Archivo Expanded, the file and options /decode uses, so
 * a page outside /decode loads the same face.
 */
const wide = localFont({
  src: [{ path: "../fonts/archivo-expanded-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-wide",
  adjustFontFallback: false,
});

/** Put on the parent of any text set in the cover face. */
export const coverFont = wide.variable;

const NIGHT = "#131211";
const PAPER = "#f7f3ea";
const GOLD = "#dfc28a";
const INK = "#0b0b0c";
const RED = "#b01030";
const WINE = "#5a0d20";

/** The colour of the cover and its spine. */
const GROUND: Record<BookKey, string> = { report: PAPER, stuck: NIGHT, kitchen: WINE, diary: GOLD };

const signed = (fill: string) => <text x="26" y="391" className="cvr-s" fontSize="12.5" fill={fill}>Swapnil Umbarkar</text>;

const ART: Record<BookKey, ReactNode> = {
  report: (
    <>
      <g className="cvr-t" fontSize="37" fill={INK}>
        <text x="26" y="62">Read</text>
        <text x="26" y="100">Your</text>
        <text x="26" y="138">Thyroid</text>
        <text x="26" y="176">Report</text>
      </g>
      <g transform="translate(26 206)">
        <rect width="248" height="132" rx="6" fill="#fff" stroke={INK} strokeWidth="1.6" />
        <g className="cvr-s" fontSize="15" fill={INK}>
          <text x="16" y="31">TSH</text>
          <text x="16" y="64">T3</text>
          <text x="16" y="97">T4</text>
        </g>
        <path d="M72 26H224M72 59H224M72 92H224" stroke="#d9d2c2" strokeWidth="9" strokeLinecap="round" />
        <path d="M112 26H168M112 59H168M112 92H168" stroke={GOLD} strokeWidth="9" strokeLinecap="round" />
        <circle cx="196" cy="26" r="8" fill={RED} />
        <circle cx="96" cy="59" r="8" fill={RED} />
        <circle cx="140" cy="92" r="8" fill={INK} />
        <text x="16" y="121" className="cvr-s" fontSize="11" fill="#6b6157">What each line is telling you</text>
      </g>
      {signed("#6b6157")}
    </>
  ),
  stuck: (
    <>
      <g className="cvr-t" fontSize="37" fill={PAPER}>
        <text x="26" y="62">Why Your</text>
        <text x="26" y="100">Weight</text>
        <text x="26" y="138">Is Stuck</text>
      </g>
      <g fill="none" stroke={GOLD} strokeLinecap="round" strokeLinejoin="round">
        <path d="M26 196 C52 200 60 232 82 252 S106 270 124 270 H274" strokeWidth="7" />
        <path d="M150 270 C190 274 214 306 274 332" strokeWidth="3" strokeDasharray="1 11" opacity=".8" />
      </g>
      <g fill={NIGHT} stroke={GOLD} strokeWidth="3">
        {[132, 154, 176, 198, 220, 242, 264].map((x) => <circle key={x} cx={x} cy="270" r="7" />)}
      </g>
      <text x="26" y="358" className="cvr-s" fontSize="14" fill={PAPER}>7 reasons, and how to spot yours</text>
      {signed("#b5aea1")}
    </>
  ),
  kitchen: (
    <>
      <g className="cvr-t" fontSize="33" fill={PAPER}>
        <text x="26" y="60">Roti, Rice</text>
        <text x="26" y="96">and Thyroid</text>
      </g>
      <g transform="translate(150 238)">
        <circle r="104" fill="#e9dcc0" />
        <circle r="94" fill="#f7efdc" />
        <circle cx="-30" cy="26" r="44" fill="#d9a75c" stroke="#b9853c" strokeWidth="2" />
        <g fill="#a86f2c">
          <circle cx="-46" cy="14" r="4" />
          <circle cx="-22" cy="40" r="5" />
          <circle cx="-12" cy="12" r="3.5" />
          <circle cx="-44" cy="42" r="3" />
        </g>
        <g stroke="#c9b893" strokeWidth="3">
          <circle cx="-38" cy="-52" r="24" fill="#e3a21a" />
          <circle cx="18" cy="-60" r="24" fill="#5c7a2e" />
          <circle cx="60" cy="-22" r="24" fill="#fffaf0" />
        </g>
        <path d="M22 62C22 34 44 18 64 24C82 32 80 62 56 72C42 78 24 76 22 62Z" fill="#fff" />
        <g fill="#e6dcc6">
          <circle cx="42" cy="50" r="2" />
          <circle cx="54" cy="42" r="2" />
          <circle cx="60" cy="56" r="2" />
          <circle cx="48" cy="62" r="2" />
        </g>
      </g>
      <text x="26" y="368" className="cvr-s" fontSize="14" fill={PAPER}>What you can stop fearing</text>
      {signed("#e0bfc5")}
    </>
  ),
  diary: (
    <>
      <g className="cvr-t" fill={INK}>
        <text x="20" y="150" fontSize="150">7</text>
        <text x="134" y="80" fontSize="31">Day</text>
        <text x="134" y="114" fontSize="31">Energy</text>
        <text x="134" y="148" fontSize="31">Diary</text>
      </g>
      <g transform="translate(26 200)" fill={INK}>
        <rect y="98" width="26" height="34" rx="4" />
        <rect x="37" y="86" width="26" height="46" rx="4" />
        <rect x="74" y="92" width="26" height="40" rx="4" />
        <rect x="111" y="66" width="26" height="66" rx="4" />
        <rect x="148" y="50" width="26" height="82" rx="4" />
        <rect x="185" y="30" width="26" height="102" rx="4" />
        <rect x="222" y="6" width="26" height="126" rx="4" fill={RED} />
      </g>
      <text x="26" y="360" className="cvr-s" fontSize="14" fill={INK}>One small change a day</text>
      {signed("#5b4a26")}
    </>
  ),
};

/** `decorative` hides the picture from a screen reader, where the same cover is named elsewhere. */
export default function BookCover({ book, decorative = false }: { book: BookKey; decorative?: boolean }) {
  const name = decorative
    ? { "aria-hidden": true as const }
    : { role: "img", "aria-label": `Book cover: ${bookOf(book)?.title}` };
  return (
    <div className={`cvr cvr-${book} ${coverFont}`}>
      <div className="cvr-in">
        <div className="cvr-spine" style={{ background: GROUND[book] }} />
        <div className="cvr-face">
          <svg viewBox="0 0 300 415" width="300" height="415" focusable="false" {...name}>
            <rect width="300" height="415" fill={GROUND[book]} />
            {ART[book]}
          </svg>
        </div>
      </div>
    </div>
  );
}

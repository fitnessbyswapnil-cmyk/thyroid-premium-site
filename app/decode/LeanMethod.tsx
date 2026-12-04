/**
 * THE THYROID L.E.A.N. METHOD on /decode, as a signed monogram (5-Dec-2026).
 *
 * Owner's brief, same day: the first version (Labs first / Eat enough / ...
 * with protein, strength and sleep numbers) gave the programme away, so an
 * educated reader could do it alone. The full form now names the four AREAS
 * the programme works on and says nothing about how: no numbers, no
 * instructions, no claims. The how stays inside the paid programme, and the
 * closing line makes the free call the way to find which letter is hers.
 * Names are the owner's pick (option B): Labs Decoded, Eat for Hormones,
 * Activate Metabolism, Nourish Recovery. Do not add sub-lines or numbers.
 *
 * Chosen from three built concepts (a lab report that decodes itself, a
 * combination-lock board, this monogram) as the most premium: the method is
 * "signed" in ink, like a luxury house's mark.
 *
 * The four letters are the site's own display face (Newsreader 600, OFL,
 * app/fonts/newsreader-600.woff2) turned into outlines, sloped 11 degrees for
 * the italic (only the upright face is loaded) and each centred by its area
 * on one of four equal columns, so the names below sit under their letters
 * (by the bounding box the wide-footed A looks pushed left). Outlines, not SVG
 * <text>, because then every pen stroke can carry pathLength="1" and finishes
 * exactly when its transition does, whatever the glyph, and the drawing never
 * waits on the font file.
 *
 * The face's static file keeps overlapping contours (the E is a stem plus
 * three separate arms), so a plain stroke would draw lines through the inside
 * of the letters. The pen is masked to the OUTSIDE of the glyphs instead: only
 * the outer half of each stroke shows, and every internal edge stays hidden.
 *
 * No client JavaScript. The root carries data-reveal; RevealOnScroll adds
 * .reveal-wait while it is below the fold and lifts it on entry. The finished
 * state is the default style, so without JavaScript, with reduced motion, or
 * when it starts on screen, the finished monogram is simply there.
 *
 * Timeline (seconds after it enters view):
 *   0.00 / 0.35 / 0.70 / 1.05  each letter's outline starts (0.6 s per stroke)
 *   letter + 0.70              its fill comes in (0.5 s)
 *   0.90 to 1.90               the hairline draws out from the centre
 *   letter + 1.00              its name rises (0.6 s); N's ends at 2.65
 *   2.25 to 2.85               the closing line
 */
import s from "./LeanMethod.module.css";

type Letter = {
  letter: string;
  /** The name, split where it breaks onto two lines in the column layout. */
  words: readonly string[];
  /** Pen strokes in writing order; each is one closed glyph contour. */
  strokes: readonly string[];
};

const LEAN: readonly Letter[] = [
  {
    letter: "L",
    words: ["Labs", "Decoded"],
    strokes: [
      "M112.5 21.9L89.5 140L48.8 140L49.8 134.8L65.5 129.6L86.5 21.9L72.8 16.7L73.8 11.6L129.2 11.6L128.2 16.7Z",
      "M149.2 147.1L144.3 147.1L133.9 140L75.7 140L78.2 127.7L143.5 127.7L132.3 132.4L161.1 96.7L167.7 97.6Z",
    ],
  },
  {
    letter: "E",
    words: ["Eat for", "Hormones"],
    strokes: [
      "M236.5 140L237.5 134.8L253.3 129.6L274.2 21.9L260.5 16.7L261.5 11.6L302.3 11.6L277.3 140Z",
      "M364.7 48.5L357.6 49.5L346.1 18.7L352.6 23.6L286 23.6L288.4 11.6L351 11.6L363.2 5.5L367.1 5.5Z",
      "M338.2 47.9L333.4 72.7L328.6 97.4L319.1 97.4L320.8 78.5L275.4 78.5L277.7 66.8L323.1 66.8L328.7 47.9Z",
      "M325.9 132.9L352.2 99.7L358.4 100.7L341.7 146.7L337.3 146.7L327.4 140L263.4 140L265.8 127.9L332.8 127.9Z",
    ],
  },
  {
    letter: "A",
    words: ["Activate", "Metabolism"],
    strokes: [
      "M546.2 129.4L559.7 134.8L558.7 140L500.2 140L501.2 134.8L518.3 129.6L496.4 29.8L501 29.8L442.8 129.6L457 134.8L456 140L412.1 140L413.2 134.8L429 129.6L500.6 10.4L518.7 10.4Z",
      "M456.2 96.5L458.5 84.6L523.4 84.6L521.1 96.5Z",
    ],
  },
  {
    letter: "N",
    words: ["Nourish", "Recovery"],
    strokes: [
      "M636.4 129.6L657 23.4L642.5 16.5L643.5 11.6L687.9 11.6L739 113L731.3 119.5L750.2 21.9L735.2 16.7L736.2 11.6L779.1 11.6L778.1 16.7L762.4 21.9L739.3 140.9L721.6 140.9L664.1 25.1L669.4 22.1L648.5 129.6L663.6 134.8L662.6 140L619.6 140L620.7 134.8Z",
    ],
  },
];

const STEP = 0.35; // between one letter and the next
const PEN_GAP = 0.06; // between the strokes of one letter
const FILL_AT = 0.7; // a letter's fill, after its first stroke starts
const NAME_AT = 1.0; // its name, after its first stroke starts
const RULE_AT = 0.9;
const CLOSE_AT = 2.25;

const MASK_ID = "lean-signature-outside";
const ALL_STROKES = LEAN.flatMap((l) => l.strokes).join("");

const delay = (t: number) => ({ transitionDelay: `${t.toFixed(2)}s` });

export default function LeanMethod() {
  return (
    <div className={s.root} data-reveal>
      <div className={s.frame}>
        <svg
          className={s.mark}
          viewBox="0 0 800 150"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <mask id={MASK_ID} maskUnits="userSpaceOnUse" x="-10" y="-10" width="820" height="170">
              <rect x="-10" y="-10" width="820" height="170" fill="#fff" />
              <path d={ALL_STROKES} fill="#000" />
            </mask>
          </defs>
          <g mask={`url(#${MASK_ID})`}>
            {LEAN.map((l, i) =>
              l.strokes.map((d, j) => (
                <path
                  key={`${l.letter}${j}`}
                  className={s.pen}
                  d={d}
                  pathLength={1}
                  style={delay(i * STEP + j * PEN_GAP)}
                />
              )),
            )}
          </g>
          {LEAN.map((l, i) => (
            <path key={l.letter} className={s.ink} d={l.strokes.join("")} style={delay(i * STEP + FILL_AT)} />
          ))}
        </svg>

        <div className={s.rule} aria-hidden="true" style={delay(RULE_AT)} />

        <ol className={s.list} role="list" aria-label="The L.E.A.N. method">
          {LEAN.map((l, i) => (
            <li key={l.letter} className={s.item} style={delay(i * STEP + NAME_AT)}>
              <span className={s.initial}>{l.letter}</span>{" "}
              <span className={s.name}>
                {l.words.map((w, k) => (
                  <span key={w} className={s.word}>
                    {k > 0 ? " " : null}
                    {w}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <p className={s.close} style={delay(CLOSE_AT)}>
        <span className={s.sentence}>
          Most stuck women are blocked at <em className={s.em}>one letter</em>.
        </span>{" "}
        <span className={s.sentence}>The free call finds which one.</span>
      </p>
    </div>
  );
}

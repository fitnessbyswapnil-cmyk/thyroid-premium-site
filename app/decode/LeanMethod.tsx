/**
 * THE THYROID L.E.A.N. METHOD on /decode, as a signed monogram (5-Dec-2026,
 * premium look 6-Dec-2026).
 *
 * Owner's brief, 5-Dec: the first version (Labs first / Eat enough / ...
 * with protein, strength and sleep numbers) gave the programme away, so an
 * educated reader could do it alone. The full form now names the four AREAS
 * the programme works on and says nothing about how: no numbers, no
 * instructions, no claims. The how stays inside the paid programme, and the
 * closing line makes the free call the way to find which letter is hers.
 * Names are the owner's pick (option B): Labs Decoded, Eat for Hormones,
 * Activate Metabolism, Nourish Recovery. Do not add sub-lines or numbers.
 *
 * 6-Dec premium pass (docs/decode-premium-plan-2026-12-06.md): the method sits
 * on the page's deep wine night band. Each letter is Plus Jakarta Sans 800
 * (the page's one family, app/fonts/plus-jakarta-sans-var.woff2, OFL) turned
 * into outlines, in champagne gold, with its area name right under it: four
 * across on a wide screen, two by two on a phone. Outlines, not text, so every
 * contour can carry pathLength="1": a gold pen traces each letter, then it
 * fills. That is the "signed" moment, and it never waits on the font file.
 * The outlines are cleaned where the font overlaps itself (the N's diagonals
 * run into its stems, the A's counter crosses at its apex), so the pen never
 * draws a line through the inside of a letter.
 *
 * Colours come from lean.css (app/decode/premium/lean.css): gold and cream on
 * the night band, gold-ink and ink if it ever sits on a light band.
 *
 * No client JavaScript. The root carries data-reveal; RevealOnScroll adds
 * .reveal-wait while it is below the fold and lifts it on entry. The finished
 * state is the default style, so without JavaScript, with reduced motion, or
 * when it starts on screen, the finished monogram is simply there.
 *
 * Timeline (seconds after it enters view), letter i = 0..3:
 *   i * 0.3          its pen starts (0.8 s per contour)
 *   i * 0.3 + 0.6    its fill comes in (0.5 s)
 *   i * 0.3 + 0.8    its name rises (0.6 s); N's ends at 2.3
 *   2.2              the closing line
 */
import s from "./LeanMethod.module.css";

type Letter = {
  letter: string;
  /** The name, split where it breaks onto two lines under the letter. */
  words: readonly string[];
  /** Glyph contours in drawing order, in a 124 x 126 box. */
  strokes: readonly string[];
};

const LEAN: readonly Letter[] = [
  {
    letter: "L",
    words: ["Labs", "Decoded"],
    strokes: ["M24.4 122.6V3.4H49.2V101H99.6V122.6Z"],
  },
  {
    letter: "E",
    words: ["Eat for", "Hormones"],
    strokes: ["M21.9 122.6V3.4H102.1V25H46.7V52H98.9V73.6H46.7V101H102.1V122.6Z"],
  },
  {
    letter: "A",
    words: ["Activate", "Metabolism"],
    strokes: [
      "M5.2 122.6L45.5 3.4H78.5L118.8 122.6H91.8L83.8 98.3H40.1L32.1 122.6Z",
      "M47 76.7H76.9L62 30.8Z",
    ],
  },
  {
    letter: "N",
    words: ["Nourish", "Recovery"],
    strokes: ["M13.2 122.6V3.4H32.2L86 74.3V3.4H110.8V122.6H91.6L38 50.2V122.6Z"],
  },
];

const STEP = 0.3; // between one letter and the next
const PEN_GAP = 0.12; // between the contours of one letter
const FILL_AT = 0.6; // a letter's fill, after its pen starts
const NAME_AT = 0.8; // its name, after its pen starts
const CLOSE_AT = STEP * LEAN.length + 1.0;

const delay = (t: number) => ({ transitionDelay: `${t.toFixed(2)}s` });

export default function LeanMethod() {
  return (
    <div className={`${s.root} lean-method`} data-reveal>
      <ol className={s.list} role="list" aria-label="The L.E.A.N. method">
        {LEAN.map((l, i) => (
          <li key={l.letter} className={s.item}>
            <svg className={s.mark} viewBox="0 0 124 126" aria-hidden="true" focusable="false">
              {l.strokes.map((d, j) => (
                <path key={j} className={s.pen} d={d} pathLength={1} style={delay(i * STEP + j * PEN_GAP)} />
              ))}
              <path className={s.ink} d={l.strokes.join("")} style={delay(i * STEP + FILL_AT)} />
            </svg>
            <span className={s.name} style={delay(i * STEP + NAME_AT)}>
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

      <p className={s.close} style={delay(CLOSE_AT)}>
        <span className={s.sentence}>
          Most stuck women are blocked at <em className={s.em}>one letter</em>.
        </span>{" "}
        <span className={`${s.sentence} ${s.answer}`}>The free call finds which one.</span>
      </p>
    </div>
  );
}

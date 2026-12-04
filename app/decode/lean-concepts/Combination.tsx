import type { CSSProperties } from "react";
import styles from "./Combination.module.css";

/**
 * CONCEPT "Combination" for the Thyroid L.E.A.N. method (lean-lab preview).
 *
 * Four wine split-flap tiles, like a departure board or the wheels of a
 * combination lock. The blank tiles are already in place; on reveal every
 * reel rolls up through the alphabet at once and they land one after another
 * on L, E, A, N, about 0.3 s apart. When the last one
 * lands, a red rule locks across under the row with an index tick under each
 * tile, the tiles seat down by 2px, and the four names fade up beneath.
 *
 * Plain HTML and CSS, no client JavaScript: RevealOnScroll lifts
 * `.reveal-wait` off the root and every piece transitions from its waiting
 * style to its default, which is the finished board. No JavaScript, reduced
 * motion, or already on screen at load: the finished board, no motion.
 *
 * The tiles are decorative (aria-hidden), and their letters are CSS content,
 * so the passing alphabet never reaches copy-paste or the page text. The
 * ordered list carries each letter and its name for everyone.
 *
 * Every time below is derived from the list, so adding a reel or changing a
 * step moves the lock, the names and the closing line with it.
 */

const METHOD = [
  { letter: "L", name: ["Labs", "Decoded"] },
  { letter: "E", name: ["Eat for", "Hormones"] },
  { letter: "A", name: ["Activate", "Metabolism"] },
  { letter: "N", name: ["Nourish", "Recovery"] },
] as const;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const START = 0.1; // s: the first reel starts as the block begins to fade in
const SPREAD = 0.04; // s: start offset between reels, so they never move as one
const STEP = 0.3; // s: between landings
const SPIN = 1.0; // s: the first reel's roll
const FIRST_RUN = 8; // letters the first reel passes; each later reel passes two more
const NAME_STEP = 0.08; // s: between names

const s = (n: number) => `${n.toFixed(2)}s`;

function reelFor(letter: string, i: number) {
  const run = FIRST_RUN + 2 * i;
  const n = ALPHABET.length;
  const at = ALPHABET.indexOf(letter);
  // The run of letters before the target, the target, and one after it (the
  // overshoot rolls a little past the target, so something must be there).
  const cells = Array.from({ length: run + 2 }, (_, j) => ALPHABET[(at - run + j + 2 * n) % n]);
  const start = START + SPREAD * i;
  const spin = SPIN + (STEP - SPREAD) * i;
  // A longer run covers more distance, so its overshoot is scaled down to
  // keep every reel rolling about 14% of one tile past its letter.
  const y2 = 1.082 - 0.0043 * (run - FIRST_RUN);
  return {
    cells,
    land: run,
    start,
    spin,
    ease: `cubic-bezier(0.2, 0.9, 0.3, ${y2.toFixed(3)})`,
  };
}

const REELS = METHOD.map((m, i) => reelFor(m.letter, i));
const LANDED = Math.max(...REELS.map((r) => r.start + r.spin));
const LOCK_AT = LANDED - 0.08;
const MIDDLE = (METHOD.length - 1) / 2;
const NAMES_AT = LOCK_AT + 0.16;
const CLOSE_AT = NAMES_AT + NAME_STEP * METHOD.length + 0.06;

const vars = (v: Record<string, string | number>) => v as CSSProperties;

export default function Combination() {
  return (
    <div className={styles.root} data-reveal>
      <div className={styles.board}>
        <div className={styles.row} aria-hidden="true">
          {REELS.map((r, i) => {
            // Tiles seat from the centre out, the way the rule draws.
            const fromMiddle = Math.abs(i - MIDDLE);
            return (
              <div
                key={METHOD[i].letter}
                className={styles.tile}
                style={vars({ "--seat": s(LOCK_AT + 0.02 + fromMiddle * 0.06) })}
              >
                <div className={styles.window}>
                  <div
                    className={styles.reel}
                    style={vars({ "--land": r.land, "--start": s(r.start), "--spin": s(r.spin), "--ease": r.ease })}
                  >
                    {r.cells.map((c, j) => (
                      <span key={j} className={j === r.land ? `${styles.cell} ${styles.final}` : styles.cell} data-c={c} />
                    ))}
                  </div>
                </div>
                <span className={styles.hinge} />
              </div>
            );
          })}
        </div>

        <div className={styles.lock} aria-hidden="true" style={vars({ "--lock": s(LOCK_AT) })}>
          {METHOD.map((m, i) => (
            <span
              key={m.letter}
              className={styles.tick}
              style={vars({ "--tick": s(LOCK_AT + 0.1 + Math.abs(i - MIDDLE) * 0.12) })}
            />
          ))}
        </div>

        <ol className={styles.names} role="list" aria-label="The L.E.A.N. method">
          {METHOD.map((m, i) => (
            <li key={m.letter} className={styles.name} style={vars({ "--at": s(NAMES_AT + NAME_STEP * i) })}>
              <span className={styles.initial}>{m.letter}</span>{" "}
              <span className={styles.label}>
                <span className={styles.word}>{m.name[0]}</span>{" "}
                <span className={styles.word}>{m.name[1]}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <p className={styles.close} style={vars({ "--at": s(CLOSE_AT) })}>
        Most stuck women are blocked at <em className={styles.accent}>one letter</em>.{" "}
        <span className={styles.then}>The free call finds which one.</span>
      </p>
    </div>
  );
}

/**
 * THE THYROID L.E.A.N. METHOD on /decode (5-Dec-2026; the owner asked for his
 * L.E.A.N. method with a science-backed full form, less text and a better
 * picture). It replaces the three text cards (Fix the Root / Fuel the Body /
 * Flow into Fitness), which stay on the home page.
 *
 * Each letter is one habit with published evidence behind it, and each chip is
 * the number from that evidence, checked 5-Dec-2026:
 *   L  the report the plan is built on (TSH and Free T3 read together; ferritin
 *      and vitamin D because low iron is a known cause of fatigue). No claim
 *      that these are "often low": the evidence for that is small studies.
 *   E  protein 1.2–1.6 g/kg a day keeps lean mass and appetite in check during
 *      a deficit (Leidy et al., AJCN 2015, PMID 25926512).
 *   A  muscle-strengthening on 2 or more days a week (WHO 2020 guidelines);
 *      resistance work during dieting reduces lean-mass loss (2025 RCT
 *      meta-analysis, PMC12406911).
 *   N  7 or more hours for adults (AASM/SRS, J Clin Sleep Med 2015,
 *      PMID 25979105).
 * Nothing promises a result, and nothing is said about the reader's condition
 * (Meta's personal-attributes rule, see app/decode/page.tsx).
 *
 * Plain HTML and CSS, no client JavaScript: when RevealOnScroll lifts
 * `.reveal-wait` off the list, the spine draws down and each letter pops in
 * after the one before it, spelling L, E, A, N (CSS `.lean-*` in globals.css).
 * Reduced motion, or the list already on screen at load: the finished list.
 */

const LEAN = [
  { letter: "L", name: "Labs first", line: "The plan starts from the report.", chip: "TSH · Free T3 · ferritin · vitamin D" },
  { letter: "E", name: "Eat enough", line: "Protein-first Indian meals. No starving.", chip: "Protein 1.2–1.6 g/kg a day" },
  { letter: "A", name: "Activate muscle", line: "Strength work helps protect muscle.", chip: "Strength training 2+ days a week" },
  { letter: "N", name: "Night recovery", line: "Sleep and stress get a plan too.", chip: "7+ hours of sleep" },
] as const;

const STEP = 0.45; // seconds between letters

export default function LeanMethod() {
  return (
    <div className="relative mx-auto mt-9 max-w-[460px]" data-reveal>
      <span aria-hidden="true" className="lean-spine absolute">
        <span className="lean-spine__fill" />
      </span>
      <ol className="lean-list relative m-0 flex list-none flex-col gap-6 p-0" aria-label="The L.E.A.N. method">
      {LEAN.map((s, i) => {
        const at = 0.25 + i * STEP;
        return (
          <li key={s.letter} className="relative flex items-start gap-4">
            <span
              aria-hidden="true"
              className="lean-letter relative flex h-14 w-14 flex-none items-center justify-center rounded-2xl"
              style={{ transitionDelay: `${at}s` }}
            >
              {s.letter}
            </span>
            <div className="lean-text min-w-0 pt-0.5" style={{ transitionDelay: `${at + 0.15}s` }}>
              <h3 className="m-0 text-[length:var(--fs-base)] font-bold leading-[var(--lh-tight)] text-[var(--t1)]">
                <span className="sr-only">{s.letter}: </span>
                {s.name}
              </h3>
              <p className="m-0 mt-1 text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">{s.line}</p>
              <span className="lean-chip mt-2 inline-block rounded-full px-2.5 py-1 text-[length:var(--fs-3xs)] font-medium">
                {s.chip}
              </span>
            </div>
          </li>
        );
      })}
      </ol>
    </div>
  );
}

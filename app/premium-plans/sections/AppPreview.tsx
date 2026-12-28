import type { CSSProperties, ReactNode } from "react";
import { SectionHead } from "../ui";
import { APP } from "../copy";

/* ── Sample data ──────────────────────────────────────────────────────────
   The totals on the diet and workout screens are added up from these rows. */

type Plate = "poha" | "thali" | "chaas" | "curry";
const MEALS: { name: string; food: [string, string]; kcal: number; protein: number; plate: Plate; done?: true }[] = [
  { name: "Breakfast", food: ["Poha with peanuts, 1 bowl", "2 boiled eggs"], kcal: 405, protein: 20, plate: "poha", done: true },
  { name: "Lunch", food: ["2 roti, dal 1 bowl", "Sabzi 1 bowl, curd 1 bowl"], kcal: 550, protein: 23, plate: "thali", done: true },
  { name: "Snack", food: ["Buttermilk, 1 glass", "Roasted chana, 30 g"], kcal: 150, protein: 8, plate: "chaas" },
  { name: "Dinner", food: ["Chicken curry, 150 g", "Rice 1 bowl, salad"], kcal: 490, protein: 40, plate: "curry" },
];
const sum = (rows: readonly number[]) => rows.reduce((a, b) => a + b, 0);
const EATEN = MEALS.filter((m) => m.done);
const KCAL = { plan: sum(MEALS.map((m) => m.kcal)), eaten: sum(EATEN.map((m) => m.kcal)) };
const PROTEIN = { plan: sum(MEALS.map((m) => m.protein)), eaten: sum(EATEN.map((m) => m.protein)) };

const MOVES: { name: string; work: string; sets: number; done: number }[] = [
  { name: "Goblet squat", work: "3 x 12 · 10 kg", sets: 3, done: 3 },
  { name: "Push-up", work: "3 x 10", sets: 3, done: 3 },
  { name: "Dumbbell row", work: "3 x 12 each side · 10 kg", sets: 3, done: 1 },
  { name: "Glute bridge", work: "3 x 15", sets: 3, done: 0 },
  { name: "Plank", work: "3 x 30 sec", sets: 3, done: 0 },
];
const SETS = { plan: sum(MOVES.map((m) => m.sets)), done: sum(MOVES.map((m) => m.done)) };

/** One weight a week, from the start to week 8. */
const WEIGHTS = [82, 81.2, 80.6, 79.9, 79.4, 78.7, 78.1, 77.5, 76.9];
const NOW = WEIGHTS[WEIGHTS.length - 1];
const LAST_WEEK = WEIGHTS[WEIGHTS.length - 2];
const WEEK: { d: string; state: "done" | "rest" | "next" }[] = [
  { d: "M", state: "done" },
  { d: "T", state: "done" },
  { d: "W", state: "rest" },
  { d: "T", state: "done" },
  { d: "F", state: "rest" },
  { d: "S", state: "next" },
  { d: "S", state: "rest" },
];
const DAY = "Thursday, week 8";
/** When the drawn line reaches each weight, as a part of its run. The same
    steps as the pp-ap-walk keyframes in css/app.css. */
const PACE = [0, 0.09, 0.185, 0.285, 0.39, 0.505, 0.635, 0.79, 1];

const vars = (v: Record<`--${string}`, string | number>) => v as CSSProperties;

/** A number that steps through `values` and rests on the last one. */
function Reel({ values, run }: { values: readonly (string | number)[]; run: "meals" | "sets" | "weight" }) {
  return (
    <span className="pp-ap-reel">
      <span>{values[values.length - 1]}</span>
      <span className={`pp-ap-reel__strip is-${run}`} style={vars({ "--n": values.length })}>
        {values.map((v) => (
          <i key={v} data-n={v} />
        ))}
      </span>
    </span>
  );
}

/* ── Small drawings ───────────────────────────────────────────────────── */

function PlateArt({ kind }: { kind: Plate }) {
  return (
    <svg className="pp-ap-plate" viewBox="0 0 48 48" width="48" height="48">
      {kind === "poha" && (
        <>
          <circle cx="24" cy="24" r="23" fill="#e9e2d8" />
          <circle cx="24" cy="24" r="18.5" fill="#f8f4ee" />
          <path d="M9 23c0-8 7-13.5 14-12.5 6 .8 9 5 8.5 10.5-.6 7-6 13-12.5 13S9 29.5 9 23Z" fill="#e6bb4a" />
          <path d="M14 20l3-1M20 15l2 2M25 19l3 1M17 27l2 2M23 25l3-1M14 25l1 2M21 21l1 1" stroke="#f6dd8f" strokeWidth="1.6" strokeLinecap="round" />
          <g fill="#9a5b2c"><circle cx="17" cy="23" r="1.5" /><circle cx="24" cy="22" r="1.5" /><circle cx="20" cy="30" r="1.5" /><circle cx="26" cy="15.5" r="1.5" /></g>
          <g fill="#5b8a3a"><circle cx="20" cy="18.5" r="1.2" /><circle cx="13" cy="22.5" r="1.2" /><circle cx="24.5" cy="28" r="1.2" /></g>
          <g transform="rotate(-24 33 32)"><ellipse cx="33" cy="32" rx="5.5" ry="4.2" fill="#fff" stroke="#ddd3c6" strokeWidth=".8" /><circle cx="33" cy="32" r="2.3" fill="#eda32f" /></g>
          <g transform="rotate(20 36 23)"><ellipse cx="36" cy="23" rx="4.2" ry="5.5" fill="#fff" stroke="#ddd3c6" strokeWidth=".8" /><circle cx="36" cy="23" r="2.3" fill="#eda32f" /></g>
        </>
      )}
      {kind === "thali" && (
        <>
          <circle cx="24" cy="24" r="23" fill="#b9b4ae" />
          <circle cx="24" cy="24" r="20.5" fill="#d8d4cf" />
          <circle cx="17" cy="30" r="11" fill="#d9ad72" />
          <circle cx="19" cy="28" r="11" fill="#e6c08a" />
          <g fill="#b98246"><circle cx="15" cy="25" r="1.5" /><circle cx="22" cy="31" r="1.8" /><circle cx="17" cy="33" r="1.2" /><circle cx="22" cy="23" r="1.2" /></g>
          <circle cx="19" cy="11" r="6.2" fill="#f4f1ed" /><circle cx="19" cy="11" r="4.9" fill="#dd9a28" />
          <circle cx="33.5" cy="14.5" r="6.2" fill="#f4f1ed" /><circle cx="33.5" cy="14.5" r="4.9" fill="#5e8b3f" />
          <circle cx="38" cy="28.5" r="6.2" fill="#f4f1ed" /><circle cx="38" cy="28.5" r="4.9" fill="#fffdf8" />
          <path d="M16.5 10.5c1.5-1.5 3-1.5 4.5 0" stroke="#f4cd74" strokeWidth="1.3" strokeLinecap="round" fill="none" />
          <g fill="#a9c77f"><circle cx="32" cy="13" r="1.2" /><circle cx="35.5" cy="15.5" r="1.2" /></g>
        </>
      )}
      {kind === "chaas" && (
        <>
          <circle cx="24" cy="24" r="23" fill="#33413c" />
          <path d="M10 11h15l-1.7 25.3a2 2 0 0 1-2 1.7h-7.6a2 2 0 0 1-2-1.7L10 11Z" fill="#dfe7e4" />
          <path d="M10.9 16h13.2l-1.3 19a1.5 1.5 0 0 1-1.5 1.4h-7.6a1.5 1.5 0 0 1-1.5-1.4L10.9 16Z" fill="#fffaf0" />
          <g fill="#6d9a48"><circle cx="15" cy="18.5" r="1.2" /><circle cx="19.5" cy="17.8" r="1" /><circle cx="17.5" cy="21" r="1" /></g>
          <circle cx="34" cy="31" r="8.5" fill="#e9e2d8" /><circle cx="34" cy="31" r="6.8" fill="#8d5a2b" />
          <g fill="#dba65b"><circle cx="31.5" cy="29" r="2" /><circle cx="36" cy="28.5" r="2" /><circle cx="34" cy="32.5" r="2" /><circle cx="37.5" cy="32.5" r="1.8" /><circle cx="30.5" cy="33" r="1.8" /></g>
        </>
      )}
      {kind === "curry" && (
        <>
          <circle cx="24" cy="24" r="23" fill="#e9e2d8" />
          <circle cx="24" cy="24" r="18.5" fill="#f8f4ee" />
          <path d="M23 8.5c8.5-.5 16 6 16.5 14.5-3 4-14 5-17 1s-3-11 .5-15.5Z" fill="#fff" stroke="#ddd3c6" strokeWidth=".8" />
          <path d="M27 13l2 1M32 16l1 2M27 19l2-1M34 22l2-1M24 16l1 2M30 23l2 0" stroke="#d8cdbd" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="18" cy="28" r="11.5" fill="#d3ccc3" /><circle cx="18" cy="28" r="9.8" fill="#b8501f" />
          <g fill="#e0a062"><path d="M12 25c1-3 5-3.5 6-1s-1 4.5-3 4.5-3.5-1.5-3-3.5Z" /><path d="M18 32c0-2.5 3-4 5-2.5s1 4.5-1 5-4-.5-4-2.5Z" /></g>
          <g fill="#6d9a48"><circle cx="21" cy="24" r="1.2" /><circle cx="14" cy="32" r="1.2" /></g>
          <circle cx="36" cy="31.5" r="3.6" fill="#cf4a35" /><circle cx="33" cy="37" r="3.6" fill="#8fb56a" /><circle cx="33" cy="37" r="2" fill="#d5e4bd" />
        </>
      )}
    </svg>
  );
}

/** `at` is the moment it pops in, in ms after the screen starts. */
function Tick({ at }: { at: number }) {
  return (
    <svg className="pp-ap-tick" style={vars({ "--at": `${at}ms` })} viewBox="0 0 20 20" width="20" height="20" fill="none">
      <circle cx="10" cy="10" r="10" fill="#ffd75e" />
      <path d="M5.8 10.3l2.9 2.9 5.5-6" stroke="#140b0d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const TABS = [
  { name: "Diet", d: "M4 11.5h16a8 8 0 0 1-16 0ZM8.5 8c0-1.5 1.5-1.5 1.5-3M13.5 8c0-1.5 1.5-1.5 1.5-3" },
  { name: "Workout", d: "M7.5 7v10M4.5 9.5v5M16.5 7v10M19.5 9.5v5M7.5 12h9" },
  { name: "Progress", d: "M4 6l5.5 6 3.5-3 7 8M20 12.5V17h-4.5" },
] as const;

/** The phone itself: body, status bar and tab bar around one screen. */
function Phone({
  label,
  time,
  tab,
  title,
  aside,
  children,
}: {
  label: string;
  time: string;
  tab: (typeof TABS)[number]["name"];
  title: string;
  aside: string;
  children: ReactNode;
}) {
  return (
    <figure className="pp-ap-phone">
      <figcaption className="pp-sr">{label}</figcaption>
      <span className="pp-ap-cue" data-reveal="self" aria-hidden="true" />
      <div className="pp-ap-phone__body" aria-hidden="true">
        <span className="pp-ap-phone__key pp-ap-phone__key--a" />
        <span className="pp-ap-phone__key pp-ap-phone__key--b" />
        <span className="pp-ap-phone__key pp-ap-phone__key--c" />
        <div className="pp-ap-screen">
          <div className="pp-ap-status">
            <span>{time}</span>
            <i />
            <svg viewBox="0 0 50 12" width="50" height="12" fill="currentColor">
              <rect x="0" y="8" width="2.6" height="4" rx=".8" />
              <rect x="4" y="5.5" width="2.6" height="6.5" rx=".8" />
              <rect x="8" y="3" width="2.6" height="9" rx=".8" />
              <rect x="12" y="0" width="2.6" height="12" rx=".8" opacity=".4" />
              <rect x="22" y="1" width="23.5" height="10" rx="3" fill="none" stroke="currentColor" opacity=".55" />
              <rect x="24" y="3" width="15" height="6" rx="1.4" />
              <rect x="47" y="4" width="1.8" height="4" rx=".9" opacity=".55" />
            </svg>
          </div>
          <div className="pp-ap-top">
            <span className="pp-ap-top__day">{aside}</span>
            <span className="pp-ap-top__title">{title}</span>
          </div>
          <div className="pp-ap-main">{children}</div>
          <div className="pp-ap-tabs">
            {TABS.map((t) => (
              <span key={t.name} className={t.name === tab ? "is-on" : undefined}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d={t.d} />
                </svg>
                {t.name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

/* ── The three screens ────────────────────────────────────────────────── */

function DietScreen() {
  const round = 2 * Math.PI * 38;
  const arc = (kcal: number) => (round * kcal) / KCAL.plan;
  const full = arc(KCAL.eaten);
  const first = EATEN[0];
  const barAfterFirst = (first.protein / PROTEIN.eaten - 1) * 100;
  return (
    <>
      <div className="pp-ap-box pp-ap-day">
        <div className="pp-ap-ring">
          <svg viewBox="0 0 88 88" width="88" height="88" fill="none" strokeWidth="8" strokeLinecap="round">
            <circle cx="44" cy="44" r="38" stroke="#3a282b" />
            <circle
              className="pp-ap-ring__arc"
              cx="44"
              cy="44"
              r="38"
              stroke="#ffd75e"
              strokeDasharray={`${full.toFixed(1)} ${(round * 2).toFixed(1)}`}
              transform="rotate(-90 44 44)"
              style={vars({ "--from": `${(full + 6).toFixed(1)}px`, "--mid": `${(full - arc(first.kcal)).toFixed(1)}px` })}
            />
          </svg>
          <span>
            <b>
              <Reel values={[0, first.kcal, KCAL.eaten]} run="meals" />
            </b>
            kcal eaten
          </span>
        </div>
        <div className="pp-ap-day__side">
          <div>
            <span className="pp-ap-dim">Day plan</span>
            <span className="pp-ap-strong">{KCAL.plan.toLocaleString("en-IN")} kcal</span>
          </div>
          <div>
            <span className="pp-ap-dim">Protein</span>
            <span className="pp-ap-strong">
              <Reel values={[0, first.protein, PROTEIN.eaten]} run="meals" /> of {PROTEIN.plan} g
            </span>
            <span className="pp-ap-bar">
              <i className="is-meals" style={{ width: `${Math.round((PROTEIN.eaten / PROTEIN.plan) * 100)}%`, ...vars({ "--mid": `${barAfterFirst.toFixed(1)}%` }) }} />
            </span>
          </div>
        </div>
      </div>
      <div className="pp-ap-meals">
        {MEALS.map((m, i) => (
          <div key={m.name} className="pp-ap-box pp-ap-meal">
            <span className="pp-ap-dish">
              <PlateArt kind={m.plate} />
              {m.done ? <Tick at={i * 810} /> : null}
            </span>
            <div className="pp-ap-meal__text">
              <span className="pp-ap-row">
                <span className="pp-ap-strong">{m.name}</span>
                <span className="pp-ap-num">{m.kcal} kcal</span>
              </span>
              <span className="pp-ap-dim">{m.food[0]}</span>
              <span className="pp-ap-dim">{m.food[1]}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="pp-ap-box pp-ap-shop">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 10h17l-1.6 8.4a2 2 0 0 1-2 1.6H7.1a2 2 0 0 1-2-1.6L3.5 10ZM8 10l3-6M16 10l-3-6M9.5 13.5v3M14.5 13.5v3" />
        </svg>
        <span className="pp-ap-strong">Grocery list</span>
        <span className="pp-ap-dim">This week</span>
        <svg viewBox="0 0 8 12" width="7" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.5 1.5 6 6l-4.5 4.5" />
        </svg>
      </div>
    </>
  );
}

/** Time between two sets filling in, in ms. */
const SET_STEP = 130;

function WorkoutScreen() {
  // How many sets are done once each exercise is over.
  const doneBy = MOVES.map((_, n) => sum(MOVES.slice(0, n + 1).map((m) => m.done)));
  return (
    <>
      <div className="pp-ap-box pp-ap-sets">
        <span className="pp-ap-row">
          <span className="pp-ap-strong">
            <Reel values={Array.from({ length: SETS.done + 1 }, (_, i) => i)} run="sets" /> of {SETS.plan} sets done
          </span>
          <span className="pp-ap-num">35 min</span>
        </span>
        <span className="pp-ap-sets__track">
          {MOVES.map((m, n) => (
            <span key={m.name}>
              {Array.from({ length: m.sets }, (_, i) => (
                <i key={i} className={i < m.done ? "is-done" : undefined} style={vars({ "--at": `${(doneBy[n] - m.done + i) * SET_STEP}ms` })} />
              ))}
            </span>
          ))}
        </span>
      </div>
      <div className="pp-ap-moves">
        {MOVES.map((m, n) => {
          const now = m.done > 0 && m.done < m.sets;
          return (
            <div key={m.name} className={`pp-ap-box pp-ap-move${now ? " is-now" : ""}`}>
              <span className="pp-ap-row">
                <span className="pp-ap-move__text">
                  <span className="pp-ap-strong">{m.name}</span>
                  <span className="pp-ap-dim">{m.work}</span>
                </span>
                {now ? (
                  <Demo />
                ) : (
                  <span className="pp-ap-move__n">
                    {n + 1}
                    {m.done === m.sets ? <Tick at={doneBy[n] * SET_STEP} /> : null}
                  </span>
                )}
              </span>
              {now ? (
                <span className="pp-ap-reps" style={vars({ "--at": `${doneBy[n] * SET_STEP}ms` })}>
                  {Array.from({ length: m.sets }, (_, i) => (
                    <span key={i} className={i === m.done ? "is-next" : undefined}>
                      <b>12</b>
                      {`Set ${i + 1}`}
                      {i < m.done ? (
                        <span className="pp-ap-reps__done">
                          <b>12</b>
                          Done
                        </span>
                      ) : null}
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Demo() {
  return (
    <span className="pp-ap-demo">
      <svg viewBox="0 0 10 10" width="9" height="9" fill="currentColor">
        <path d="M1.5 1.2v7.6a.6.6 0 0 0 .9.5l6.3-3.8a.6.6 0 0 0 0-1L2.4.7a.6.6 0 0 0-.9.5Z" />
      </svg>
      Demo
    </span>
  );
}

function ProgressScreen() {
  // Plot area: x 26 to 226, y 14 (82 kg) to 104 (76 kg).
  const x = (i: number) => 26 + (i * 200) / (WEIGHTS.length - 1);
  const y = (kg: number) => 14 + (82 - kg) * 15;
  const line = WEIGHTS.map((kg, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(kg).toFixed(1)}`).join("");
  return (
    <>
      <div className="pp-ap-box pp-ap-weight">
        <span className="pp-ap-row pp-ap-row--end">
          <span className="pp-ap-weight__now">
            <span className="pp-ap-dim">Weight</span>
            <span className="pp-ap-weight__kg">
              <Reel values={WEIGHTS.map((kg) => kg.toFixed(1))} run="weight" /> <small>kg</small>
            </span>
          </span>
          <span className="pp-ap-weight__week">
            <span className="pp-ap-dim">This week</span>
            <span className="pp-ap-strong">{(LAST_WEEK - NOW).toFixed(1)} kg less</span>
          </span>
        </span>
        <svg className="pp-ap-chart" viewBox="0 0 236 126" fill="none">
          {[82, 80, 78, 76].map((kg) => (
            <g key={kg}>
              <path d={`M26 ${y(kg)}H232`} stroke="#3a282b" />
              <text x="0" y={y(kg) + 4}>
                {kg}
              </text>
            </g>
          ))}
          <path className="pp-ap-line" d={line} pathLength={1} stroke="#ffd75e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          {WEIGHTS.slice(0, -1).map((kg, i) => (
            <circle key={i} className="pp-ap-point" cx={x(i)} cy={y(kg)} r="2.6" fill="#ffd75e" style={vars({ "--p": PACE[i] })} />
          ))}
          <circle className="pp-ap-pulse" cx={x(WEIGHTS.length - 1)} cy={y(NOW)} r="6.5" stroke="#ffd75e" strokeWidth="1.5" />
          <circle
            className="pp-ap-dot"
            cx={x(WEIGHTS.length - 1)}
            cy={y(NOW)}
            r="6.5"
            fill="#ffd75e"
            stroke="#1e1315"
            strokeWidth="3"
            style={vars(Object.fromEntries(WEIGHTS.map((kg, i) => [`--y${i}`, `${(y(kg) - y(NOW)).toFixed(1)}px`])))}
          />
          <text x="26" y="124">Start</text>
          <text x={x(4)} y="124" textAnchor="middle">Week 4</text>
          <text x="232" y="124" textAnchor="end">Week 8</text>
        </svg>
      </div>
      <div className="pp-ap-box pp-ap-week">
        <span className="pp-ap-row">
          <span className="pp-ap-strong">Workouts</span>
          <span className="pp-ap-num">
            {WEEK.filter((w) => w.state === "done").length} of {WEEK.filter((w) => w.state !== "rest").length} done
          </span>
        </span>
        <span className="pp-ap-week__days">
          {WEEK.map((w, i) => (
            <span key={i}>
              <i className={w.state === "next" ? "is-next" : undefined}>{w.state === "done" ? <Tick at={350 + i * 110} /> : null}</i>
              {w.d}
            </span>
          ))}
        </span>
      </div>
      <div className="pp-ap-box pp-ap-lift">
        <span className="pp-ap-row">
          <span className="pp-ap-strong">Goblet squat</span>
          <span className="pp-ap-num">3 x 12</span>
        </span>
        {[
          { w: "Week 1", kg: 5 },
          { w: "Week 4", kg: 7.5 },
          { w: "Week 8", kg: 10 },
        ].map((r, i) => (
          <span key={r.w} className="pp-ap-lift__row">
            <span className="pp-ap-dim">{r.w}</span>
            <span className="pp-ap-bar">
              <i className={r.kg === 10 ? "is-lift" : "is-lift is-old"} style={{ width: `${r.kg * 10}%`, ...vars({ "--at": `${600 + i * 160}ms` }) }} />
            </span>
            <span className="pp-ap-num">{r.kg} kg</span>
          </span>
        ))}
      </div>
    </>
  );
}

export default function AppPreview() {
  return (
    <section className="pp-app px-4 md:px-6" aria-labelledby="pp-app-ap-heading">
      <SectionHead id="pp-app-ap-heading" label={APP.label} title={APP.title} sub={APP.line} />
      <div className="pp-ap-phones" role="region" aria-labelledby="pp-app-ap-heading" tabIndex={0} data-reveal>
        <Phone label="Sample diet screen: four home-cooked meals for the day, with calories and protein." time="4:15" tab="Diet" title="Diet today" aside={DAY}>
          <DietScreen />
        </Phone>
        <Phone label="Sample workout screen: five exercises for the day, with sets, reps and weights." time="6:50" tab="Workout" title="Workout today" aside={`${DAY} · Home`}>
          <WorkoutScreen />
        </Phone>
        <Phone label="Sample progress screen: a weight chart by week, workouts done and weights lifted." time="8:10" tab="Progress" title="Progress" aside={DAY}>
          <ProgressScreen />
        </Phone>
      </div>
      <p className="pp-app__note">{APP.note}</p>
    </section>
  );
}

import type { CSSProperties, ReactNode } from "react";
import { SectionHead } from "../ui";
import { INSIDE } from "../copy";

type Card = (typeof INSIDE.cards)[number];
type Icon = Card["icon"];

/** The step of one part in its card's entrance. */
const step = (i: number) => ({ "--i": i }) as CSSProperties;

/* ── Sample words in the pictures ─────────────────────────────────────── */

const MEALS = [
  ["Breakfast", "Poha"],
  ["Lunch", "Roti, dal, sabzi"],
  ["Snack", "Roasted chana"],
  ["Dinner", "Rice, curd, salad"],
];
const SHOPPING = ["Toor dal", "Curd", "Spinach", "Eggs"];
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const TRAINED = [true, true, false, true, true, false, false];
type Area = "Chest" | "Back" | "Legs" | "Shoulders" | "Arms" | "Rest";
const WEEK: { d: string; area: Area }[] = [
  { d: "Mon", area: "Chest" },
  { d: "Tue", area: "Back" },
  { d: "Wed", area: "Legs" },
  { d: "Thu", area: "Rest" },
  { d: "Fri", area: "Shoulders" },
  { d: "Sat", area: "Arms" },
  { d: "Sun", area: "Rest" },
];

/* ── Pictures ─────────────────────────────────────────────────────────── */

/** A steel plate seen from above. The food lands on it one part at a time. */
function Diet() {
  return (
    <div className="pp-in-diet">
      <svg className="pp-in-plate" viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="98" fill="#b8b3a8" />
        <circle cx="100" cy="100" r="92" fill="#dedad5" />
        <circle cx="100" cy="100" r="82" fill="#cfcac4" />
        <g className="pp-in-pop" style={step(0)}>
          <circle cx="68" cy="128" r="42" fill="#d3a567" />
          <circle cx="74" cy="122" r="42" fill="#e6c08a" />
          <g fill="#b98246">
            <circle cx="58" cy="108" r="4" />
            <circle cx="86" cy="138" r="5" />
            <circle cx="64" cy="138" r="3" />
            <circle cx="88" cy="104" r="3.5" />
            <circle cx="74" cy="121" r="2.5" />
          </g>
        </g>
        <g className="pp-in-pop" style={step(1)}>
          <circle cx="68" cy="50" r="27" fill="#f2eee5" />
          <circle cx="68" cy="50" r="22" fill="#dd9a28" />
          <path d="M57 48c5-6 13-6 20 0" stroke="#f4cd74" strokeWidth="4" strokeLinecap="round" fill="none" />
          <circle cx="66" cy="60" r="2.5" fill="#5e8b3f" />
          <circle cx="75" cy="57" r="2" fill="#5e8b3f" />
        </g>
        <g className="pp-in-pop" style={step(2)}>
          <circle cx="128" cy="50" r="27" fill="#f2eee5" />
          <circle cx="128" cy="50" r="22" fill="#5e8b3f" />
          <g fill="#a9c77f">
            <circle cx="120" cy="44" r="4.5" />
            <circle cx="134" cy="54" r="5" />
            <circle cx="122" cy="59" r="3.5" />
          </g>
          <circle cx="133" cy="41" r="3.5" fill="#dd9a28" />
        </g>
        <g className="pp-in-pop" style={step(3)}>
          <circle cx="159" cy="98" r="24" fill="#f2eee5" />
          <circle cx="159" cy="98" r="19.5" fill="#fffdf8" />
          <path d="M150 96c5 5 12 4 17-1" stroke="#ddd3c6" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </g>
        <g className="pp-in-pop" style={step(4)}>
          <path d="M112 146c2-15 14-22 26-19 13 3 18 13 13 23-6 12-16 19-27 17-9-2-13-10-12-21Z" fill="#fffdf8" />
          <path
            d="M122 143l6-3M133 136l5 3M126 154l6 1M138 148l5-4M130 147l4 2M141 134l3 3M121 151l1 4"
            stroke="#d9d1c6"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </g>
      </svg>
      <ul className="pp-in-meals">
        {MEALS.map(([meal, food], i) => (
          <li key={meal} className="pp-in-slide" style={step(i + 2)}>
            <span>{meal}</span>
            {food}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A dumbbell. The plates slide on from both ends, then three sets fill. */
function Workout() {
  const side = (
    <>
      <rect className="pp-in-load" style={step(0)} x="126" y="8" width="17" height="84" rx="6" />
      <rect className="pp-in-load" style={step(1)} x="146" y="17" width="14" height="66" rx="5.5" />
      <rect className="pp-in-load" style={step(2)} x="163" y="28" width="11" height="44" rx="5" />
    </>
  );
  return (
    <div className="pp-in-work">
      <svg viewBox="0 0 200 100">
        <rect x="12" y="45" width="176" height="10" rx="5" fill="#888174" />
        <rect x="74" y="41" width="52" height="18" rx="5" fill="#b5aea1" />
        <path d="M82 41v18M90 41v18M98 41v18M106 41v18M114 41v18" stroke="#888174" strokeWidth="2" />
        <g fill="#f7f3ea">
          {side}
          <g transform="translate(200 0) scale(-1 1)">{side}</g>
        </g>
      </svg>
      <p className="pp-in-sets">
        Goblet squat
        <span>
          <i style={step(5)} />
          <i style={step(6)} />
          <i style={step(7)} />
        </span>
      </p>
    </div>
  );
}

/** Twelve week blocks. They fill in order; the last one is the finish. */
function FatLoss() {
  return (
    <ol className="pp-in-weeks">
      {Array.from({ length: 12 }, (_, i) => (
        <li key={i} style={step(i)}>
          <span>{i + 1}</span>
        </li>
      ))}
    </ol>
  );
}

/** A shopping list on paper that ticks itself. */
function Grocery() {
  return (
    <ul className="pp-in-paper pp-in-shop">
      {SHOPPING.map((item, i) => (
        <li key={item} style={step(i)}>
          <svg viewBox="0 0 20 20">
            <rect x="1" y="1" width="18" height="18" rx="5" fill="none" stroke="#888174" strokeWidth="1.5" />
            <g className="pp-in-tick">
              <rect width="20" height="20" rx="5.5" fill="#0e0d0c" />
              <path d="M5.5 10.4l3 3 6-6.4" fill="none" stroke="#f7f3ea" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          </svg>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** One week: a weight line over the seven days, and the workouts done. */
function Tracker() {
  return (
    <div className="pp-in-track">
      <div className="pp-in-line">
        <svg viewBox="0 0 140 60" preserveAspectRatio="none">
          <path
            d="M10 9L30 15L50 13L70 26L90 31L110 41L130 47"
            fill="none"
            stroke="#f7f3ea"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <i />
      </div>
      <ol>
        {DAYS.map((d, i) => (
          <li key={i} data-on={TRAINED[i]} style={step(i)}>
            <i />
            {d}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A video frame. The figure does three squats, then holds the last one. */
function Demos() {
  return (
    <div className="pp-in-video">
      <svg viewBox="0 0 160 112">
        <path d="M34 101h92" stroke="#f7f3ea" strokeOpacity=".22" strokeWidth="2" strokeLinecap="round" />
        <g stroke="#f7f3ea" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M78 97.5h10" strokeWidth="6" />
          <g className="pp-in-shin">
            <path d="M80 95V71" strokeWidth="8" />
            <g className="pp-in-thigh">
              <path d="M80 71V46" strokeWidth="10.5" />
              <g className="pp-in-torso">
                <path d="M80 45V24" strokeWidth="14" />
                <circle cx="81" cy="7" r="7.5" fill="#f7f3ea" stroke="none" />
                <path className="pp-in-arm" d="M80 23V48" strokeWidth="6" stroke="#b5aea1" />
              </g>
            </g>
          </g>
        </g>
      </svg>
      <p>
        <svg viewBox="0 0 12 12">
          <path d="M3 1.6v8.8L10.4 6Z" fill="currentColor" stroke="currentColor" strokeLinejoin="round" />
        </svg>
        Squat
      </p>
      <i />
    </div>
  );
}

const ABS_HALF = [
  "M128 58H150Q164 58 165 72L166 84Q167 96 153 97H128Q123.5 97 123.5 92V63Q123.5 58 128 58Z",
  "M128 103H154Q166 103 166 115L165 128Q164 140 152 141H128Q123.5 141 123.5 136V108Q123.5 103 128 103Z",
  "M128 147H151Q163 147 162 159L160 176Q157 194 142 200L129 205Q123.5 206 123.5 200V152Q123.5 147 128 147Z",
];
/** A midsection from the front. The six blocks light one by one. */
function Abs() {
  return (
    <svg className="pp-in-abs" viewBox="24 0 192 250">
      <path
        d="M26 0C26 38 48 68 57 104C62 130 59 160 48 186C42 200 40 225 42 250H198C200 225 198 200 192 186C181 160 178 130 183 104C192 68 214 38 214 0Z"
        fill="#f7f3ea"
        fillOpacity=".09"
      />
      <path d="M43 212Q120 236 197 212L198 250H42Z" fill="#f7f3ea" fillOpacity=".16" />
      {[0, 1].map((side) => (
        <g key={side} transform={side ? undefined : "translate(240 0) scale(-1 1)"}>
          <g fill="none" stroke="#f7f3ea" strokeOpacity=".34" strokeWidth="2.5" strokeLinecap="round">
            <path d="M194 16C184 43 146 50 124 34" />
            <path d="M176 63l13-11M175 79l10-9M174 94l7-7" />
            <path d="M180 178Q168 201 150 212" />
          </g>
          {ABS_HALF.map((d, row) => (
            <g key={d}>
              <path d={d} fill="#f7f3ea" fillOpacity=".14" />
              <path className="pp-in-lit" style={step(row * 2 + side)} d={d} fill="#dfc28a" />
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

/** One small body. The part trained that day is lit. */
function Body({ area, i }: { area: Area; i: number }) {
  const parts: Partial<Record<Area, ReactNode>> = {
    Chest: <path d="M12 18.5q0-3 3-3h4.4v11.2H16q-4 0-4-4ZM28 18.5q0-3-3-3h-4.4v11.2H24q4 0 4-4Z" />,
    Back: <path d="M12 18.5q0-3 3-3h10q3 0 3 3v5L22.5 41h-5L12 23.5Z" />,
    Shoulders: <path d="M10.8 25H5.6v-4.5q0-5.2 5.2-5.2ZM29.2 25h5.2v-4.5q0-5.2-5.2-5.2Z" />,
    Arms: <path d="M5.6 26.2h5.2l-1.2 11.3-1.4 11.3H4.6L4.8 37ZM34.4 26.2h-5.2l1.2 11.3 1.4 11.3h3.6L35.2 37Z" />,
    Legs: <path d="M12.6 48h6.8l-.5 19-1.2 22h-3.6l-.8-20ZM27.4 48h-6.8l.5 19 1.2 22h3.6l.8-20Z" />,
  };
  return (
    <svg viewBox="0 0 40 92">
      <g fill="#f7f3ea" fillOpacity={area === "Rest" ? 0.1 : 0.2}>
        <circle cx="20" cy="7" r="5.8" />
        {parts.Chest}
        <path d="M12.6 28h14.8l-1 9 1 9.6H12.6l1-9.6Z" />
        {parts.Shoulders}
        {parts.Arms}
        {parts.Legs}
      </g>
      {area !== "Rest" ? (
        <g className="pp-in-lit" style={step(i)} fill="#dfc28a">
          {parts[area]}
        </g>
      ) : null}
    </svg>
  );
}

/** Seven days, seven bodies. */
function Muscle() {
  return (
    <ol className="pp-in-split">
      {WEEK.map(({ d, area }, i) => (
        <li key={d} data-rest={area === "Rest"}>
          <Body area={area} i={i} />
          <span className="pp-in-day">{d}</span>
          <span className="pp-in-area">{area}</span>
        </li>
      ))}
    </ol>
  );
}

/** Four weeks. Every second Sunday is marked, and a note arrives. */
function Review() {
  return (
    <div className="pp-in-cal">
      <ol>
        {Array.from({ length: 28 }, (_, i) => (
          <li key={i} style={step(i === 27 ? 1 : 0)} data-mark={i === 13 || i === 27} />
        ))}
      </ol>
      <p className="pp-in-paper pp-in-note">Add curd at lunch.</p>
    </div>
  );
}

/** An open book. One page turns and shows the dish. */
function Recipes() {
  return (
    <div className="pp-in-book">
      <div className="pp-in-page" />
      <div className="pp-in-page pp-in-recipe">
        <b />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="pp-in-leaf">
        <div className="pp-in-page" />
        <div className="pp-in-page pp-in-dish">
          <svg viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="46" fill="#33413c" />
            <circle cx="50" cy="50" r="38" fill="#dd9a28" />
            <path d="M27 44c8-10 24-13 36-6" stroke="#f4cd74" strokeWidth="5" strokeLinecap="round" fill="none" />
            <g fill="#fffdf8">
              <rect x="33" y="50" width="13" height="13" rx="3" transform="rotate(-14 39 56)" />
              <rect x="54" y="44" width="13" height="13" rx="3" transform="rotate(18 60 50)" />
              <rect x="50" y="64" width="12" height="12" rx="3" transform="rotate(8 56 70)" />
            </g>
            <path d="M44 33l5 3M70 62l-4 4M38 71l5-1M47 46l3-4" stroke="#5e8b3f" strokeWidth="4" strokeLinecap="round" />
          </svg>
        </div>
      </div>
    </div>
  );
}

const PICTURES: Record<Icon, () => ReactNode> = {
  diet: Diet,
  workout: Workout,
  fatLoss: FatLoss,
  grocery: Grocery,
  tracker: Tracker,
  demos: Demos,
  abs: Abs,
  muscle: Muscle,
  review: Review,
  recipes: Recipes,
};

function Cards({ cards }: { cards: readonly Card[] }) {
  return (
    <ul className="pp-in-grid">
      {cards.map((card) => {
        const Picture = PICTURES[card.icon];
        return (
          <li key={card.icon} className={`pp-in-card pp-in-card--${card.icon}`} data-reveal="self">
            <div className="pp-in-art" aria-hidden="true">
              <Picture />
            </div>
            <div className="pp-in-text">
              <h4>{card.h}</h4>
              <p>{card.p}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** What is inside: four pictures for both plans, then six in the Pro frame. */
export default function Inside() {
  return (
    <section className="pp-inside px-4 md:px-6" aria-labelledby="pp-inside-heading">
      <SectionHead id="pp-inside-heading" label={INSIDE.label} title={INSIDE.title} />
      <div className="pp-in-group">
        <h3 className="pp-in-title">{INSIDE.both}</h3>
        <Cards cards={INSIDE.cards.filter((c) => !c.pro)} />
      </div>
      <div className="pp-in-group pp-in-group--pro">
        <h3 className="pp-in-title">{INSIDE.pro}</h3>
        <Cards cards={INSIDE.cards.filter((c) => c.pro)} />
      </div>
    </section>
  );
}

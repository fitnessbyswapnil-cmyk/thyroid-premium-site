"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { NURTURE_INSTAGRAM_URL, NURTURE_MONEY_RETURN_PATH } from "../../lib/decode-gate";
import { OFFER_VIDEO } from "../../lib/call-videos";
import { calendarWeeks, timeParts } from "../../lib/free-times";
import { CALL_FEE_TEXT } from "../lib/pricing";
import TalkFirst from "./TalkFirst";
import { startScale, type ScaleHandle } from "./score-scale";

/**
 * The score screen: a dial from green to red around a flame.
 *
 * The flame is her fat burning. It opens full, then each sign found in her
 * answers shows its name, pushes the pointer to the right and shrinks the
 * flame. The pointer stops at her score. Holding the flame shows the goal.
 * Under the picture come the signs as chips with one line each, then, when she
 * can book, a calendar of the open call times. One tap on a time takes her to
 * the booking form, where she pays. Only when the times could not be read is
 * there a button to that form instead. Where the quiz asks for it, "Talk at home
 * first." (TalkFirst.tsx) stands there until she asks for the times. With no free
 * time in the calendar there is neither: "New times open soon".
 *
 * The canvas is drawn by score-scale.ts. This file holds the words and what
 * she can tap. The look is in premium/score-scale.css.
 *
 * Nothing here is inferred: every sign is a tap she made in the quiz.
 */

export type Marker = { label: string; hit: boolean };

/** One plain line per sign, shown only for the signs found in her answers.
 *  Coaching language, no medical claims: nothing here says a marker IS the
 *  cause, only why it is worth looking at. */
const WHY: Record<string, string> = {
  "A thyroid diagnosis": "The plan has to be built for the thyroid.",
  "Weight stuck even on the tablet": "The tablet treats the report. It does not always move the weight.",
  "Stuck for more than a year": "A long plateau usually points to the plan.",
  "Eating less did not move it": "Eating even less rarely moves it at this stage.",
  "Already paid for help that did not hold": "Help that was not built around a thyroid tends not to last.",
  "Ten kilos or more to lose": "At this size, a structured plan matters more than willpower.",
  "In the age band where thyroid and hormones shift together": "After 40, thyroid and hormone changes often overlap.",
};

const DIAGNOSIS = "A thyroid diagnosis";

/** The short name each sign carries on this screen, and its line where the
 *  picture needs its own words. Without a line, the sign shows its WHY. */
const SIGN: Record<string, { short: string; line?: string }> = {
  [DIAGNOSIS]: { short: "Thyroid diagnosis", line: "Your thyroid helps set how fast you burn energy." },
  "Weight stuck even on the tablet": { short: "Stuck despite the tablet" },
  "Stuck for more than a year": { short: "Stuck over a year" },
  "Eating less did not move it": { short: "Eating less did not work", line: "Eating too little can slow your burning further." },
  "Already paid for help that did not hold": { short: "Paid help did not last" },
  "Ten kilos or more to lose": { short: "10 kg or more to lose" },
  "In the age band where thyroid and hormones shift together": { short: "Over 40", line: "Muscle drops with age, and fat burning slows with it." },
};

/** The standing line on the desk's snapshot, and on the return visit that has
 *  no score to show (DecodeQuiz). Written once, here. */
export const COACHING_LINE = "This is coaching. It does not replace your doctor or your medicine.";

/** Where the picture is. `sign` and `sel` count in the order the signs are
 *  revealed, -1 for none. */
type Picture = {
  sign: number;
  landed: number;
  ended: boolean;
  sel: number;
  view: "score" | "goal" | "after" | "booked";
};
const START: Picture = { sign: -1, landed: 0, ended: false, sel: -1, view: "score" };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** To the booking form (BookingPlace), with the keyboard's place in it. False when it is not on the page. */
function goToForm(): boolean {
  const el = document.getElementById("next-step");
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  return !!el;
}

function Face({ className, fill, mouth, ref }: { className: string; fill: string; mouth: string; ref: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <circle cx="50" cy="50" r="48" fill={fill} />
      <ellipse cx="34" cy="41" rx="6.5" ry="9" fill="#0e0d0c" />
      <ellipse cx="66" cy="41" rx="6.5" ry="9" fill="#0e0d0c" />
      <path d={mouth} stroke="#0e0d0c" strokeWidth="7" strokeLinecap="round" fill="none" />
    </svg>
  );
}

type Props = {
  score100: number;
  hits: number;
  /** How many signs there are in all: the length of the quiz's marker list. */
  total: number;
  /** null when she came back from the WhatsApp link: the score survives, her taps do not. */
  markers: Marker[] | null;
  /** "book": the calendar. "later": the way back for when she
   *  can start. "plain": the picture only. */
  mode: "book" | "later" | "plain";
  /** The open call times, UTC ISO, earliest first. */
  times: string[];
  /** The calendar holds no free time: one line in place of it. */
  noTimes?: boolean;
  /** The times could not be read: a button to the booking form in place of the calendar. */
  unread?: boolean;
  /** The time she picked, or "". */
  picked: string;
  onPick(iso: string): void;
  /** Every time in `times` has passed since the page was opened. */
  onNoneLeft?(): void;
  /** She said someone at home decides with her: one line above the times. */
  together?: boolean;
  /** Set while she is asked to talk at home first ("book" only): that block
   *  stands in place of the calendar. Called when she asks for the times. */
  talkFirst?: () => void;
  /** Her budget answer, for the message that block opens. Not shown here. */
  range?: string;
  /** One small line under the button. */
  under?: ReactNode;
};

/** A new score is a new picture, from the start. */
export default function ScoreReport(props: Props) {
  return <Scale key={`${props.score100}-${props.hits}`} {...props} />;
}

function Scale({ score100, hits, markers, mode, times, noTimes, unread, picked, onPick, onNoneLeft, together, talkFirst, range, under }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goodRef = useRef<SVGSVGElement>(null);
  const badRef = useRef<SVGSVGElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const callRef = useRef<HTMLDivElement>(null);
  const byArrow = useRef(false);
  const handleRef = useRef<ScaleHandle | null>(null);
  const [pic, setPic] = useState(START);
  // The calendar day she tapped, and how often a tap has asked for the form.
  const [tappedDay, setTappedDay] = useState("");
  const [goes, setGoes] = useState(0);
  // Set when she taps a time that has passed since the page was opened: only
  // later times are shown from then on.
  const [after, setAfter] = useState(0);

  // The signs found, in the order the picture reveals them: last in the list first.
  const found = markers ? markers.filter((m) => m.hit).reverse() : null;
  const signs = found ? found.length : hits;
  const named = found !== null;
  const names = found?.map((m) => SIGN[m.label]?.short ?? m.label);
  const lines = found?.map((m) => SIGN[m.label]?.line ?? WHY[m.label] ?? "");
  const diagnosed = found?.some((m) => m.label === DIAGNOSIS) ?? false;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = startScale(canvas, {
      score: score100,
      signs,
      reduced: reducedMotion(),
      onSign: (sign) => setPic((x) => ({ ...x, sign })),
      onStud: (sign) => setPic((x) => ({ ...x, landed: sign + 1, sel: named ? sign : -1 })),
      onEnd: () => setPic((x) => ({ ...x, ended: true, sel: named && signs > 0 ? 0 : -1 })),
      // The face at the pointer's end grows, the other one fades.
      onFace: (p) => {
        if (goodRef.current) {
          goodRef.current.style.transform = `scale(${1.14 - 0.3 * p})`;
          goodRef.current.style.opacity = String(1 - 0.5 * p);
        }
        if (badRef.current) {
          badRef.current.style.transform = `scale(${0.84 + 0.3 * p})`;
          badRef.current.style.opacity = String(0.5 + 0.5 * p);
        }
      },
      onTapStud: (sign) => {
        if (named) setPic((x) => ({ ...x, sel: sign }));
      },
    });
    handleRef.current = handle;
    return () => {
      handle.stop();
      handleRef.current = null;
      setPic(START);
    };
  }, [score100, signs, named]);

  // The chosen sign: ring its stud and bring its chip to the middle of the row.
  useEffect(() => {
    handleRef.current?.light(pic.sel);
    const rail = railRef.current;
    const chip = rail?.children[pic.sel];
    if (!rail || !chip) return;
    const r = rail.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    rail.scrollTo({
      left: rail.scrollLeft + c.left + c.width / 2 - (r.left + r.width / 2),
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  }, [pic.sel]);

  // The times take the place of "Talk at home first." when she asks for them:
  // the chosen day (or, with none, the booking button) gets the focus, and the
  // page glides until the calendar is at the top.
  const asking = mode === "book" && !!talkFirst;
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) { wasAsking.current = true; return; }
    if (!wasAsking.current) return;
    wasAsking.current = false;
    if (mode !== "book") return;
    const call = callRef.current;
    const first = call?.querySelector<HTMLElement>(".scale-day input:checked") ?? call?.nextElementSibling?.querySelector("a");
    first?.focus({ preventScroll: true });
    call?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  }, [asking, mode]);

  // A tapped time: the page glides to the booking form, which now shows it.
  useEffect(() => {
    if (goes) goToForm();
  }, [goes]);

  const hold = (on: boolean) => {
    if (!pic.ended || !signs || on === (pic.view === "goal")) return;
    handleRef.current?.peek(on);
    setPic((x) => ({ ...x, view: on ? "goal" : "after" }));
  };

  const stillOpen = (iso: string) => Date.parse(iso) > Date.now();
  const pickTime = (iso: string) => {
    if (!stillOpen(iso)) {
      setAfter(Date.now());
      if (!times.some(stillOpen)) onNoneLeft?.();
      return;
    }
    onPick(iso);
    handleRef.current?.booked();
    setPic((x) => ({ ...x, view: "booked" }));
  };

  const weeks = calendarWeeks(times.filter((t) => Date.parse(t) > after));
  const openDays = weeks.flat().filter((d) => d.times.length > 0);
  const day = openDays.find((d) => d.label === tappedDay) ?? openDays.find((d) => d.times.includes(picked)) ?? openDays[0];

  // With no open time left, a time she picked is not hers any more.
  const booked = pic.view === "booked" && !noTimes;
  const count = pic.sign + 1;
  const head =
    pic.view === "goal" ? "This is the goal."
    : booked ? "Your time is picked."
    : pic.ended ? (signs === 0 ? "No signs found." : signs === 1 ? "1 sign slows fat loss." : `${signs} signs slow fat loss.`)
    : pic.sign < 0 ? "Full fat burning."
    : names ? names[pic.sign]
    : `${count} ${count === 1 ? "sign" : "signs"} found.`;
  const sub =
    !pic.ended || !signs || booked ? ""
    : pic.view === "goal" ? "Healthy thyroid. More fat burning."
    : pic.view === "after" && mode !== "plain" ? "The call is where we plan the way there."
    : "Hold the flame to see the goal.";

  return (
    <div className={`scale-screen${pic.ended ? " is-in" : ""}`} data-mode={mode}>
      <h2 className="scale-top">Your thyroid quiz result</h2>

      <div className="scale-stage scale-rise">
        <canvas ref={canvasRef} className="scale-canvas" aria-hidden="true" />
        {signs > 0 && (
          <button
            type="button"
            className="scale-hold"
            aria-label="Hold to see the goal"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              hold(true);
            }}
            onPointerUp={() => hold(false)}
            onPointerCancel={() => hold(false)}
            onLostPointerCapture={() => hold(false)}
            onKeyDown={(e) => {
              if (e.key !== " " && e.key !== "Enter") return;
              e.preventDefault();
              if (!e.repeat) hold(true);
            }}
            onKeyUp={() => hold(false)}
            onBlur={() => hold(false)}
            onContextMenu={(e) => e.preventDefault()}
          />
        )}
      </div>

      <div className="scale-ends scale-rise">
        <div>
          <Face ref={goodRef} className="scale-face scale-face--good" fill="#22c476" mouth="M28 60Q50 84 72 60" />
          <p><b className="scale-good">Healthy thyroid</b>More fat burning</p>
        </div>
        <div>
          <p><b className="scale-bad">{diagnosed ? "Unhealthy thyroid" : "Stuck weight"}</b>Less fat burning</p>
          <Face ref={badRef} className="scale-face scale-face--bad" fill="#ff5a4a" mouth="M30 74Q50 54 70 74" />
        </div>
      </div>

      {/* The quiz's own live region speaks the score once, so this moving copy is silent. */}
      <div className="scale-say scale-rise" aria-hidden="true" data-clarity-mask="true">
        {/* A new key replays the entrance for each new headline. */}
        <p key={`${head}${booked ? picked : ""}`} className="scale-head">{head}</p>
        <p className="scale-sub">{sub}</p>
      </div>
      <p className="sr-only" aria-live="polite">
        {pic.view === "goal" ? "This is the goal. Healthy thyroid. More fat burning." : ""}
      </p>

      {/* Signs and times are radios, drawn as chips. */}
      {names && lines && signs > 0 && (
        <>
          <div ref={railRef} className="scale-signs scale-rise" role="radiogroup" aria-label="Signs found in your answers" data-clarity-mask="true">
            {names.map((name, n) => (
              <label key={name} className={`scale-chip${n < pic.landed ? " is-in" : ""}`}>
                <input
                  type="radio"
                  name="scale-sign"
                  value={n}
                  checked={pic.sel === n}
                  onChange={() => setPic((x) => ({ ...x, sel: n }))}
                  aria-describedby={`scale-line-${n}`}
                />
                <span>{name}</span>
                <span id={`scale-line-${n}`} hidden>{lines[n]}</span>
              </label>
            ))}
          </div>
          <p className="scale-why scale-rise" data-clarity-mask="true">{lines[pic.sel] ?? ""}</p>
        </>
      )}

      {/* His offer video, when the file exists: one closed row between the
          score and the times. Nothing loads or plays until she opens it. */}
      {mode === "book" && OFFER_VIDEO && (
        <details className="scale-video">
          <summary>How the 90 days work</summary>
          <video src={OFFER_VIDEO.src} poster={OFFER_VIDEO.poster} preload="none" controls playsInline />
        </details>
      )}

      {asking && <TalkFirst range={range} onTimes={talkFirst} />}
      {!asking && mode !== "plain" && (
        <>
          <div ref={callRef} className="scale-call">
            <h3>{mode === "book" ? (noTimes ? "New times open soon" : "Pick your call time") : signs > 1 ? "Which one comes first?" : "What should you do next?"}</h3>
            {mode === "later" && <p>I answer that on the call, when you can start within 30 days.</p>}
            {mode === "book" && !noTimes && <p>60 minutes, {CALL_FEE_TEXT}</p>}
            {!noTimes && mode === "book" && together && (
              <p className="scale-together">You decide together. Pick a time when they can join for 15 minutes.</p>
            )}
            {mode === "book" && day && (
              <div className="scale-cal" data-clarity-mask="true">
                <div className="scale-week" aria-hidden="true">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d}>{d}</span>)}
                </div>
                <div className="scale-days" role="radiogroup" aria-label="Days">
                  {weeks.flat().map((d, n) => (
                    <label key={d.label} className="scale-day">
                      <input
                        type="radio"
                        name="scale-day"
                        value={n}
                        aria-label={d.label}
                        disabled={!d.times.length}
                        checked={d === day}
                        onChange={() => setTappedDay(d.label)}
                      />
                      <span>{(n === 0 || d.date === 1) && <small>{d.month}</small>}{d.date}</span>
                    </label>
                  ))}
                </div>
                <div className="scale-times" role="radiogroup" aria-label={`Open call times, ${day.label}`}>
                  {day.times.map((iso, n) => (
                    <label key={iso} className="scale-time">
                      {/* A tap goes to the form. The arrow keys only move the choice; Enter or Space goes. */}
                      <input
                        type="radio"
                        name="scale-time"
                        value={n}
                        checked={picked === iso}
                        onChange={() => pickTime(iso)}
                        onKeyDown={(e) => {
                          byArrow.current = e.key.startsWith("Arrow");
                          if (e.key !== "Enter") return;
                          pickTime(iso);
                          if (stillOpen(iso)) setGoes((x) => x + 1);
                        }}
                        onKeyUp={() => { byArrow.current = false; }}
                        onClick={() => { if (!byArrow.current && stillOpen(iso)) setGoes((x) => x + 1); }}
                      />
                      <span>{timeParts(iso).time}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
          {(mode === "later" || (!noTimes && !day && (unread || after > 0))) && <div className="scale-go">
            {mode === "book" ? (
              <a href="#next-step" className="scale-cta" onClick={(e) => { if (goToForm()) e.preventDefault(); }}>
                <span>Pay {CALL_FEE_TEXT} and pick your time</span>
              </a>
            ) : (
              <a href={NURTURE_MONEY_RETURN_PATH} className="scale-cta scale-cta--quiet">
                <span>Book when I am ready</span>
              </a>
            )}
          </div>}
        </>
      )}

      <div className="scale-foot">
        {mode === "later" && (
          <a
            href={NURTURE_INSTAGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="scale-follow"
            style={{ color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
          >
            Follow @heal_thyroid_with_swapnil on Instagram
          </a>
        )}
        {under}
        <p>From your answers, not a diagnosis. Coaching does not replace your doctor or medicine.</p>
      </div>
    </div>
  );
}

/** Around the booking form: where a tapped time and the score screen's button land.
 *  Drawn only for a booking: a gated woman (lib/decode-gate.ts) sees none.
 *  onReach runs when it has come up to the middle of her screen, or the focus is
 *  in it. Before the times are in, its top already shows at the foot of the screen. */
export function BookingPlace({ onReach, children }: { onReach?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !onReach) return;
    const seen = new IntersectionObserver((all) => { if (all.some((x) => x.isIntersecting)) onReach(); }, { rootMargin: "0px 0px -50% 0px" });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [onReach]);
  return (
    <div ref={ref} onFocus={onReach} id="next-step" tabIndex={-1} role="group" aria-label="Book your call" className="mt-6 text-left" style={{ scrollMarginTop: 12, outline: "none" }}>
      {children}
    </div>
  );
}

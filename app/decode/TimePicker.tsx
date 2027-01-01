import { useEffect, useRef, useState } from "react";
import { calendarWeeks, clockLabel, nearTimeLabel, nearTimes } from "../../lib/free-times";
import { CALL_FEE_TEXT } from "../lib/pricing";
import "./premium/time-picker.css";

/**
 * "Pick a time for the rest of the answer": up to 3 near times as large
 * buttons, and under them "See all times", which opens the month calendar in
 * place. One tap on a time picks it. The look is in premium/time-picker.css.
 *
 * A time that has passed since the page opened is taken away and the next one
 * stands in its place. Her time goes nowhere but to `onPick`.
 */

/** How often the times are checked against the clock. */
const TICK_MS = 10_000;
const clock = () => Date.now();

type Props = {
  /** "none": one line, and nothing to tap. */
  state: "loading" | "open" | "none";
  /** Half the answer to her question stands above. */
  half: boolean;
  /** isSlot() values, earliest first. */
  times: string[];
  /** The time she tapped before, shown as chosen, or "". */
  picked: string;
  /** Someone at home decides with her: one line above the times. */
  together: boolean;
  /** The time she wanted went to someone else. */
  taken: boolean;
  onPick(iso: string): void;
  /** Every time in `times` has passed since the page opened. */
  onNoneLeft(): void;
};

export default function TimePicker({ state, half, times, picked, together, taken, onPick, onNoneLeft }: Props) {
  const [now, setNow] = useState(clock);
  // null until she taps "See all times". The calendar day she tapped, or "".
  const [opened, setOpened] = useState<boolean | null>(null);
  const [tappedDay, setTappedDay] = useState("");

  // A phone stops the timer while the page is in the background, so the clock
  // is also read when she comes back to it.
  useEffect(() => {
    if (state !== "open") return;
    const tick = () => setNow(clock());
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [state]);

  const open = state === "open" ? times.filter((t) => Date.parse(t) > now) : [];
  const gone = state === "open" && !open.length;
  // Said once each time the list runs out.
  const told = useRef(false);
  useEffect(() => {
    if (gone && !told.current) onNoneLeft();
    told.current = gone;
  }, [gone, onNoneLeft]);

  const pick = (iso: string) => {
    const at = clock();
    if (Date.parse(iso) > at) onPick(iso);
    else setNow(at);
  };

  if (state === "none" || gone) {
    return (
      <section id="pick-time" tabIndex={-1} className="tp" aria-labelledby="tp-title">
        <h3 id="tp-title">New times open soon.</h3>
      </section>
    );
  }

  const near = nearTimes(open, now);
  // A picked time that is not one of the three is shown in the calendar.
  const all = opened ?? (open.includes(picked) && !near.includes(picked));
  const weeks = all ? calendarWeeks(open) : [];
  const days = weeks.flat();
  const day =
    days.find((d) => d.label === tappedDay && d.times.length) ??
    days.find((d) => d.times.includes(picked)) ??
    days.find((d) => d.times.length);

  return (
    <section id="pick-time" tabIndex={-1} className="tp" aria-labelledby="tp-title" aria-busy={state === "loading"}>
      <p className="tp-step">Step 2 of 3</p>
      <h3 id="tp-title">{half ? "Pick a time for the rest of the answer" : "Pick your call time"}</h3>
      <p className="tp-what">60 minutes with me on Google Meet. {CALL_FEE_TEXT}.</p>
      {together && <p className="tp-together">Pick a time when they can join for 15 minutes.</p>}
      <p role="status" className="tp-taken">{taken ? "That time was just taken. Pick another time." : ""}</p>

      {state === "loading" ? (
        // The height of three times and the button under them.
        <div className="tp-hold" aria-hidden="true"><span /><span /><span /></div>
      ) : (
        <>
          <div className="tp-near" role="group" aria-labelledby="tp-title" data-clarity-mask="true">
            {near.map((iso) => (
              <button key={iso} type="button" className="tp-time" aria-pressed={iso === picked} onClick={() => pick(iso)}>
                {nearTimeLabel(iso, now)}
              </button>
            ))}
          </div>
          <button type="button" className="tp-all" aria-expanded={all} aria-controls="tp-cal" onClick={() => setOpened(!all)}>
            See all times
          </button>
          <div id="tp-cal" className="tp-cal" hidden={!all} data-clarity-mask="true">
            {day && (
              <>
                <div className="tp-week" aria-hidden="true">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d}>{d}</span>)}
                </div>
                <div className="tp-days" role="group" aria-label="Days">
                  {days.map((d, n) => (
                    <button
                      key={d.label}
                      type="button"
                      className="tp-day"
                      aria-label={d.label}
                      aria-pressed={d === day}
                      disabled={!d.times.length}
                      onClick={() => setTappedDay(d.label)}
                    >
                      {(n === 0 || d.date === 1) && <small>{d.month}</small>}
                      {d.date}
                    </button>
                  ))}
                </div>
                <div className="tp-times" role="group" aria-label={`Open call times, ${day.label}`}>
                  {day.times.map((iso) => (
                    <button key={iso} type="button" className="tp-time" aria-pressed={iso === picked} onClick={() => pick(iso)}>
                      {clockLabel(iso)}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

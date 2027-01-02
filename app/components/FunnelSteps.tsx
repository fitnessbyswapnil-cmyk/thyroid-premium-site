import s from "./FunnelSteps.module.css";

/** What she does, in order: the quiz, the call fee, her time, the call. */
const STEPS = ["Quiz", "Pay", "Time", "Talk"];

/**
 * Where she is: the steps done, the one she is on, and what comes next. On top
 * of /decode/quiz, /session-booked and /booking-confirmed. `at` counts from 1;
 * 4, the call, is what comes once she is booked. For a dark ground.
 */
export default function FunnelSteps({ at }: { at: 1 | 2 | 3 | 4 }) {
  return (
    <ol className={s.steps} aria-label="Steps">
      {STEPS.map((name, n) => {
        const state = n + 1 < at ? "done" : n + 1 === at ? "now" : "next";
        return (
          <li key={name} data-state={state} aria-current={state === "now" ? "step" : undefined}>
            <span className={s.dot} aria-hidden="true">
              {state === "done" ? (
                <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 8.4l3.3 3.3L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              ) : n + 1}
            </span>
            {name}
            {state === "done" && <span className="sr-only">, done</span>}
          </li>
        );
      })}
    </ol>
  );
}

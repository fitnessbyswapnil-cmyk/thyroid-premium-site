import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clockLabel, daysWithTimes, shortTimeLabel } from "../../lib/free-times";
import { openCallTimes, TRY_AGAIN_TEXT } from "../../lib/pay-step";
import { TOGETHER_LINE } from "../../lib/session-booked-view";
import "./time-picker.css";

/**
 * The open call times of /session-booked: the days, the times of the chosen
 * day by the part of the day, her email and the button that books. The page
 * draws the heading above it and sends the booking. The look is in
 * time-picker.css.
 *
 * The first open day is chosen for her, a time never is. A time that passes
 * while the page is open goes away.
 */

/** How often the times are checked against the clock. */
const TICK_MS = 10_000;
/** Back on the page this long after the last read, the list is read again. */
const READ_AGAIN_MS = 60_000;
/** Two rows of four. */
const FIRST_DAYS = 8;
/** The form lib/call-pick.ts readPick() takes. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clock = () => Date.now();

type Props = {
  /** A time that was just taken: left out of the list. "" for none. */
  taken: string;
  /** Her email, held by the page so that it stays when the picker is drawn again. */
  email: string;
  onEmail(email: string): void;
  /** Books the time. false: nothing was booked and she stays here. true: the page shows what comes now. Never rejects. */
  onBook(slot: string, email: string): Promise<boolean>;
  /** The list could not be read and no time is left to show: the page shows Cal.com's calendar. */
  onUnread(): void;
  /** What she gets once her time is booked, in one line under the button. */
  after?: string;
  /** Stands under the picker ("None of these times suit me"). */
  children?: ReactNode;
  /** Stands in place of everything when the list was read and holds no open time. */
  none: ReactNode;
};

export default function TimePicker({ taken, email, onEmail, onBook, onUnread, after, children, none }: Props) {
  const [now, setNow] = useState(clock);
  // The list, and when the last read of it ended. null before the first.
  const [list, setList] = useState<{ times: string[]; at: number } | null>(null);
  // The day she is on, or "" for the first open one, and the time she tapped.
  const [dayKey, setDayKey] = useState("");
  const [tapped, setTapped] = useState("");
  const [more, setMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"" | "email" | "again">("");
  const here = useRef(false);
  const reading = useRef(false);
  const told = useRef(false);
  // The request on its way. One that is not this one any more changes nothing.
  const request = useRef<object | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const ninth = useRef<HTMLButtonElement>(null);

  const open = (list?.times ?? []).filter((t) => t !== taken);
  const days = daysWithTimes(open, now);
  const day = days.find((d) => d.key === dayKey) ?? days[0];
  const chosen = day?.parts.some((p) => p.times.includes(tapped)) ? tapped : "";
  // The last read left no open time, or the times have all passed since.
  const empty = !!list && !daysWithTimes(open, list.at).length;
  const ranOut = !!list && !empty && !days.length;

  const answered = useEffectEvent((times: string[] | null) => {
    reading.current = false;
    // While her time is being booked the list stays as she sees it.
    if (!here.current || request.current) return;
    if (!times && !daysWithTimes(open, clock()).length) {
      if (!told.current) onUnread();
      told.current = true;
      return;
    }
    const at = clock();
    setNow(at);
    setList((was) => ({ times: times ?? was?.times ?? [], at }));
    // A day or a time that left the list is not chosen again if it comes back.
    if (times) {
      const left = daysWithTimes(times.filter((t) => t !== taken), at);
      setDayKey((key) => (left.some((d) => d.key === key) ? key : ""));
      setTapped((t) => (times.includes(t) ? t : ""));
    }
  });
  const read = useEffectEvent(() => {
    if (reading.current || request.current) return;
    reading.current = true;
    void openCallTimes().then((times) => answered(times));
  });

  const look = useEffectEvent(() => {
    if (request.current) return;
    setNow(clock());
  });
  const back = useEffectEvent(() => {
    look();
    if (document.visibilityState !== "hidden" && list && clock() - list.at > READ_AGAIN_MS) read();
  });

  // A phone stops the timer while the page is in the background, so the clock
  // is also read when she comes back to it.
  useEffect(() => {
    here.current = true;
    const timer = setInterval(() => look(), TICK_MS);
    const seen = () => back();
    // Shown again from the browser's own copy of the page: nothing is on its way.
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      request.current = null;
      setSending(false);
      back();
    };
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("pageshow", shown);
    return () => {
      here.current = false;
      request.current = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("pageshow", shown);
    };
  }, []);

  useEffect(() => {
    read();
  }, [taken]);
  useEffect(() => {
    if (ranOut) read();
  }, [ranOut]);
  // "More days" is gone after her tap: the first new day takes the focus.
  useEffect(() => {
    if (more) ninth.current?.focus();
  }, [more]);

  const pickDay = (key: string) => {
    if (key !== day?.key) setTapped("");
    setDayKey(key);
    setError("");
  };
  const pickTime = (iso: string) => {
    const at = clock();
    if (Date.parse(iso) <= at) return setNow(at);
    setDayKey(day.key);
    setTapped(iso);
    setError("");
  };

  const book = async (e: FormEvent) => {
    e.preventDefault();
    if (request.current || !chosen) return;
    const at = clock();
    if (Date.parse(chosen) <= at) return setNow(at);
    const to = email.trim().toLowerCase();
    if (!EMAIL.test(to)) {
      setError("email");
      field.current?.focus();
      return;
    }
    const mine = {};
    request.current = mine;
    setError("");
    setSending(true);
    const done = await onBook(chosen, to);
    if (done || request.current !== mine) return;
    request.current = null;
    setSending(false);
    setError("again");
    setNow(clock());
  };

  if (empty) return none;
  if (!day) {
    return (
      <div className="tp" aria-busy="true">
        <div className="tp-hold" aria-hidden="true">
          <div className="tp-days">{[1, 2, 3, 4].map((n) => <span key={n} />)}</div>
          <div className="tp-times">{[1, 2, 3, 4, 5, 6].map((n) => <span key={n} />)}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="tp">
      <form noValidate onSubmit={book}>
        <p className="tp-step" id="tp-step-day"><span aria-hidden="true">1</span>Pick a day</p>
        <div className="tp-days" role="group" aria-labelledby="tp-step-day" data-clarity-mask="true">
          {(more ? days : days.slice(0, FIRST_DAYS)).map((d, n) => (
            <button
              key={d.key}
              ref={n === FIRST_DAYS ? ninth : undefined}
              type="button"
              className="tp-day"
              aria-pressed={d === day}
              disabled={sending}
              onClick={() => pickDay(d.key)}
            >
              <span>{d.weekday}</span>{" "}
              <b>{d.date}</b>{" "}
              <span>{d.month}</span>
            </button>
          ))}
        </div>
        {!more && days.length > FIRST_DAYS && (
          <button type="button" className="tp-more" disabled={sending} onClick={() => setMore(true)}>More days</button>
        )}

        <p className="tp-step"><span aria-hidden="true">2</span>Pick a time</p>
        <div data-clarity-mask="true">
          {day.parts.map((part) => (
            <div key={part.name} role="group" aria-labelledby={`tp-${part.name}`}>
              <p id={`tp-${part.name}`} className="tp-part">{part.name}</p>
              <div className="tp-times">
                {part.times.map((iso) => (
                  <button
                    key={iso}
                    type="button"
                    className="tp-time"
                    aria-pressed={iso === chosen}
                    disabled={sending}
                    onClick={() => pickTime(iso)}
                  >
                    {clockLabel(iso)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="tp-together">{TOGETHER_LINE}</p>

        <label className="tp-step tp-step--email" htmlFor="tp-email"><span aria-hidden="true">3</span>Email for your Google Meet link</label>
        <input
          ref={field}
          id="tp-email"
          className="tp-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@gmail.com"
          maxLength={200}
          data-clarity-mask="true"
          value={email}
          readOnly={sending}
          aria-invalid={error === "email"}
          aria-describedby={error === "email" ? "tp-error" : undefined}
          onChange={(e) => {
            onEmail(e.target.value);
            setError("");
          }}
        />
        <p id="tp-error" role="status" className="tp-error">
          {error === "email" ? "Please enter a valid email" : error === "again" ? TRY_AGAIN_TEXT : ""}
        </p>

        <button type="submit" className="ap-main" disabled={!chosen} aria-busy={sending} data-clarity-mask="true">
          {sending ? "Booking your time…" : chosen ? `Book ${shortTimeLabel(chosen)}` : "Pick a time"}
        </button>
        <p className="tp-after">You can change your time up to 12 hours before the call.</p>
        {after && <p className="tp-after">{after}</p>}
      </form>
      {children}
    </div>
  );
}

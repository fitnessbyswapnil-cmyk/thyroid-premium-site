"use client";

import { useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode } from "react";
import { indianMobileDigits } from "@/lib/phone-check";
import { Mark, Ruler, Week } from "./drawings";
import { CONSENT, type Answers, type Problem, type Question } from "./quiz";
import { SEND, WEIGHT } from "./words";

type Kind<K extends Question["kind"]> = Extract<Question, { kind: K }>;
export const errorId = (field: string) => `pp-q-err-${field}`;
export const HELP_ID = "pp-q-help";
export const ASK_ID = "pp-q-ask";

const messageFor = (problems: Problem[], field: string) => problems.find((p) => p.field === field)?.message ?? "";

/** The line for a problem. It is always there, so nothing moves when it fills. */
export function ErrorLine({ field, problems }: { field: string; problems: Problem[] }) {
  return (
    <p id={errorId(field)} className="pp-q__err" aria-live="polite">
      {messageFor(problems, field)}
    </p>
  );
}

/** One answer per tap. A tap or Space goes on; the arrow keys only move the choice. */
export function Choice({ q, value, onPick, onChoose }: {
  q: Kind<"choice">;
  value?: string;
  onPick: (option: string) => void;
  onChoose: (option: string) => void;
}) {
  const byArrow = useRef(false);
  return (
    <div
      className="pp-q__rows"
      onKeyDown={(e) => { byArrow.current = e.key.startsWith("Arrow"); }}
      onPointerDown={() => { byArrow.current = false; }}
    >
      {q.options.map((option) => (
        <label key={option} className="pp-q__row">
          <input
            type="radio"
            name={q.id}
            value={option}
            checked={value === option}
            onChange={() => onPick(option)}
            onClick={() => { if (!byArrow.current) onChoose(option); }}
          />
          <span className="pp-q__fill" aria-hidden="true" />
          <span className="pp-q__text">{option}</span>
          {q.id === "days" ? <Week days={parseInt(option, 10)} /> : null}
          <Mark />
        </label>
      ))}
    </div>
  );
}

/** Several answers; the "none" answer stands alone. */
export function Multi({ q, options, value = [], onChange }: { q: Kind<"multi">; options: readonly string[]; value?: string[]; onChange: (v: string[]) => void }) {
  const toggle = (option: string) => {
    if (value.includes(option)) onChange(value.filter((v) => v !== option));
    else onChange(option === q.none ? [option] : [...value.filter((v) => v !== q.none), option]);
  };
  return (
    <div className="pp-q__rows">
      {options.map((option) => (
        <label key={option} className="pp-q__row">
          <input type="checkbox" name={q.id} value={option} checked={value.includes(option)} onChange={() => toggle(option)} />
          <span className="pp-q__fill" aria-hidden="true" />
          <span className="pp-q__text">{option}</span>
          <Mark square />
        </label>
      ))}
    </div>
  );
}

const whole = (s: string) => s.replace(/\D/g, "").slice(0, 3);
/** Digits with one point and one place after it: "72,5" becomes "72.5". */
const decimal = (s: string) => {
  const [a, ...rest] = s.replace(/,/g, ".").replace(/[^\d.]/g, "").split(".");
  return rest.length ? `${a.slice(0, 3)}.${rest.join("").slice(0, 1)}` : a.slice(0, 3);
};
/** A number filled in by the phone may carry +91, which already stands before the field, or start with a 0. */
const withoutCode = (s: string) => {
  const d = s.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) return d.slice(1);
  return d.length === 12 ? indianMobileDigits(s) : s;
};
const toNumber = (s: string) => (/\d/.test(s) ? Number(s) : undefined);

type BoxProps = InputHTMLAttributes<HTMLInputElement> & { unit: string; box?: React.Ref<HTMLInputElement> };
/** A large number with its unit. A tap anywhere on the box opens the keyboard. */
function NumberBox({ unit, box, ...input }: BoxProps) {
  return (
    <label className="pp-q__box">
      <input ref={box} type="text" autoComplete="off" enterKeyHint="next" {...input} />
      <span aria-hidden="true">{unit}</span>
    </label>
  );
}

/** The part of the scale the weight bar covers. Any other weight can be typed. */
const BAR = { min: 40, max: 140, rest: 70 };
const MARKS = [40, 60, 80, 100, 120, 140];

/** The bar rests in place with no answer until the visitor moves it, taps it, or uses a step button. */
function WeightBar({ q, value, onPick }: { q: Kind<"number">; value?: number; onPick: (kg: number) => void }) {
  const at = Math.min(BAR.max, Math.max(BAR.min, value ?? BAR.rest));
  const step = (by: number) => onPick(Math.min(q.max, Math.max(q.min, Math.round((value ?? BAR.rest) + by))));
  return (
    <div className="pp-q__slide" data-on={value !== undefined} style={{ "--at": (at - BAR.min) / (BAR.max - BAR.min) } as CSSProperties}>
      <button type="button" className="pp-q__step" aria-label={WEIGHT.less} onClick={() => step(-1)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12" /></svg>
      </button>
      <div className="pp-q__rail">
        <input
          type="range"
          min={BAR.min}
          max={BAR.max}
          step={1}
          value={at}
          aria-label={WEIGHT.bar}
          aria-valuetext={value === undefined ? WEIGHT.none : `${value} ${q.unit}`}
          onChange={(e) => onPick(Number(e.target.value))}
          onClick={(e) => { if (value === undefined) onPick(Number(e.currentTarget.value)); }}
        />
        <div className="pp-q__marks" aria-hidden="true">
          {MARKS.map((kg) => <span key={kg}>{kg}</span>)}
        </div>
      </div>
      <button type="button" className="pp-q__step" aria-label={WEIGHT.more} onClick={() => step(1)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M10 4v12" /></svg>
      </button>
    </div>
  );
}

export function NumberField({ q, value, problems, onChange }: {
  q: Kind<"number">;
  value?: number;
  problems: Problem[];
  onChange: (v: number | undefined) => void;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const kilos = q.id === "weight";
  return (
    <div className={kilos ? "pp-q__scale" : "pp-q__one"}>
      <NumberBox
        unit={q.unit}
        name={q.id}
        value={text}
        inputMode={kilos ? "decimal" : "numeric"}
        aria-labelledby={ASK_ID}
        aria-describedby={errorId(q.id)}
        aria-invalid={problems.length > 0}
        onChange={(e) => {
          const next = (kilos ? decimal : whole)(e.target.value);
          setText(next);
          onChange(toNumber(next));
        }}
      />
      {kilos ? (
        <WeightBar
          q={q}
          value={value}
          onPick={(kg) => {
            setText(String(kg));
            onChange(kg);
          }}
        />
      ) : null}
    </div>
  );
}

const CM = 2.54;
const inches = (cm: number) => Math.round(cm / CM);

export function HeightField({ q, value, problems, onChange, onUnit }: {
  q: Kind<"height">;
  value?: number;
  problems: Problem[];
  onChange: (cm: number | undefined) => void;
  /** Told when the unit changes, so an old problem is not left standing. */
  onUnit: (metric: boolean) => void;
}) {
  const start = value === undefined ? null : inches(value);
  const [metric, setMetric] = useState(false);
  const [ft, setFt] = useState(start === null ? "" : String(Math.floor(start / 12)));
  const [inch, setInch] = useState(start === null ? "" : String(start % 12));
  const [cm, setCm] = useState(value === undefined ? "" : String(value));
  const inchBox = useRef<HTMLInputElement>(null);

  const fromFeet = (f: string, i: string) => {
    const ok = f !== "" && i !== "" && Number(i) < 12;
    const total = ok ? Math.round((Number(f) * 12 + Number(i)) * CM) : undefined;
    onChange(total);
    setCm(total === undefined ? "" : String(total));
  };
  const swap = () => {
    if (!metric && value !== undefined) setCm(String(value));
    if (metric) {
      setFt(value === undefined ? "" : String(Math.floor(inches(value) / 12)));
      setInch(value === undefined ? "" : String(inches(value) % 12));
    }
    setMetric(!metric);
    onUnit(!metric);
  };
  const common = { "aria-describedby": errorId(q.id), "aria-invalid": problems.length > 0, inputMode: "numeric" as const };

  return (
    <div className="pp-q__height">
      <div className="pp-q__measure">
        {metric ? (
          <NumberBox
            {...common}
            key="cm"
            unit="cm"
            name="cm"
            aria-label="Height in centimetres"
            value={cm}
            onChange={(e) => {
              const next = whole(e.target.value);
              setCm(next);
              onChange(toNumber(next));
            }}
          />
        ) : (
          <>
            <NumberBox
              {...common}
              key="ft"
              unit="ft"
              name="feet"
              aria-label="Feet"
              value={ft}
              onChange={(e) => {
                const next = e.target.value.replace(/\D/g, "").slice(-1);
                setFt(next);
                fromFeet(next, inch);
                if (next) inchBox.current?.focus();
              }}
            />
            <NumberBox
              {...common}
              key="in"
              box={inchBox}
              unit="in"
              name="inches"
              aria-label="Inches"
              value={inch}
              onChange={(e) => {
                const next = whole(e.target.value).slice(0, 2);
                setInch(next);
                fromFeet(ft, next);
              }}
            />
          </>
        )}
        <button type="button" className="pp-q__link pp-q__unit" onClick={swap}>
          {metric ? "Use feet and inches" : "Use centimetres"}
        </button>
      </div>
      <Ruler cm={value} metric={metric} />
    </div>
  );
}

type LineProps = InputHTMLAttributes<HTMLInputElement> & {
  field: string;
  label?: string;
  before?: ReactNode;
  problems: Problem[];
};
/** One line of typing with its label and its problem. */
export function LineField({ field, label, before, problems, ...input }: LineProps) {
  const id = `pp-q-${field}`;
  return (
    <div className="pp-q__line">
      {label ? <label htmlFor={id}>{label}</label> : null}
      <div className="pp-q__type">
        {before}
        <input
          id={id}
          name={field}
          aria-describedby={errorId(field)}
          aria-invalid={messageFor(problems, field) !== ""}
          {...input}
        />
      </div>
      <ErrorLine field={field} problems={problems} />
    </div>
  );
}

export function ContactFields({ answers, problems, onChange }: {
  answers: Answers;
  problems: Problem[];
  onChange: (change: Partial<Answers>) => void;
}) {
  return (
    <div className="pp-q__contact">
      <LineField
        field="name"
        label="Your name"
        problems={problems}
        type="text"
        autoComplete="name"
        autoCapitalize="words"
        maxLength={80}
        enterKeyHint="next"
        value={answers.name ?? ""}
        onChange={(e) => onChange({ name: e.target.value })}
      />
      <LineField
        field="phone"
        label="WhatsApp number"
        before={<span className="pp-q__code">+91</span>}
        problems={problems}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        maxLength={20}
        enterKeyHint="next"
        value={answers.phone ?? ""}
        onChange={(e) => onChange({ phone: withoutCode(e.target.value) })}
      />
      <LineField
        field="email"
        label="Email"
        problems={problems}
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={120}
        enterKeyHint="go"
        value={answers.email ?? ""}
        onChange={(e) => onChange({ email: e.target.value })}
      />
      <div className="pp-q__agree">
        <label>
          <input
            type="checkbox"
            name="consent"
            checked={answers.consent === true}
            aria-describedby={errorId("consent")}
            aria-invalid={messageFor(problems, "consent") !== ""}
            onChange={(e) => onChange({ consent: e.target.checked })}
          />
          <Mark square />
          <span>{CONSENT.text}</span>
        </label>
        <a className="pp-q__link pp-q__reach" href="/privacy" target="_blank" rel="noopener">
          {SEND.privacy}
        </a>
        <ErrorLine field="consent" problems={problems} />
      </div>
    </div>
  );
}

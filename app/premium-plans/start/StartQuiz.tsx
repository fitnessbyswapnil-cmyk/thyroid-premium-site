"use client";

/**
 * The questions between a plan button and the payment: one per screen, then
 * the pay screen. Answers stay in this tab (saved.ts) and are sent once, from
 * the last question. The payment page opens only from its own button.
 *
 * `step` is a question's place in QUESTIONS; PAY_STEP is the pay screen. Each
 * step forward adds one browser history entry, so the phone's Back button goes
 * to the question before.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { TurnstileBox, loadTurnstile, postWithBotCheck, useTurnstile } from "@/app/components/TurnstileWidget";
import { indianMobileDigits } from "@/lib/phone-check";
import { PLANS, QUESTION_LINK, type Plan, type PlanId } from "../plans";
import { ASK_ID, Choice, ContactFields, ErrorLine, HELP_ID, HeightField, LineField, Multi, NumberField, errorId } from "./fields";
import { CONSENT, QUESTIONS, healthOptions, problemsIn, stopReason, type Answers, type Problem, type Question } from "./quiz";
import { clearDone, isDone, newId, readSaved, setDone, writeSaved } from "./saved";
import { Heading, PayScreen, Prices, StopScreen } from "./screens";
import { FAILED, NAV, SEND } from "./words";

const LAST = QUESTIONS.length - 1;
const PAY_STEP = QUESTIONS.length;
const AGE = QUESTIONS.findIndex((q) => q.id === "age");
const HEALTH = QUESTIONS.findIndex((q) => q.id === "health");

/** How long a chosen row is seen before the screen moves, and how long the old screen takes to leave. */
const SEEN_MS = 300;
const LEAVE_MS = 170;
/** After this long with no answer from the server, the page says the save failed. */
const NO_ANSWER_MS = 45_000;

type Dir = "none" | "next" | "back";
type Send = "idle" | "busy" | "failed";

const never = () => () => {};
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The first question still open, or the last one when all are answered. */
const firstOpen = (a: Answers) => {
  const i = QUESTIONS.findIndex((q) => problemsIn(q, a).length > 0);
  return i < 0 ? LAST : i;
};

/** The reason that stands in the way once its question is behind the visitor. */
const stopAt = (step: number, a: Answers) => {
  const reason = stopReason(a);
  return (reason === "under18" && step > AGE) || (reason === "doctor" && step > HEALTH) ? reason : null;
};

/** The static page shows question 1; once the page is live, the answers kept in this tab are read. */
export default function StartQuiz({ planId }: { planId: PlanId }) {
  const live = useSyncExternalStore(never, () => true, () => false);
  const plan = PLANS.find((p) => p.id === planId) ?? PLANS[0];
  return <Quiz key={live ? "live" : "static"} plan={plan} live={live} />;
}

function opening(plan: Plan, live: boolean) {
  const kept = live ? readSaved() : null;
  const answers: Answers = kept?.answers ?? {};
  if (live && isDone(plan.id)) return { answers, step: PAY_STEP, saved: true, skipped: false, kept };
  // On the pay screen without a save. The other plan opens on the last question instead.
  const skipped = kept?.step === PAY_STEP && kept.idPlan === plan.id;
  return { answers, step: skipped ? PAY_STEP : Math.min(kept?.step ?? 0, firstOpen(answers)), saved: false, skipped, kept };
}

function Quiz({ plan, live }: { plan: Plan; live: boolean }) {
  const [start] = useState(() => opening(plan, live));
  const [answers, setAnswers] = useState<Answers>(start.answers);
  const [step, setStep] = useState(start.step);
  const [saved, setSaved] = useState(start.saved);
  const [skipped, setSkipped] = useState(start.skipped);
  const [dir, setDir] = useState<Dir>("none");
  const [leaving, setLeaving] = useState<Dir>("none");
  const [picked, setPicked] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [metric, setMetric] = useState(false);
  const [send, setSend] = useState<Send>("idle");

  const bot = useTurnstile("plan_start");
  const head = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const moveFocus = useRef(false);
  const sending = useRef(false);
  /** Counts the moves, so an answer that comes after the visitor left the screen does not pull them back. */
  const moves = useRef(0);
  /** The server named one answer to correct: Next then returns to the last question. */
  const fixing = useRef(false);
  const id = useRef<{ id: string; plan: PlanId } | null>(
    start.kept?.id && start.kept.idPlan ? { id: start.kept.id, plan: start.kept.idPlan } : null,
  );

  const q: Question | undefined = QUESTIONS[step];
  const stop = stopAt(step, answers);
  const failed = send === "failed" && step === LAST;

  const keep = (a: Answers, at: number) => writeSaved({ answers: a, step: at, id: id.current?.id, idPlan: id.current?.plan });

  /* ── Moving between screens ─────────────────────────────────────────── */

  const show = (to: number, way: Dir, a: Answers = answers) => {
    clearTimeout(timer.current);
    moves.current += 1;
    const swap = () => {
      moveFocus.current = true;
      setStep(to);
      setDir(way);
      setLeaving("none");
      setPicked(false);
      setProblems([]);
      setMetric(false);
      if (!sending.current) setSend("idle");
      if (!isDone(plan.id)) keep(a, to);
    };
    if (still()) swap();
    else {
      setLeaving(way);
      timer.current = setTimeout(swap, LEAVE_MS);
    }
  };

  const depth = (): number => (typeof window.history.state?.ppDepth === "number" ? window.history.state.ppDepth : 0);
  const forward = (to: number, a?: Answers) => {
    window.history.pushState({ ...window.history.state, ppStep: to, ppDepth: depth() + 1 }, "");
    show(to, "next", a);
  };
  const back = () => {
    fixing.current = false;
    if (depth() > 0) return window.history.back();
    const to = Math.max(0, Math.min(step, PAY_STEP) - 1);
    window.history.replaceState({ ...window.history.state, ppStep: to }, "");
    show(to, "back");
  };

  const onPop = useEffectEvent((e: PopStateEvent) => {
    const asked: unknown = e.state?.ppStep;
    if (typeof asked !== "number") return;
    fixing.current = false;
    const open = firstOpen(answers);
    // The answers are gone from this page: leave it for the plans.
    if (asked > 0 && asked < PAY_STEP && open === 0) return window.history.go(-(depth() + 1));
    const to = asked === PAY_STEP && (saved || skipped) ? PAY_STEP : Math.min(asked, open);
    if (to !== step || leaving !== "none") show(to, to < step ? "back" : "next");
  });

  const onOpen = useEffectEvent(() => {
    if (live) window.history.replaceState({ ...window.history.state, ppStep: step, ppDepth: depth() }, "");
  });
  useEffect(() => {
    onOpen();
    void loadTurnstile();
    const pop = (e: PopStateEvent) => onPop(e);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
      clearTimeout(timer.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    window.scrollTo({ top: 0, behavior: "instant" });
    head.current?.focus({ preventScroll: true });
  }, [step, stop, failed]);

  // The first field with a problem takes the focus.
  useLayoutEffect(() => {
    if (problems.length) form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-problem="true"] input')?.focus();
  }, [problems]);

  // A phone keyboard covers the foot of the page: lift Next above it, never pushing the field off the top.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const lift = () => {
      const field = document.activeElement;
      const next = form.current?.querySelector("[data-next]");
      if (!next || !(field instanceof HTMLInputElement) || !form.current?.contains(field)) return;
      // These open no keyboard, and a scroll while the finger is down would lose the tap.
      if (field.type === "checkbox" || field.type === "radio") return;
      const hidden = next.getBoundingClientRect().bottom + 12 - (view.offsetTop + view.height);
      const room = field.getBoundingClientRect().top - view.offsetTop - 56;
      const by = Math.min(hidden, room);
      if (by > 0) window.scrollBy({ top: by, behavior: "instant" });
    };
    view.addEventListener("resize", lift);
    document.addEventListener("focusin", lift);
    return () => {
      view.removeEventListener("resize", lift);
      document.removeEventListener("focusin", lift);
    };
  }, []);

  /* ── Answering ──────────────────────────────────────────────────────── */

  const change = (part: Partial<Answers>) => {
    const next = { ...answers, ...part };
    if (part.sex && next.health) next.health = next.health.filter((h) => healthOptions(part.sex).includes(h));
    setAnswers(next);
    setProblems((list) => list.filter((p) => !(p.field in part)));
    // Changed after they were sent: these are new answers, to be sent again. The consent tick is not an answer.
    if (Object.entries(part).some(([k, v]) => k !== "consent" && answers[k as keyof Answers] !== v)) {
      setSaved(false);
      clearDone();
    }
    keep(next, step);
    return next;
  };

  const next = (a: Answers) => {
    if (!q || leaving !== "none") return;
    const found = problemsIn(q, a).map((p) =>
      q.kind === "height" && metric ? { ...p, message: `Enter a number from ${q.min} to ${q.max}.` } : p,
    );
    if (found.length) {
      setPicked(false);
      return setProblems(found);
    }
    if (step === LAST) return void submit(a);
    const to = fixing.current ? LAST : step + 1;
    fixing.current = false;
    forward(to, a);
  };

  const choose = (option: string) => {
    if (!q || picked || leaving !== "none") return;
    const a = change({ [q.id]: option });
    setPicked(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => next(a), SEEN_MS);
  };

  /* ── Sending ────────────────────────────────────────────────────────── */

  const submit = async (a: Answers) => {
    if (sending.current) return;
    if (saved) return forward(PAY_STEP);
    sending.current = true;
    setSend("busy");
    if (id.current?.plan !== plan.id) id.current = { id: newId(), plan: plan.id };
    keep(a, step);
    const at = moves.current;
    const body = {
      id: id.current.id,
      plan: plan.id,
      answers: { ...a, name: a.name?.trim(), phone: indianMobileDigits(a.phone), email: a.email?.trim(), avoid: a.avoid?.trim() || undefined },
      consentVersion: CONSENT.version,
    };
    let status = 0;
    let reply: { ok?: boolean; error?: string; field?: string } | null = null;
    try {
      const res = await Promise.race([
        postWithBotCheck(bot, "/api/premium-plans/start", body),
        new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer")), NO_ANSWER_MS)),
      ]);
      status = res.status;
      reply = await res.json();
    } catch { /* no answer, or one that cannot be read: the save failed */ }
    sending.current = false;
    if (moves.current !== at) return setSend("idle");

    if (status === 200 && reply?.ok === true) {
      id.current = null;
      keep(a, PAY_STEP);
      setDone(plan.id);
      setSaved(true);
      setSkipped(false);
      return forward(PAY_STEP, a);
    }
    if (status === 400 && reply?.error === "invalid" && reply.field) {
      const { field } = reply;
      const to = QUESTIONS.findIndex((x) => x.id === field);
      const problem = { field, message: SEND.check } as Problem;
      if (to >= 0 && to < LAST) {
        fixing.current = true;
        forward(to, a);
        setTimeout(() => setProblems([problem]), still() ? 0 : LEAVE_MS + 20);
        return;
      }
      if (["name", "phone", "email", "consent"].includes(field)) {
        setSend("idle");
        return setProblems([problem]);
      }
    }
    moveFocus.current = true;
    setSend("failed");
  };

  const skip = () => {
    setSkipped(true);
    forward(PAY_STEP);
  };

  const again = () => {
    clearDone();
    setSaved(false);
    setAnswers({});
    window.history.replaceState({ ...window.history.state, ppStep: 0 }, "");
    show(0, "back", {});
  };

  /* ── The screens ────────────────────────────────────────────────────── */

  const busy = send === "busy";
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!picked) next(answers);
  };

  const field = (question: Question) => {
    switch (question.kind) {
      case "choice":
        return (
          <Choice
            q={question}
            value={answers[question.id as "goal"]}
            onPick={(o) => change({ [question.id]: o })}
            onChoose={choose}
          />
        );
      case "multi":
        return <Multi q={question} options={healthOptions(answers.sex)} value={answers.health} onChange={(health) => change({ health })} />;
      case "number":
        return (
          <NumberField
            q={question}
            value={answers[question.id as "age"]}
            problems={problems}
            onChange={(n) => change({ [question.id]: n })}
          />
        );
      case "height":
        return (
          <HeightField
            q={question}
            value={answers.height}
            problems={problems}
            onChange={(height) => change({ height })}
            onUnit={(m) => { setMetric(m); setProblems([]); }}
          />
        );
      case "text":
        return (
          <LineField
            field={question.id}
            problems={problems}
            type="text"
            aria-labelledby={ASK_ID}
            aria-describedby={`${HELP_ID} ${errorId(question.id)}`}
            autoComplete="off"
            enterKeyHint="next"
            maxLength={question.max}
            placeholder={question.placeholder}
            value={answers.avoid ?? ""}
            onChange={(e) => change({ avoid: e.target.value })}
          />
        );
      case "contact":
        return <ContactFields answers={answers} problems={problems} onChange={change} />;
    }
  };

  const screen = () => {
    if (stop) return <StopScreen reason={stop} head={head} onFix={back} />;
    if (!q) {
      return <PayScreen plan={plan} answers={answers} saved={saved} head={head} onAgain={saved ? again : undefined} />;
    }
    // Rows and pairs of fields are one group named by the question; a single field is named by it directly.
    const group = q.kind !== "number" && q.kind !== "text";
    const Group = group ? "fieldset" : "div";
    const Name = group ? "legend" : "div";
    const last = step === LAST;
    const own = q.kind === "text" || q.kind === "contact";
    const answered = q.kind !== "choice" || answers[q.id as "goal"] !== undefined;
    return (
      <form ref={form} onSubmit={onSubmit} noValidate aria-busy={busy}>
        {failed ? (
          <div className="pp-q__failed">
            <Heading head={head}>{FAILED.title}</Heading>
            <p className="pp-q__help">{FAILED.text}</p>
          </div>
        ) : (
          <Group
            className="pp-q__group"
            data-problem={!own && problems.length > 0}
            aria-describedby={group ? [q.help && HELP_ID, !own && errorId(q.id)].filter(Boolean).join(" ") || undefined : undefined}
          >
            <Name className="pp-q__legend">
              <Heading head={head} id={ASK_ID}>{q.ask}</Heading>
            </Name>
            {q.help ? <p id={HELP_ID} className="pp-q__help">{q.help}</p> : null}
            <div className="pp-q__field" data-kind={q.kind}>{field(q)}</div>
            {own ? null : <ErrorLine field={q.id} problems={problems} />}
          </Group>
        )}
        {last ? <TurnstileBox bot={bot} hint={SEND.bot} /> : null}
        {answered && !picked ? (
          <button type="submit" data-next className="cta-button cta-pill pp-q__go" aria-disabled={busy}>
            {busy ? (
              <>
                <span className="pp-q__spin" aria-hidden="true" />
                {SEND.busy}
              </>
            ) : failed ? FAILED.again : last ? SEND.button : NAV.next}
          </button>
        ) : null}
        {failed ? (
          <>
            <button type="button" className="cta-button cta-pill pp-q__quiet" onClick={skip}>
              {FAILED.pay}
            </button>
            <p className="pp-q__small pp-q__mid">
              <a className="pp-q__link" href={QUESTION_LINK} target="_blank" rel="noopener">
                {FAILED.chat}
              </a>
            </p>
          </>
        ) : null}
      </form>
    );
  };

  const count = Math.min(step + 1, QUESTIONS.length);
  return (
    <div className="pp-q__app" data-clarity-mask="true">
      <header className="pp-q__bar">
        <p>
          <span className="pp-q__plan">{plan.name}</span>
          <span className="pp-q__cost">
            <Prices plan={plan} />
          </span>
        </p>
        <a className="pp-q__link" href="/premium-plans#plans">
          {NAV.change}
        </a>
      </header>

      <div className="pp-q__col">
        <div className="pp-q__progress">
          {step === 0 ? (
            <a className="pp-q__back" href="/premium-plans#plans" aria-label={NAV.back}>
              <BackArrow />
            </a>
          ) : (
            <button type="button" className="pp-q__back" onClick={back} aria-label={NAV.back}>
              <BackArrow />
            </button>
          )}
          <span className="pp-q__track" aria-hidden="true">
            <span style={{ transform: `scaleX(${count / QUESTIONS.length})` }} />
          </span>
          {q && !stop ? (
            <p className="pp-q__count">
              <span className="pp-sr">Question </span>
              {count} of {QUESTIONS.length}
            </p>
          ) : null}
        </div>

        <div className="pp-q__stage" data-in={dir} data-out={leaving} key={stop ?? step}>
          {screen()}
        </div>
      </div>
    </div>
  );
}

function BackArrow() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">
      <path d="M12.5 4L6.5 10l6 6" />
    </svg>
  );
}

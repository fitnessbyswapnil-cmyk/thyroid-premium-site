"use client";

import { useRef, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { clearFirstAnswer, firstAnswerStore, writeFirstAnswer } from "@/lib/first-answer";

/**
 * The one-tap start's form (QZ-07). /decode renders the question and its
 * option buttons inside it, as before; this only decides how her tap travels.
 *
 * With script: the tapped option is written to this tab's sessionStorage
 * (lib/first-answer) and the quiz opens at /decode/quiz with a bare address.
 * The quiz reads it back and records it exactly like a tap inside the quiz.
 *
 * Without script, or before this has loaded: the same markup is a plain GET
 * form, which the quiz still accepts.
 *
 * It renders the <form> itself, with the class it is given, so the page's
 * layout rules (.one-tap-form as a direct child of the hero) still apply.
 */
export default function OneTapForm({
  questionId,
  className,
  children,
}: {
  /** The id of the quiz's first question (FIRST_QUESTION.id). */
  questionId: string;
  className?: string;
  children: ReactNode;
}) {
  // The option she tapped. Older in-app browsers do not report the submitting
  // button on the submit event, so the click is remembered as well.
  const tapped = useRef("");

  function onClick(e: MouseEvent<HTMLFormElement>) {
    const button = (e.target as HTMLElement | null)?.closest?.("button");
    if (button && button.name === questionId) tapped.current = button.value;
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const value = (submitter && submitter.name === questionId ? submitter.value : "") || tapped.current;
    e.preventDefault();
    const store = firstAnswerStore();
    // Nothing to store (or storage refused): an earlier tap must not stand in
    // for this one. She then starts at question 1.
    if (!writeFirstAnswer(store, { id: questionId, value })) clearFirstAnswer(store);
    // A full page load on purpose, as the plain form made: the quiz page's
    // PageView is counted once per document.
    window.location.href = "/decode/quiz";
  }

  return (
    <form action="/decode/quiz" method="get" className={className} onClick={onClick} onSubmit={onSubmit}>
      {children}
    </form>
  );
}

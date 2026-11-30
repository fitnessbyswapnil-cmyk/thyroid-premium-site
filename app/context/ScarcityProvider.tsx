"use client";

import {
  createContext,
  useCallback,
  useContext,
  type ReactNode,
} from "react";

type ScarcityContextValue = {
  scarcityLine: string;
  scarcityShort: string;
  goToCta: (location?: string) => void;
};

const ScarcityContext = createContext<ScarcityContextValue | null>(null);

// Honest, static scarcity — no timer / scroll-based decrementing counter.
// Reflects a genuinely limited weekly intake without faking a live count.
const SCARCITY_LINE = "Only a few sessions open this week";
const SCARCITY_SHORT = "Limited weekly intake";

// Every CTA on the homepage goes to /decode/quiz (goToCta below). The
// consultation is FREE: quiz → score → book a slot on the Cal.com embed at
// /session-booked. There is no payment step anywhere in it. The pay-at-end
// order (/book-session, then a Rs 299 /confirm-session) and pay-first
// /schedule it replaced are retired; /book-session, /confirm-session and
// /schedule now redirect to /decode (next.config.ts).
//
// CONSULTATION_FORM_URL is the old Rs 299 hosted Cashfree form. Its only
// remaining reference is ScheduleClient's paid-path fallback, which the free
// booking never reaches; it goes with the rest of the Rs 299 code.
export const CONSULTATION_FORM_URL =
  "https://payments.cashfree.com/forms?code=thyroid-session";

export function ScarcityProvider({ children }: { children: ReactNode }) {
  const goToCta = useCallback(() => {
    // Every CTA on the landing page enters the free funnel at the quiz, which
    // is the only qualifier now that the Cal.com booking form has no questions.
    window.location.href = "/decode/quiz";
  }, []);

  const value: ScarcityContextValue = {
    scarcityLine: SCARCITY_LINE,
    scarcityShort: SCARCITY_SHORT,
    goToCta,
  };

  return (
    <ScarcityContext.Provider value={value}>
      {children}
    </ScarcityContext.Provider>
  );
}

export function useScarcity() {
  const ctx = useContext(ScarcityContext);
  if (!ctx) {
    throw new Error("useScarcity must be used within ScarcityProvider");
  }
  return ctx;
}

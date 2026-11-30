"use client";

import {
  createContext,
  useCallback,
  useContext,
  type ReactNode,
} from "react";

type ScarcityContextValue = {
  goToCta: (location?: string) => void;
};

const ScarcityContext = createContext<ScarcityContextValue | null>(null);

// Every CTA on the site goes to the free /decode/quiz. The 60-minute
// consultation is free (D1 in audit/intended-flow.md): the quiz asks her
// questions, then the free booking card on the result screen opens the
// calendar. There is no payment step anywhere in front of the call.
//
// Until 30-Nov-2026 this file also exported the hosted Rs 299 Cashfree form as
// a last-resort payment fallback, described the old pay-at-end funnel, and
// carried two static scarcity lines. The fallback's only user (the paid leg of
// ScheduleClient) is gone, and nothing read the scarcity lines, so all three
// are removed. The provider keeps its name so no import has to change.
export function ScarcityProvider({ children }: { children: ReactNode }) {
  const goToCta = useCallback(() => {
    window.location.href = "/decode/quiz";
  }, []);

  const value: ScarcityContextValue = {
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

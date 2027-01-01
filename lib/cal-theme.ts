/**
 * lib/cal-theme.ts
 *
 * The look of Cal.com's own calendar on /session-booked, the only page that
 * embeds it: the black, gold and cream of that page (app/components/after-pay.css).
 *
 * Cal.com exposes its design tokens to the embed as CSS variables via
 * `cssVarsPerTheme`. cal-brand drives what she presses: the chosen day, the
 * chosen time and the confirm button, in gold with dark words.
 *
 * The same values are passed for light AND dark, so the calendar looks the same
 * whatever her phone is set to.
 */

const VARS: Record<string, string> = {
  // What she presses.
  "cal-brand": "#dfc28a",
  "cal-brand-emphasis": "#cfae6f",
  "cal-brand-text": "#0b0b0c",

  // Surfaces.
  "cal-bg": "#171614",
  "cal-bg-subtle": "#1f1d1a",
  "cal-bg-muted": "#1f1d1a",
  "cal-bg-emphasis": "#2b2925",
  "cal-bg-inverted": "#f7f3ea",

  // Words.
  "cal-text-emphasis": "#f7f3ea",
  "cal-text": "#f7f3ea",
  "cal-text-subtle": "#b5aea1",
  "cal-text-muted": "#b5aea1",
  "cal-text-inverted": "#0b0b0c",

  // Lines.
  "cal-border": "#3a3731",
  "cal-border-subtle": "#3a3731",
  "cal-border-emphasis": "#3a3731",
  "cal-border-muted": "#3a3731",
  "cal-border-booker": "#3a3731",
};

/** Passed to cal("ui", …). */
export const CAL_UI_CONFIG = {
  theme: "dark" as const,
  layout: "month_view" as const,
  hideEventTypeDetails: false,
  cssVarsPerTheme: { light: VARS, dark: VARS },
};

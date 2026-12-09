/**
 * app/admin/tokens.ts — the design system for the operations desk.
 *
 * The desk wears the /decode landing page's world: a cream ground, white cards
 * lifted by a soft wine-tinted shadow, wine-black ink, the /decode red for the
 * one thing to do now, green for a win, and the yellow highlighter marker under
 * the number that matters. Dark is the /decode night: deep wine with cream ink.
 *
 * What each colour means, and nothing else:
 *
 *  - action / onAction: the primary button, the thing to do next. Red.
 *  - teal (kept as the key name the components already read): progress and
 *    links. In this world it is wine, and the four tealFill steps are its
 *    ordinal ramp, lightest = earliest stage, darkest = furthest along.
 *  - clay / clayTint: "should have happened and didn't". The same red family
 *    as action, because both mean "this needs you".
 *  - won: a programme sale, the only coloured outcome. No-show, cancelled and
 *    lost stay neutral.
 *  - amber / amberTint: a figure where high is bad.
 *  - marker / markerInk: the highlighter under the one headline number.
 *
 * Every ratio below is measured against the surface the token sits on: text
 * against paper and card clears 4.5:1, marks and boundaries clear 3:1.
 */

export const LIGHT = {
  paper: "#FBF7F0", // /decode cream: the page ground
  card: "#FFFFFF", // cards, lifted by ELEV rather than outlined
  ink1: "#22090F", // 17.6:1 wine-black, primary text
  ink2: "#5B4E48", // 7.6:1 secondary
  ink3: "#76665F", // 5.0:1 quiet labels
  teal: "#8A1C34", // 8.6:1 wine: progress and links
  tealFill1: "#F4E1DF", // ordinal ramp, lightest
  tealFill2: "#E3B3B5",
  tealFill3: "#B95D6B",
  tealFill4: "#6E1426", // darkest = furthest along
  won: "#1B7F52", // 4.9:1 /decode green
  amber: "#8A5A00", // 5.6:1 "high is bad"
  clay: "#B01030", // 6.9:1 /decode red: missing
  clayTint: "#FCEDEE",
  amberTint: "#FBF1DD",
  hairline: "#EDE3D8", // a boundary you do not read
  sunk: "#F5EEE3", // /decode sand: recessed, "nothing owed here"
  action: "#B01030", // white on it: 7.4:1
  actionHover: "#9A0D29",
  actionPress: "#860B23",
  onAction: "#FFFFFF",
  marker: "#FFD75E", // /decode highlighter
  markerInk: "#22090F",
  shadow: "rgba(34, 9, 15, 0.10)",
  shadowSoft: "rgba(34, 9, 15, 0.05)",
} as const;

/**
 * The /decode night. The ramp lightens as she moves forward so progress still
 * reads as one hue growing stronger; clay is softened so it never glows on the
 * dark field; cards lift by a lighter wine surface, since a shadow barely shows.
 */
export const DARK = {
  paper: "#1F070D",
  card: "#2E0B15",
  ink1: "#F6EDE3", // 15.5:1
  ink2: "#D9C7B9", // 10.9:1
  ink3: "#AE9A8E", // 6.4:1
  teal: "#F2A7B3",
  tealFill1: "#4A1624",
  tealFill2: "#7A2A3E",
  tealFill3: "#B8546A",
  tealFill4: "#F2A7B3",
  won: "#6FD39A",
  amber: "#F0B95A",
  clay: "#FF8C8F",
  clayTint: "#3E0E18",
  amberTint: "#33220D",
  hairline: "#4A1A26",
  sunk: "#26080F",
  action: "#E02F4F", // white on it: 4.6:1
  actionHover: "#EA4A67",
  actionPress: "#C9223F",
  onAction: "#FFFFFF",
  marker: "#FFD75E",
  markerInk: "#22090F",
  shadow: "rgba(0, 0, 0, 0.45)",
  shadowSoft: "rgba(0, 0, 0, 0.25)",
} as const;

export type Tokens = { readonly [K in keyof typeof LIGHT]: string };

/** Poppins for headings (--f-serif keeps its name), Inter for text and for numbers. */
export const FONT = {
  serif: "var(--f-serif), Poppins, system-ui, sans-serif",
  sans: "var(--f-sans), Inter, system-ui, sans-serif",
  mono: "var(--f-mono), Inter, system-ui, sans-serif",
} as const;

/**
 * The type scale, in px. Laptop-first and larger than a dense dashboard:
 * nothing a person reads is set below 13.
 *  xs 13 · sm 14 · base 15 · md 16 · lg 18 · xl 22 · x2 28 · x3 36 · x4 48
 */
export const FS = { xs: 13, sm: 14, base: 15, md: 16, lg: 18, xl: 22, x2: 28, x3: 36, x4: 48 } as const;

/** space 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 */
export const SP = [4, 8, 12, 16, 24, 32, 48, 64] as const;

export const RADIUS = { cell: 10, card: 18, chip: 999 } as const;

/** e1 a resting card · e2 a hovered card or an overlay. Both wine-tinted, offset, soft. */
export const ELEV = {
  e1: "0 1px 2px rgba(34, 9, 15, 0.04), 0 12px 32px -16px rgba(34, 9, 15, 0.16)",
  e2: "0 2px 4px rgba(34, 9, 15, 0.06), 0 22px 44px -18px rgba(34, 9, 15, 0.26)",
} as const;

/** The /decode ease: fast out, long settle. */
export const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/**
 * The ordinal stage ramp: ONE hue getting darker as she moves forward. Four
 * steps of a single object advancing, not four categories — which is why the
 * stage bar is chevrons and the outcomes are detached pills.
 */
export const stageRamp = (t: Tokens) => [t.tealFill1, t.tealFill2, t.tealFill3, t.tealFill4] as const;

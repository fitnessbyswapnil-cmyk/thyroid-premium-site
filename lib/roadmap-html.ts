/**
 * lib/roadmap-html.ts — PURE. What her roadmap page (/r/<token>) shows, as
 * plain data for app/r/[token]/page.tsx to lay out: every sentence from
 * lib/roadmap-copy, the week strip worked out from the plan and review weeks,
 * the extras he named, and the price with the payment link for exactly that
 * price (lib/payment-links payLinkFor; null when none is saved, and the page
 * then asks her to reply for it).
 *
 * Nothing in it is typed by him, her or a model: the only inputs are the
 * price, the extra ids and the call's date.
 */
import { payLinkFor, type PaymentLinks } from "./payment-links.ts";
import {
  CALLS_LINE,
  COPY,
  MAP_COUNTS,
  MAP_STEPS,
  PLAN_WEEKS,
  REVIEW_WEEKS,
  ROADMAP_EXTRAS,
  WEEKS,
  inr,
  instalmentLine,
  type MapStep,
  type RoadmapExtraId,
} from "./roadmap-copy.ts";

/** One cell of the week strip: empty, or a mark with its short label. */
export type WeekCell = { week: number; mark: string | null };
export type StripRow = { label: string; kind: "plan" | "review" | "checkin"; cells: WeekCell[] };

export type RoadmapView = {
  title: string;
  prepared: string;
  thanks: string;
  coachRole: string;
  map: {
    title: string;
    weeks: number[];
    rows: StripRow[];
    /** The strip in words, for a screen reader. */
    stripLabel: string;
    counts: string;
    steps: readonly MapStep[];
    calls: string;
  };
  track: { title: string; groups: { label: string; items: readonly string[] }[] };
  nothing: { title: string; lines: readonly string[] };
  get: { title: string; standard: readonly string[]; extrasTitle: string; extras: string[] };
  price: {
    title: string;
    amount: string;
    caption: string;
    payLabel: string;
    payUrl: string | null;
    payNote: string;
    noLink: string;
    instalment: string | null;
    termsLabel: string;
    refundLabel: string;
  };
  download: string;
  footer: string;
};

const weeks = Array.from({ length: WEEKS }, (_, i) => i + 1);

/** The three rows of the strip: plans 1 to 3, the reviews, a check-in every week. */
export function weekStrip(): StripRow[] {
  return [
    {
      label: COPY.mapRows.plans,
      kind: "plan",
      cells: weeks.map((week) => {
        const n = PLAN_WEEKS.indexOf(week);
        return { week, mark: n >= 0 ? String(n + 1) : null };
      }),
    },
    { label: COPY.mapRows.reviews, kind: "review", cells: weeks.map((week) => ({ week, mark: REVIEW_WEEKS.includes(week) ? "" : null })) },
    { label: COPY.mapRows.checkins, kind: "checkin", cells: weeks.map((week) => ({ week, mark: "" })) },
  ];
}

export function roadmapView(o: { price: number; extras: readonly RoadmapExtraId[]; callAt: number | null; links: PaymentLinks }): RoadmapView {
  return {
    title: COPY.pageTitle,
    prepared: COPY.prepared(o.callAt),
    thanks: COPY.thanks,
    coachRole: COPY.coachRole,
    map: {
      title: COPY.mapTitle,
      weeks,
      rows: weekStrip(),
      stripLabel: COPY.stripLabel,
      counts: MAP_COUNTS.map((c) => `${c.n} ${c.label}`).join(" · "),
      steps: MAP_STEPS,
      calls: CALLS_LINE,
    },
    track: {
      title: COPY.trackTitle,
      groups: [
        { label: COPY.trackWeekly, items: COPY.trackWeeklyItems },
        { label: COPY.trackMonthly, items: COPY.trackMonthlyItems },
      ],
    },
    nothing: { title: COPY.nothingTitle, lines: COPY.nothingLines },
    get: {
      title: COPY.getTitle,
      standard: COPY.getStandard,
      extrasTitle: COPY.getExtrasTitle,
      extras: [...new Set(o.extras)].map((id) => ROADMAP_EXTRAS[id]).filter(Boolean),
    },
    price: {
      title: COPY.priceTitle,
      amount: inr(o.price),
      caption: COPY.priceCaption,
      payLabel: COPY.payLabel(o.price),
      payUrl: payLinkFor(o.price, o.links),
      payNote: COPY.payNote,
      noLink: COPY.noLink,
      instalment: instalmentLine(o.price),
      termsLabel: COPY.termsLabel,
      refundLabel: COPY.refundLabel,
    },
    download: COPY.download,
    footer: COPY.footer,
  };
}

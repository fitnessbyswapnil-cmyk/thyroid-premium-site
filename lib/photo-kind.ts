/**
 * lib/photo-kind.ts: what a photo or PDF she sent on WhatsApp is, so the reply
 * can fit it (lib/confirm-reply runReportAck) and the retry job knows what to
 * count as her report (lib/report-save backfillReports). Pure. The picture
 * itself is not read: only her caption, the file name, her stored answers and
 * her booking.
 *
 *   payment  a payment word in the caption or the file name. Wins over a
 *            report word.
 *   report   a report word in the file name; or a caption with a report word
 *            and nothing but ordinary words beside it; or a caption and a name
 *            that say nothing, and all of these hold: she answered "yes" or
 *            "old" to the report question after she made this booking, that
 *            call is still ahead, and no report has arrived yet.
 *   unsure   everything else, and anything missing or unreadable.
 *
 * countsAsReport says which of these stop the report reminders.
 */
import type { UpcomingBooking } from "./precall-story.ts";
import type { FlowState } from "./wa-flow-state.ts";

export type PhotoKind = "report" | "payment" | "unsure";

export type PhotoKindInput = {
  caption?: string;
  filename?: string;
  /** Her stored state, read before this file is noted. null: none, or unreadable. */
  flow: Pick<FlowState, "reportAnswer" | "reportAnsweredAt" | "reportReceivedAt"> | null;
  /** Her current booking, or null. */
  booking: Pick<UpcomingBooking, "startMs" | "createdMs"> | null;
  now: number;
};

/** Devanagari letters and vowel signs (\b does not know them). */
const DEVANAGARI = "\\u0900-\\u0963";

/**
 * Whole words only. No letter may touch an English word at either end; a digit
 * may ("report2026"). A Devanagari word may carry an ending ("पेमेंटचा").
 */
const words = (english: string, devanagari = "(?!)") =>
  new RegExp(`(?<![a-z${DEVANAGARI}])(?:(?:${english})(?![a-z])|${devanagari})`);

const PAYMENT = words(
  "payments?|paid|pay|upi|gpay|googlepay|phonepe|paytm|cashfree|razorpay|transactions?|txn|utr|neft|imps|rtgs|" +
    "receipts?|invoices?|bills?|fees?|amount|transfer(?:red)?|statement|rupees?|rupaye?|inr|pais[ae]|screenshots?|screen shot",
  `पेमेंट|पैसे|भुगतान|रुपये|रुपए|फीस|फी(?![${DEVANAGARI}])`,
);
/** "ss" is short for screenshot, in her own words only. */
const SCREENSHOT_SHORT = words("ss");
/** "Rs 500", "rs.500", "5000rs", "₹500". */
const MONEY = /₹|(?<![a-z])rs\.? ?\d|\d ?rs(?![a-z])/;

/** The last part is T3, T4, FT3, FT4: there a digit may not touch either end. */
const REPORT = new RegExp(
  words(
    "reports?|tsh|(?:blood|thyroid) ?tests?|cbc|thyrocare|(?:dr\\.? ?)?lal ?path(?: ?labs?)?|pathlabs?|metropolis",
    "रिपोर्ट",
  ).source + "|(?<![a-z0-9])(?:f?t[34])+(?![a-z0-9])",
);
/** In a file name only: "lab", and "thyroid" with one of the second list. */
const LAB = words("labs?");
const THYROID = words("thyroid", "थायर[ॉा][इई]ड");
const THYROID_FILE = words("tests?|profile|panel|function");

/** What she may write beside a report word: greetings, "my", "this is", "please check", months. */
const ORDINARY = new Set(
  (
    "hi hello namaste sir mam madam thanks thank you ok please pls plz check see dekh dekho dekhiye lijiye bagha " +
    "my mera meri mere maza mazi majha majhi this is the here ye yeh yah hai he aahe ahe ka ki ke and aur of " +
    "latest new old last naya nayi purana purani blood thyroid test tests lab pdf photo copy page " +
    "attached sending sent bheji bheja pathavla pathavli " +
    "jan january feb february mar march apr april may jun june jul july aug august sep sept september " +
    "oct october nov november dec december " +
    "नमस्ते सर मैडम मॅडम धन्यवाद कृपया प्लीज देखो देखिए देखिये लीजिए बघा मेरा मेरी मेरे माझा माझी माझे " +
    "यह ये हा ही हे है आहे का की के और आणि नया नई नवीन पुराना पुरानी जुना जुनी " +
    "ब्लड थायरॉइड थायरॉईड थायराइड थायराईड टेस्ट लैब लॅब फोटो पेज भेजी भेजा पाठवला पाठवली"
  ).split(" "),
);

/**
 * A file name that says nothing, its ending taken off: no letters at all, or
 * WhatsApp's own ("IMG-20261228-WA0004", "WhatsApp Image 2026-12-28 at 10.32.11 AM").
 */
const NO_NAME =
  /^(?:(?:img|doc)[^\p{L}]*(?:wa)?|whatsapp (?:image|document)[^\p{L}]*(?:at[^\p{L}]*)?(?:[ap]m)?)?[^\p{L}]*$/u;
/** NO_NAME reads this much of a name. */
const NAME_MAX = 200;

/**
 * Lower case, "_" and "-" as spaces. Capitals inside a name are also split, so
 * "BloodReport.pdf" reads as "bloodreport.pdf" and as "blood report.pdf".
 */
function readable(text: string | undefined): string {
  const t = String(text ?? "").replace(/[_-]+/g, " ");
  const split = t.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
  return `${t}\n${split}`.toLowerCase();
}

/**
 * Her caption: a report word with only ordinary words beside it; nothing (no
 * caption, or only ordinary words and emoji); or something else. A question
 * mark, or a number with no report word, is something else.
 */
function captionSays(caption: string | undefined): "report" | "nothing" | "else" {
  const said = String(caption ?? "").replace(/[_-]+/g, " ").toLowerCase();
  const beside = said.split(REPORT);
  const others = beside.join(" ").match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
  if (said.includes("?") || !others.every((w) => ORDINARY.has(w))) return "else";
  if (beside.length > 1) return "report";
  return /\p{N}/u.test(said) ? "else" : "nothing";
}

export function photoKind({ caption, filename, flow, booking, now }: PhotoKindInput): PhotoKind {
  const said = readable(caption);
  const named = readable(filename);
  const both = `${said}\n${named}`;
  if (PAYMENT.test(both) || MONEY.test(both) || SCREENSHOT_SHORT.test(said)) return "payment";
  if (REPORT.test(named) || LAB.test(named) || (THYROID.test(named) && THYROID_FILE.test(named))) return "report";

  const says = captionSays(caption);
  if (says !== "nothing") return says === "report" ? "report" : "unsure";
  const name = String(filename ?? "").trim().toLowerCase().replace(/\.[a-z0-9]+$/, "");
  if (!NO_NAME.test(name.slice(0, NAME_MAX))) return "unsure";

  const saidSheHasOne = flow?.reportAnswer === "yes" || flow?.reportAnswer === "old";
  if (!flow || !booking || !saidSheHasOne || flow.reportReceivedAt !== null) return "unsure";
  const answeredAt = flow.reportAnsweredAt;
  const createdMs = booking.createdMs;
  if (answeredAt === null || createdMs === undefined) return "unsure";
  return createdMs <= answeredAt && booking.startMs > now ? "report" : "unsure";
}

/**
 * Does this file stop the reminders that ask for her report? A report does,
 * and so does one we cannot place whose caption says nothing. One she wrote
 * something else on does not.
 */
export function countsAsReport(kind: PhotoKind, caption: string | undefined): boolean {
  return kind === "report" || (kind === "unsure" && captionSays(caption) === "nothing");
}

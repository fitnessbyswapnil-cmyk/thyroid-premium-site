"use client";

import { useEffect, useState, useRef, Suspense, type ReactNode } from "react";
import localFont from "next/font/local";
import "../components/after-pay.css";
import "./booked.css";
import { claimScheduleOnce, trackSchedule } from "../lib/analytics";
import { clarityTag } from "../lib/clarity";
import {
  WHATSAPP_HREF, businessChatHref, confirmCallWhatsAppHref, openOnTap, partnerInviteHref, reportsWhatsAppHref,
} from "@/lib/business-whatsapp";
import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";
import { OtherBooks, useHerBooks } from "../components/BookShelf";
import FunnelSteps from "../components/FunnelSteps";
import { STORIES } from "../components/VideoTestimonial";
import { OFFER_VIDEO, STUCK_VIDEO, withVideo, type CallVideo } from "@/lib/call-videos";
import { decidesTogether, recallMoneyDecision, recallNoReport, showFamilyBlock } from "@/lib/booked-page-family";
import { booksLead, booksPageLink, booksWereOpen, herBooks, openBook } from "@/lib/book-shelf";
import { herQuestion, recallHer } from "@/lib/her-question";
import { bookedTime } from "@/lib/session-booked-view";
import { handoffStore, readHandoff, scheduleDecision, scheduleIsDue, type BookingHandoff } from "@/lib/booking-handoff";

// ── Show-up commitment page ──────────────────────────────────────────────────
// Reached after a confirmed Cal.com booking. /session-booked stores the booking
// (uid, name, date, time) in this tab's sessionStorage and opens this page with
// a bare address (lib/booking-handoff, TRK-02).
//
// This page's job is converting the booking into a COMMITMENT: she confirms,
// shows up, and arrives ready. In this order: her time with the calendar link,
// Confirm on WhatsApp, the page's one main button (her message also opens
// WhatsApp's reply window, so the prep can reach her), her question, up to three
// rows (her report, who to bring, the book to read tonight), the books that open
// after the call, and the videos to watch. PRICE-NEUTRAL: zero pricing language.
//
// THE LOOK: the dark ground, the heading and the yellow button it shares with
// /session-booked are in app/components/after-pay.css; what is particular to
// this page is in booked.css, scoped to `.after-pay.booked`.
//
// WHO SEES IT: every booking. Every CTA on the site, the homepage's included,
// goes to /decode/quiz (app/context/ScarcityProvider), whose booking card
// (app/schedule/ScheduleClient) is the only way into /session-booked, which
// hands over uid, date, time and name only (it clears
// NATIVE_BOOKING_KEY first). So nothing on this page can tell a homepage
// visitor from a /decode one, and nothing here is /decode-specific.
//
// The two quotes that used to close the page (Priya M., Pune; Rekha S.,
// Mumbai) were removed on 7-Dec-2026: neither can be traced to a real client.
//
// The slot CAN be moved: Cal.com puts a reschedule and a cancel link in her
// confirmation email, and /api/cal-webhook handles both. Since 1-Jan-2027
// (owner) this page does not bring it up right after she has booked. It must
// never say that the slot cannot be moved.
//
// THE HAND-OFF: her name and slot, and the booking uid Schedule is keyed on,
// come from readHandoff and from nowhere else. Nothing in the page address is
// read. An address that still carries a query (a link from before this
// change) has it stripped via history.replaceState DURING FIRST RENDER, before
// any React effect (RouteTracker page_view, Schedule below) can push to the
// dataLayer, and what it carried is ignored.
//
// No hand-off (a bare address, a new tab, or one more than 30 minutes old):
// the page shows its plain heading without her slot, and pushes
// nothing.
//
// SCHEDULE fires once the server says that this booking's Schedule is due
// (scheduleIsDue asks /api/call-fee/schedule; one call fee has one Schedule).
// Nothing else on the page waits for that answer. It fires AT MOST once per
// booking, even on refresh / back-forward navigation:
//   • scheduleFiredRef  → asked once per mount
//   • claimScheduleOnce → once per uid, across tabs and restarts
// event_id = schedule_<uid> (shared with the Cal.com BOOKING_CREATED webhook
// CAPI) so Meta deduplicates the browser Pixel and server Schedule into one.
// No hand-off → never fire (we don't mint a fake Schedule id).
// THE TRACKING BLOCK BELOW IS FROZEN — do not modify with layout changes.

const NO_BOOKING: BookingHandoff = { uid: "", name: "", date: "", time: "" };

// Runs in the useState initializer (first render, client only): read the
// hand-off, and strip any query string from the address bar. Reading is
// idempotent (the hand-off stays in sessionStorage until it expires), so a
// render pass React discards and re-runs sees the same booking.
function readBookingHandoff(): BookingHandoff | null {
  if (typeof window === "undefined") return null;
  if (window.location.search) {
    try {
      history.replaceState(null, "", window.location.pathname);
    } catch { /* non-critical — worst case the URL keeps its query */ }
  }
  return readHandoff(handoffStore(), Date.now());
}

// ── Commitment-device helpers (display/link building only — no tracking) ─────

// One-tap "send my reports" link — the strongest pre-call commitment device.
// NEXT_PUBLIC_WHATSAPP_NUMBER wins when it is set; without it the link goes
// to the business number (lib/business-whatsapp), never to WhatsApp's
// contact picker.
function reportsHref(name: string, date: string): string {
  return reportsWhatsAppHref(name, date, process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);
}

// The WhatsApp links below keep this in their href: the chat, with no words.
// Her name and slot are added when she taps (openOnTap).
const CHAT_HREF = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);

// "Confirm on WhatsApp", the page's main action. Same number rule as above.
function confirmHref(name: string, date: string, time: string, booksPage: string): string {
  return confirmCallWhatsAppHref(name, date, time, process.env.NEXT_PUBLIC_WHATSAPP_NUMBER, booksPage);
}

const MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

// Parse the display strings both booking flows produce (en-IN):
// date "Saturday, 12 July 2026" · time "10:00 am" → "YYYYMMDDTHHMMSS/…+60min".
// Combined with ctz=Asia/Kolkata the times are interpreted as IST by Google.
function gcalDates(dateStr: string, timeStr: string): string {
  const d = dateStr.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  const t = timeStr.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!d || !t) return "";
  const month = MONTHS[d[2].toLowerCase()];
  if (month == null) return "";
  let hour = Number(t[1]) % 12;
  if (/pm/i.test(t[3])) hour += 12;
  // UTC container used purely for calendar math (rollover-safe); rendered as
  // a floating local time that ctz pins to IST.
  const start = new Date(Date.UTC(Number(d[3]), month, Number(d[1]), hour, Number(t[2])));
  if (isNaN(start.getTime())) return "";
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const fmt = (x: Date) => x.toISOString().replace(/[-:]/g, "").slice(0, 15);
  return `${fmt(start)}/${fmt(end)}`;
}

// What "Add to Google Calendar" keeps in its href. The entry is added on the tap.
const CALENDAR_HREF = "https://calendar.google.com/";

function gcalHref(dateStr: string, timeStr: string): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: "Private Thyroid Root-Cause Session with Swapnil",
    details:
      "Your Google Meet link is in your confirmation email, and it reaches you on WhatsApp 1 hour before the call. Keep your reports handy.",
    ctz: "Asia/Kolkata",
  });
  const dates = gcalDates(dateStr, timeStr);
  if (dates) params.set("dates", dates);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** The heading's face: the file and options /decode uses, so the page loads the same one. */
const wide = localFont({
  src: [{ path: "../fonts/archivo-expanded-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-wide",
  adjustFontFallback: false,
});

/** One thing to do: its title, a line under it, and its button on the right when it has one. */
function Row({ id, title, line, waiting, children }: { id: string; title: string; line: string; /** Holds its place, unseen. */ waiting?: boolean; children?: ReactNode }) {
  return (
    <li className={waiting ? "bk-row bk-row--wait" : "bk-row"}>
      <div>
        <p id={id} className="bk-row__title">{title}</p>
        <p className="bk-row__line">{line}</p>
      </div>
      {children}
    </li>
  );
}

// Kshama's story: the same file, poster and words as on /decode
// (app/components/VideoTestimonial).
const KSHAMA = STORIES.find((s) => s.id === "kshama");

// "Watch before our call": up to three cards. One whose video does not exist
// yet is left out (lib/call-videos).
const WATCH = withVideo([
  { title: "How the 90 days work", video: OFFER_VIDEO },
  { title: "On the tablet, and still stuck?", video: STUCK_VIDEO },
  {
    title: "Kshama\u2019s story",
    video: KSHAMA,
    quote: KSHAMA?.headlineSentence,
    foot: KSHAMA && <><b>{KSHAMA.name}</b>{" · "}{KSHAMA.detail}</>,
  },
]);

/** One video card. A plain <video> with preload="none": nothing streams until
 *  she taps play, and it never autoplays. */
function WatchCard({ title, video, quote, foot }: { title: string; video: CallVideo; quote?: string; foot?: ReactNode }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="bk-video">
      <h3 className="bk-video__title">{title}</h3>
      {quote && <p className="bk-video__quote">&ldquo;{quote}&rdquo;</p>}
      <div className="bk-video__frame" data-playing={playing}>
        <video
          ref={ref}
          src={video.src}
          poster={video.poster}
          preload="none"
          controls={playing}
          playsInline
          onPlay={() => setPlaying(true)}
          aria-label={title}
        />
        {!playing && (
          <button
            type="button"
            className="bk-play"
            aria-label="Play this video"
            onClick={() => { void ref.current?.play().catch(() => setPlaying(true)); }}
          >
            <span aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
            </span>
          </button>
        )}
      </div>
      {foot && <p className="bk-video__who">{foot}</p>}
    </div>
  );
}

function BookingConfirmedInner() {
  const [show, setShow] = useState(false);
  const [handoff] = useState(readBookingHandoff);
  const { uid, name, date, time } = handoff ?? NO_BOOKING;
  // The prerendered HTML has no booking, so displaying it on the hydration
  // render would mismatch — show it only after mount (`show` flips in the
  // first effect, same as the entrance transition).
  const dispName = show ? name : "";
  const dispDate = show ? date : "";
  const dispTime = show ? time : "";
  const callTime = bookedTime(dispDate, dispTime);
  const scheduleFiredRef = useRef(false);

  // Her 4 books, for the lead id whose fee opened the calendar in this tab. The
  // first one is a row; the other three stand lower down.
  const [booksFor] = useState(() => booksLead(handoffStore()));
  const [hadAll] = useState(() => booksWereOpen(handoffStore()));
  // While the server is asked, the row holds its place, so what stands under it
  // does not move.
  const books = useHerBooks(booksFor);
  const [firstBook] = books ?? (show && booksFor ? herBooks(booksFor) : []);
  const otherBooks = books?.slice(1) ?? [];
  // Her own page, where the other three open after the call. Its link goes into
  // the message she confirms with, built on her tap.
  const booksPage = otherBooks.length > 0 && !hadAll ? booksPageLink(booksFor) : "";
  // The question she picked first in the quiz, as she read it. "" when this
  // device does not hold it. Shown after mount, like the booking.
  const [asked] = useState(() => herQuestion(recallHer(booksFor)?.question)?.ask ?? "");
  const question = show ? asked : "";

  // The family row goes only when she decides the money alone: her /decode quiz
  // answer, kept on this device (lib/booked-page-family). Unknown shows it.
  // Display only; read after mount, before the 80 ms reveal.
  const [familyBlock, setFamilyBlock] = useState(true);
  // She said she decides with someone. With a slot the row is the invite to them:
  // the message is the date and the time.
  const [together, setTogether] = useState(false);
  const invite = together && !!dispDate && !!dispTime;
  // She said she has no thyroid report: nothing to send.
  const [noReport, setNoReport] = useState(false);
  useEffect(() => {
    setFamilyBlock(showFamilyBlock(recallMoneyDecision()));
    setTogether(decidesTogether(recallMoneyDecision()));
    setNoReport(recallNoReport());
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setShow(true), 80);

    // Keep identity hydrated for the Schedule advanced-matching signals.
    try {
      if (name) persistUserIdentity({ first_name: name.split(" ")[0] });
    } catch { /* non-critical */ }

    // Clarity session tag: she booked (stage only; app/lib/clarity).
    if (uid) clarityTag("funnel_stage", "booked");

    // ── Schedule, when the server says it is due ──────────────────────────────
    // Only for a booking the calendar page handed over (uid is empty without
    // a hand-off), and only once per booking: the claim is durable across tabs
    // and restarts, and it is made only when the event fires, so a reload while
    // the page still asks loses nothing. The id is schedule_<uid>, built by
    // scheduleDecision once scheduleIsDue has the server's answer
    // (lib/booking-handoff).
    if (!scheduleFiredRef.current && uid) {
      scheduleFiredRef.current = true;
      void scheduleIsDue(uid).then((due) => {
        if (!due) return;
        const decision = scheduleDecision({ handoff, alreadyClaimed: !claimScheduleOnce(uid) });
        if (decision.fire) {
          trackSchedule(
            decision.eventId,
            name ? { first_name: name.split(" ")[0] } : undefined,
          );
        }
      });
    }

    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hand-off is read once at mount
  }, []);

  return (
    <main className={`after-pay booked ${wide.variable}`}>
      <div className="bk-wrap" data-show={show}>
        <div>
          <FunnelSteps at={4} />

          {/* ── Her time ── */}
          <h1 className="ap-title">
            Booked.
            {callTime && <>{" "}<span className="bk-time" data-clarity-mask="true">{callTime}</span></>}
          </h1>

          {/* Only with a time: without one the entry would carry no date. */}
          {callTime ? (
            <a className="bk-cal" href={CALENDAR_HREF} onClick={(e) => openOnTap(e, gcalHref(dispDate, dispTime))} target="_blank" rel="noopener noreferrer">
              Add to Google Calendar
            </a>
          ) : (
            <p className="bk-note">Your time and Google Meet link are in your email.</p>
          )}

          {/* ── The first thing to do ── */}
          <a className="ap-main bk-first" href={CHAT_HREF} onClick={(e) => openOnTap(e, confirmHref(dispName, dispDate, dispTime, booksPage))} target="_blank" rel="noopener noreferrer">
            Confirm on WhatsApp
          </a>
          {/* Where the join link comes (BK-01). */}
          <p className="bk-note">
            Your Meet link comes on WhatsApp 1 hour before. It is also in your email.
          </p>

          {/* ── Her question, when this device knows it ── */}
          {question && (
            <div className="bk-asked">
              <p className="bk-asked__line">We start with your question</p>
              <p className="bk-question" data-clarity-mask="true">{question}</p>
            </div>
          )}

          {/* ── What she does before the call ── */}
          <h2 className="bk-h2 bk-before">Before our call</h2>
          <ul className="bk-rows">
            {noReport ? (
              <Row id="bk-report" title="No report yet? That is fine." line="I tell you which tests to ask your doctor about" />
            ) : (
              <Row id="bk-report" title="Send your thyroid report" line="I read it before we talk">
                <a id="bk-report-go" className="bk-pill" aria-labelledby="bk-report-go bk-report" href={CHAT_HREF} onClick={(e) => openOnTap(e, reportsHref(dispName, dispDate))} target="_blank" rel="noopener noreferrer">
                  Send
                </a>
              </Row>
            )}
            {/* Whoever decides with her (no row when she decides alone). */}
            {familyBlock && (
              <Row
                id="bk-family"
                title={invite ? "Invite your family" : "Does someone at home decide with you?"}
                line={invite ? "For the last 15 minutes" : "Bring them for the last 15 minutes"}
              >
                {invite && (
                  <a id="bk-family-go" className="bk-pill" aria-labelledby="bk-family-go bk-family" href={WHATSAPP_HREF} onClick={(e) => openOnTap(e, partnerInviteHref(dispDate, dispTime))} target="_blank" rel="noopener noreferrer">
                    Invite
                  </a>
                )}
              </Row>
            )}
            {/* When the books are offered and hers. */}
            {firstBook && (
              <Row id="bk-book" title={firstBook.title} line="Read it tonight, and fill the page “My 3 blockers”. We use it on the call." waiting={!books}>
                <button type="button" id="bk-book-go" className="bk-pill" aria-labelledby="bk-book-go bk-book" onClick={() => openBook(firstBook.key, booksFor)}>
                  Open
                </button>
              </Row>
            )}
          </ul>

        </div>

        <div className="bk-more">
          {otherBooks.length > 0 && <OtherBooks books={otherBooks} leadId={booksFor} open={hadAll} line="These 3 books open then. Confirm on WhatsApp to keep the link." />}

          {/* ── The videos that exist ── */}
          {WATCH.length > 0 && (
            <section className="bk-videos" aria-labelledby="bk-videos">
              <h2 id="bk-videos" className="bk-h2">Watch before our call</h2>
              {WATCH.map((card) => <WatchCard key={card.title} {...card} />)}
            </section>
          )}
        </div>

        {/* ── Who he is ── */}
        <p className="bk-foot">{["100+ thyroid women coached", "ACE & INFS qualified"].join(" · ")}</p>
      </div>
    </main>
  );
}

export default function BookingConfirmed() {
  return (
    <Suspense fallback={null}>
      <BookingConfirmedInner />
    </Suspense>
  );
}

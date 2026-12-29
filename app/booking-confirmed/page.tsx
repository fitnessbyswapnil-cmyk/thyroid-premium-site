"use client";

import { useEffect, useState, useRef, Suspense, type ReactNode } from "react";
import localFont from "next/font/local";
import Image from "next/image";
import "../decode/premium/base.css";
import "../decode/premium/video.css";
import "./booked.css";
import { claimScheduleOnce, trackSchedule } from "../lib/analytics";
import { clarityTag } from "../lib/clarity";
import {
  WHATSAPP_HREF, businessChatHref, confirmCallWhatsAppHref, openOnTap, partnerInviteHref, reportsWhatsAppHref,
} from "@/lib/business-whatsapp";
import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";
import BookShelf from "../components/BookShelf";
import { STORIES } from "../components/VideoTestimonial";
import { OFFER_VIDEO, STUCK_VIDEO, withVideo, type CallVideo } from "@/lib/call-videos";
import { decidesTogether, recallMoneyDecision, showFamilyBlock } from "@/lib/booked-page-family";
import { booksLead } from "@/lib/book-shelf";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { handoffStore, readHandoff, scheduleDecision, scheduleIsDue, type BookingHandoff } from "@/lib/booking-handoff";

// ── Show-up commitment page ──────────────────────────────────────────────────
// Reached after a confirmed Cal.com booking. /session-booked stores the booking
// (uid, name, date, time) in this tab's sessionStorage and opens this page with
// a bare address (lib/booking-handoff, TRK-02).
//
// This page's job is converting the booking into a COMMITMENT: she confirms,
// shows up, and arrives ready. Since 19-Dec-2026 (owner: the /decode look, very
// little text) it is one screen and a short tail: the one red button first (since
// 25-Dec-2026; confirming on WhatsApp also opens WhatsApp's reply window so the
// prep can reach her), her slot with the calendar link, three things to do
// before the call, the videos to watch, and where to move the slot. PRICE-NEUTRAL: zero pricing
// language.
//
// THE LOOK: the classes `theme-clinic decode-premium` and the three faces are
// /decode's own (app/decode/layout.tsx, app/decode/premium/base.css); what is
// particular to this page is in booked.css, scoped to `.booked`.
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
// confirmation email, and /api/cal-webhook handles both. This page used to
// say "rescheduling is not possible", written for the old paid booking.
//
// THE HAND-OFF: her name and slot, and the booking uid Schedule is keyed on,
// come from readHandoff and from nowhere else. Nothing in the page address is
// read. An address that still carries a query (a link from before this
// change) has it stripped via history.replaceState DURING FIRST RENDER, before
// any React effect (RouteTracker page_view, Schedule below) can push to the
// dataLayer, and what it carried is ignored.
//
// No hand-off (a bare address, a new tab, or one more than 30 minutes old):
// the page shows its plain heading without her name and slot, and pushes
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
function confirmHref(name: string, date: string, time: string): string {
  return confirmCallWhatsAppHref(name, date, time, process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);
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

// The calendar leaf's parts, from the same display date: "Saturday, 12 July
// 2026" → { month: "Jul", day: "12", weekday: "Saturday" }. Null when the date
// does not read that way; the slot then shows the date as plain text.
function leafOf(dateStr: string): { month: string; day: string; weekday: string } | null {
  const d = dateStr.match(/(\d{1,2})\s+([A-Za-z]+)\s+\d{4}/);
  if (!d || MONTHS[d[2].toLowerCase()] == null) return null;
  return { month: d[2].slice(0, 3), day: d[1], weekday: dateStr.match(/^[A-Za-z]+(?=,)/)?.[0] ?? "" };
}

// /decode's faces, declared with the options app/decode/layout.tsx uses for the
// same files so the build emits one copy of each.
const poppins = localFont({
  src: [{ path: "../fonts/poppins-700.woff2", weight: "700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-head",
  adjustFontFallback: "Arial",
});
const inter = localFont({
  src: [{ path: "../fonts/inter-var.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  variable: "--font-dp-body",
});

/** 24px line icons, one stroke weight. */
function Icon({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
const ICON = {
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  chat: "M4 20l1.3-4A8 8 0 1 1 8 18.7z",
  report: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  family: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 2.5-5 6-5s6 2 6 5M16 5.2a3 3 0 0 1 0 5.6M18 14.4c1.9.7 3 2.4 3 4.6",
  go: "M9 5l7 7-7 7",
} as const;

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
    foot: KSHAMA && <><span className="vt-p-name">{KSHAMA.name}</span>{" · "}{KSHAMA.detail}</>,
  },
]);

/** One video card. A plain <video> with preload="none": nothing streams until
 *  she taps play, and it never autoplays. */
function WatchCard({ title, video, quote, foot }: { title: string; video: CallVideo; quote?: string; foot?: ReactNode }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="vt-p-card bk-watch">
      <div className="vt-p-head">
        <h3 className="bk-watch__title">{title}</h3>
        {quote && <p className="vt-p-headline">&ldquo;{quote}&rdquo;</p>}
      </div>
      <div className="vt-p-media bk-media" data-playing={playing}>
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
            <span className="vt-p-play" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
            </span>
          </button>
        )}
      </div>
      {foot && <div className="vt-p-foot"><p className="vt-p-caption">{foot}</p></div>}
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
  const leaf = leafOf(dispDate);
  const scheduleFiredRef = useRef(false);

  // Her 4 books, for the lead id whose fee opened the calendar in this tab.
  const [booksFor] = useState(() => booksLead(handoffStore()));

  // "Bring your family" only when someone decides the money with her: her
  // /decode quiz answer, kept on this device (lib/booked-page-family). Unknown
  // shows it. Display only; read after mount, before the 80 ms reveal.
  const [familyBlock, setFamilyBlock] = useState(true);
  // She said she decides with someone: that row also carries the invite.
  const [together, setTogether] = useState(false);
  useEffect(() => {
    setFamilyBlock(showFamilyBlock(recallMoneyDecision()));
    setTogether(decidesTogether(recallMoneyDecision()));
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

  const firstName = dispName ? dispName.split(" ")[0] : "";

  return (
    <main className={`theme-clinic decode-premium booked ${poppins.variable} ${inter.variable}`}>
      <div className="bk-wrap" data-show={show}>
        {/* ── 1. The one action, above everything else, then her slot ── */}
        <section className="bk-hero">
          <p className="bk-step">One last step</p>
          <a
            href={CHAT_HREF}
            onClick={(e) => openOnTap(e, confirmHref(dispName, dispDate, dispTime))}
            target="_blank"
            rel="noopener noreferrer"
            className="cta-button bk-confirm"
          >
            <Icon d={ICON.chat} />
            Confirm on WhatsApp
          </a>
          <div className="bk-face">
            <span className="bk-face__window">
              <Image src={COACH_IMAGE} alt={COACH_NAME} width={118} height={118} priority />
            </span>
            <span className="bk-tick" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 6.5l2.5 2.5 5.5-5.5" />
              </svg>
            </span>
          </div>

          <h1 className="bk-h1">
            {firstName ? (
              <>You&rsquo;re <span className="decode-gold">booked</span>, {firstName}</>
            ) : (
              <>Your call is <span className="decode-gold">booked</span></>
            )}
          </h1>

          <div className="decode-card bk-slot">
            {dispDate || dispTime ? (
              <div className="bk-slot__row">
                {leaf && (
                  <div className="bk-leaf" aria-hidden="true">
                    <span className="bk-leaf__month">{leaf.month}</span>
                    <span className="bk-leaf__day">{leaf.day}</span>
                  </div>
                )}
                <div>
                  <p className="bk-slot__date">
                    {leaf && <span className="sr-only">{dispDate}</span>}
                    <span aria-hidden={leaf ? true : undefined}>{leaf ? leaf.weekday : dispDate}</span>
                  </p>
                  {dispTime && (
                    <p className="bk-slot__time">
                      {dispTime} <abbr title="India Standard Time">IST</abbr>
                    </p>
                  )}
                  <p className="bk-slot__date">60 min on Google Meet</p>
                </div>
              </div>
            ) : (
              <p className="bk-slot__plain">Your time and Google Meet link are in your email.</p>
            )}
            {/* Only with a slot: without one the entry would carry no date. */}
            {dispDate && dispTime && (
              <a className="bk-cal" href={CALENDAR_HREF} onClick={(e) => openOnTap(e, gcalHref(dispDate, dispTime))} target="_blank" rel="noopener noreferrer">
                <Icon d={ICON.calendar} size={18} />
                Add to Google Calendar
              </a>
            )}
          </div>

          {/* Where the join link comes (BK-01). */}
          <p className="bk-note">
            Your Meet link reaches you on WhatsApp 1 hour before. It is also in your email.
          </p>
        </section>

        <div className="bk-more">
          {/* ── 2. Before the call ── */}
          <section aria-labelledby="bk-before">
            <h2 id="bk-before" className="bk-h2">Before our call</h2>
            <ul className="decode-card bk-list">
              <li>
                <a className="bk-item" href={CHAT_HREF} onClick={(e) => openOnTap(e, reportsHref(dispName, dispDate))} target="_blank" rel="noopener noreferrer">
                  <span className="bk-item__icon"><Icon d={ICON.report} /></span>
                  <span>
                    Send your thyroid reports
                    <small>No reports? Come anyway.</small>
                  </span>
                  <span className="bk-item__go"><Icon d={ICON.go} size={18} /></span>
                </a>
              </li>
              <li className="bk-item">
                <span className="bk-item__icon"><Icon d={ICON.pen} /></span>
                <span>Quiet place, pen and paper</span>
              </li>
              {/* Whoever decides with her (hidden when she decides alone). */}
              {familyBlock && (
                <li>
                  <div className="bk-item">
                    <span className="bk-item__icon"><Icon d={ICON.family} /></span>
                    <span>
                      {together ? "You decide together, so bring them" : "Bring your husband or family"}
                      <small>{together ? "15 minutes at the end is enough." : "If they decide with you."}</small>
                    </span>
                  </div>
                  {/* Only with a slot: the message is the date and the time. */}
                  {together && dispDate && dispTime && (
                    <a className="bk-invite" href={WHATSAPP_HREF} onClick={(e) => openOnTap(e, partnerInviteHref(dispDate, dispTime))} target="_blank" rel="noopener noreferrer">
                      <Icon d={ICON.chat} size={18} />
                      Send them the invite
                    </a>
                  )}
                </li>
              )}
            </ul>
          </section>

          {/* ── 3. Her 4 books, when they are offered ── */}
          <BookShelf leadId={booksFor} />

          {/* ── 4. The videos that exist ── */}
          {WATCH.length > 0 && (
            <section className="bk-story" aria-labelledby="bk-story">
              <h2 id="bk-story" className="bk-h2">Watch before our call</h2>
              {WATCH.map((card) => <WatchCard key={card.title} {...card} />)}
            </section>
          )}
        </div>

        {/* ── 5. Where to move the slot, and who he is ── */}
        <div className="bk-end">
          <p className="bk-foot">Can&rsquo;t make it? Reschedule from your confirmation email.</p>
          <p className="bk-foot">{["100+ thyroid women coached", "ACE & INFS qualified"].join(" · ")}</p>
        </div>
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

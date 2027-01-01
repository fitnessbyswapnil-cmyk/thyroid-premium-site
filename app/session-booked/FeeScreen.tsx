import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import CallOffer from "@/app/components/CallOffer";
import PayStep, { type PayStepProps } from "@/app/schedule/PayStep";
import { recallNoReport } from "@/lib/booked-page-family";
import { businessChatHref, openOnTap } from "@/lib/business-whatsapp";
import type { FeeState } from "@/lib/fee-state";
import { isSlot, longTimeLabel } from "@/lib/free-times";
import { herQuestion, recallHer } from "@/lib/her-question";
import { FEE_DAYS, bookedWords, expiredText, payReason, saysPaid, type View } from "@/lib/session-booked-view";

/**
 * Every screen of /session-booked except the calendar: one for each answer of
 * GET /api/booking-access (lib/session-booked-view.ts). Only "pay" holds the pay
 * step, inside the offer, which names the 4 books when those are offered and not
 * hers yet. Link and button styles are inline: globals.css resets both.
 */

/** The business chat. The address in the page has no words; they are added on her tap. */
const CHAT_HREF = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);

export const chatWith = (words: string): string => `${CHAT_HREF}?text=${encodeURIComponent(words)}`;

const GOLD = "linear-gradient(135deg, #96661a, #8a5d12)";
const button: CSSProperties = {
  display: "block",
  width: "100%",
  borderRadius: 16,
  padding: "16px 20px",
  fontSize: "var(--fs-xs)",
  fontWeight: 700,
  textAlign: "center",
  color: "#ffffff",
  background: GOLD,
  boxShadow: "0 12px 36px rgba(163, 114, 32,0.35)",
};

/** A link to his WhatsApp. With `words`, the chat opens with them typed in. */
export function ChatLink({ words, style, onTap, children }: { words?: string; style: CSSProperties; onTap?: () => void; children: ReactNode }) {
  return (
    <a
      href={CHAT_HREF}
      target="_blank"
      rel="noopener noreferrer"
      style={style}
      onClick={(e) => {
        onTap?.();
        if (words) openOnTap(e, chatWith(words));
      }}
    >
      {children}
    </a>
  );
}

/** The spinner, with one line under it. */
export function Waiting({ children }: { children: ReactNode }) {
  return (
    <div className="py-20 text-center" role="status">
      <div
        className="mx-auto mb-4 h-10 w-10 rounded-full border-2"
        style={{
          borderColor: "#ddd4c6",
          borderTopColor: "rgba(163, 114, 32,0.85)",
          animation: "sb-spin 0.9s linear infinite",
        }}
      />
      <p className="text-[length:var(--fs-3xs)]" style={{ color: "#6b6157" }}>{children}</p>
      <style>{`@keyframes sb-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function Card({ title, time, line, note, children }: { title: string; /** Her call time, masked in session recordings. */ time?: string; line?: string; note?: string; children?: ReactNode }) {
  return (
    <div
      className="mx-auto max-w-[520px] rounded-2xl border p-6 text-center sm:p-7"
      style={{ borderColor: "rgba(160,124,51,0.45)", background: "rgba(160,124,51,0.08)" }}
    >
      <h2 className="text-[length:var(--fs-base)] font-bold" style={{ color: "var(--t1)" }}>{title}</h2>
      {time && <p data-clarity-mask="true" className="mt-3 text-[length:var(--fs-base)] font-semibold text-[#241f1a]">{time}</p>}
      {line && (
        <p className="mt-3 text-[length:var(--fs-2xs)] leading-[var(--lh-body)]" style={{ color: "#423b33" }}>{line}</p>
      )}
      {children && <div className="mt-6">{children}</div>}
      {note && (
        <p className="mt-4 text-[length:var(--fs-3xs)] leading-[var(--lh-body)]" style={{ color: "#6b6157" }}>{note}</p>
      )}
    </div>
  );
}

/** Under it she pays without a time, and picks one on the calendar after it. */
const TAKEN_LINE = "That time was just taken. You pick another after you pay.";

/**
 * The pay step inside the offer, with what this device knows of her: her
 * question, the book for it and her report. `picked` is the time the server
 * keeps for her. It goes with the order, and is the only one that is booked.
 * Once the server says that it was taken, it is neither shown nor sent again.
 *
 * When no pay button is left (no open time, or "Not for me") only what the pay
 * step says stays.
 */
function PayOffer({ why, picked, books, ...pay }: { why: string; picked: string; books: boolean } & Pick<PayStepProps, "leadId" | "askThyroid" | "onState">) {
  const [over, setOver] = useState(false);
  const [takenTime, setTakenTime] = useState("");
  const [noReport] = useState(() => recallNoReport());
  const [asked] = useState(() => herQuestion(recallHer(pay.leadId)?.question));
  const noPay = useCallback(() => setOver(true), []);
  const slot = isSlot(picked) && picked !== takenTime ? picked : "";
  return (
    <>
      {!over && why && (
        <p className="mb-5 text-center text-[length:var(--fs-2xs)] leading-[var(--lh-body)]" style={{ color: "#423b33" }}>{why}</p>
      )}
      <CallOffer
        light time={slot && longTimeLabel(slot)} question={asked?.ask} first={asked?.book} books={books}
        noReport={noReport} over={over}
      >
        {!over && takenTime && (
          <p role="status" style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 600, lineHeight: 1.5, textAlign: "center", color: "var(--pay-ink)" }}>{TAKEN_LINE}</p>
        )}
        <PayStep {...pay} timePicked={!!slot} chosen={() => ({ slot })} onTimeTaken={() => setTakenTime(picked)} onNoPay={noPay} />
      </CallOffer>
    </>
  );
}

export default function FeeScreen({ view, leadId, books, late, onState, onPay, onAskAgain }: {
  view: View;
  leadId: string;
  /** Whether the 4 books are offered. null while the server is asked: the pay screen waits for it. */
  books: boolean | null;
  /** Her booking takes so long that she is told to expect her time on WhatsApp. */
  late: boolean;
  /** What the pay step hears from the server. */
  onState: (s: FeeState) => void;
  /** "Try again" after a payment that did not go through. */
  onPay: () => void;
  /** "Check again" when the server gave no answer. */
  onAskAgain: () => void;
}) {
  const { screen, answer } = view;

  if (screen === "pay") {
    if (books === null) return null;
    return (
      <PayOffer
        why={answer?.state === "pay" ? payReason(answer.why) : ""}
        picked={answer?.picked ?? ""}
        // Books that a fee of hers opens already are not offered again: they stand below (page.tsx).
        books={books && !answer?.books}
        leadId={leadId}
        askThyroid={(answer?.state === "pay" || answer?.state === "not_paid") && answer.askThyroid}
        onState={onState}
      />
    );
  }

  if (screen === "booking") {
    if (!late) return <Waiting>Booking your time…</Waiting>;
    return (
      <Card
        title={saysPaid(answer) ? "Your payment is received." : "Your time is being booked."}
        line="Your call time will be confirmed on WhatsApp. Please do not pay or book again. You can close this page."
      />
    );
  }

  if (screen === "checking") return <Waiting>We are checking your payment. This can take a minute.</Waiting>;

  if (screen === "still_checking") {
    return (
      <Card
        title="Your payment is still being checked."
        line="You will get a WhatsApp when it is through. Please do not pay again. You can close this page."
      />
    );
  }

  if (screen === "not_paid") {
    return (
      <Card title="Payment not complete. No time is booked yet.">
        <button type="button" onClick={onPay} style={button}>Try again</button>
      </Card>
    );
  }

  if (screen === "booked") {
    const { date, time } = bookedWords((answer?.state === "booked" && answer.at) || "");
    return (
      <Card
        title={date ? "Your call is booked." : "You already have a call booked."}
        time={date && `${date}, ${time}`}
        line="To change the time, use the link in your Cal.com confirmation email."
      >
        <ChatLink style={button}>Message me on WhatsApp</ChatLink>
      </Card>
    );
  }

  if (screen === "expired") {
    return (
      <Card
        title={`Your call was not used within ${FEE_DAYS} days.`}
        line="Please do not pay again. Message me on WhatsApp and I will sort it out."
      >
        <ChatLink words={expiredText(leadId)} style={button}>Message me on WhatsApp</ChatLink>
      </Card>
    );
  }

  if (screen === "no_quiz") {
    return (
      <Card
        title="We could not match this link to your answers."
        line="Please take the short quiz first. You can pick your call time after it."
        note="Already booked? Open the link in your booking message, or reply there and I will sort it out."
      >
        <a href="/decode/quiz" style={button}>Take the quiz →</a>
      </Card>
    );
  }

  if (screen === "try_again") {
    return (
      <Card title="Please try again in a minute">
        <button type="button" onClick={onAskAgain} style={button}>Check again</button>
      </Card>
    );
  }

  return null;
}

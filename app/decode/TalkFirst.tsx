import { WHATSAPP_HREF, homeTalkHref, openOnTap } from "../../lib/business-whatsapp";

/**
 * "Talk at home first.": the card the score screen (ScoreReport.tsx) shows in
 * place of the call times and the booking button to a woman who decides with
 * someone at home and will come to the call alone.
 *
 * The first button opens WhatsApp with a message she sends from her own phone.
 * The page's own link carries no words; they are added when she taps, with
 * `range`, the amount she chose in the quiz, which is not shown on the card.
 * The second button shows her the times, whether or not she used the first.
 *
 * The look is in premium/score-scale.css.
 */
export default function TalkFirst({ range, onTimes }: { range?: string; onTimes(): void }) {
  return (
    <div className="scale-call scale-talk">
      <h3>Talk at home first.</h3>
      <p>You decide this together. Tell them the amount now, so the call can end with a clear answer.</p>
      <a
        href={WHATSAPP_HREF}
        onClick={(e) => openOnTap(e, homeTalkHref(range))}
        target="_blank"
        rel="noopener noreferrer"
        className="scale-cta"
        style={{ color: "#140b0d", textDecoration: "none" }}
      >
        Send it on WhatsApp
      </a>
      <button type="button" className="scale-cta scale-cta--quiet" onClick={onTimes}>
        We have talked. Show me the times
      </button>
    </div>
  );
}

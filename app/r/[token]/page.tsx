/**
 * /r/<token> — her post-call roadmap: the 12 weeks, how progress is tracked,
 * what she gets, and the price he said with the payment link for exactly that
 * price. Private: the token is 32 random bytes, the page is noindex and sends
 * no referrer, and it answers 404 for an unknown token, before the price is
 * set and after PAGE_DAYS (lib/roadmap roadmapForPage). Her name and number
 * are never on it or in its address.
 *
 * Every sentence comes from lib/roadmap-copy through lib/roadmap-html; the
 * payment link is read live from the saved links, so a link he replaces
 * reaches every open page. "Download PDF" prints the page (print styles
 * below: A4, the button hidden, the link written out under the pay button).
 *
 * A link preview (WhatsApp's card under the message), a crawler or a prefetch
 * (lib/blocker-map countsAsOpen false) gets the page's title alone: no price,
 * no link, no date. Her first real open is recorded after the response
 * (after()), and a failed write never touches her page.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { getLedgerDb } from "@/lib/ledger";
import { readPaymentLinks } from "@/lib/payment-links";
import { OPEN_IN_BROWSER, countsAsOpen } from "@/lib/blocker-map";
import { markRoadmapOpened, roadmapForPage } from "@/lib/roadmap";
import { roadmapView, type RoadmapView } from "@/lib/roadmap-html";
import { COPY } from "@/lib/roadmap-copy";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { deskFontVariables } from "@/app/fonts/desk";
import PrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: COPY.pageTitle,
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

const CSS = `
.rm{--paper:#FBF7F0;--sunk:#F5EEE3;--hair:#EDE3D8;--ink:#22090F;--ink2:#5B4E48;--ink3:#76665F;
  --red:#B01030;--redH:#9A0D29;--redP:#860B23;--wine:#8A1C34;--wineD:#4F0716;--green:#1B7F52;--marker:#FFD75E;
  --ease:cubic-bezier(.16,1,.3,1);
  background:var(--paper);color:var(--ink);min-height:100vh;
  font-family:var(--f-sans),Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.rm ::selection{background:var(--marker);color:var(--ink)}
.rm :focus-visible{outline:3px solid var(--red);outline-offset:3px;border-radius:8px}
.rm-sheet{max-width:620px;margin:0 auto;padding:18px 20px 44px}

.rm-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--hair)}
.rm-coach{display:flex;align-items:center;gap:10px;min-width:0}
.rm-coach img{width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid var(--red);flex:none}
.rm-coach b{display:block;font-size:14px;font-weight:600;line-height:1.25;white-space:nowrap}
.rm-coach span{display:block;font-size:13px;line-height:1.3;color:var(--ink3)}
.rm-dl{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:40px;padding:0 12px;border-radius:999px;
  border:1px solid var(--hair);background:transparent;color:var(--wine);font:600 13px/1 var(--f-sans),Inter,sans-serif;cursor:pointer;
  transition:border-color .2s var(--ease),background-color .2s var(--ease)}
.rm-dl:hover{border-color:var(--wine);background:var(--sunk)}

.rm-title{font-family:var(--f-serif),Poppins,sans-serif;font-weight:700;font-size:34px;line-height:1.08;letter-spacing:-.02em;
  color:var(--wineD);margin:30px 0 8px;text-wrap:balance}
.rm-title mark{color:inherit;background:linear-gradient(transparent 56%,var(--marker) 56%,var(--marker) 92%,transparent 92%);padding:0 2px;white-space:nowrap}
.rm-prepared{font-size:14px;color:var(--ink3);margin:0 0 18px}
.rm-thanks{font-size:17px;line-height:1.55;color:var(--ink2);margin:0;max-width:60ch}

.rm-sec{margin-top:44px}
.rm-sec h2{font-family:var(--f-serif),Poppins,sans-serif;font-weight:700;font-size:22px;line-height:1.2;letter-spacing:-.01em;color:var(--wineD);margin:0 0 16px}

.rm-strip{font-variant-numeric:tabular-nums}
.rm-row{display:grid;grid-template-columns:76px repeat(12,minmax(0,1fr));align-items:center;position:relative;height:34px}
.rm-row.rm-wk{height:22px}
.rm-row:not(.rm-wk)::before{content:"";position:absolute;left:76px;right:0;top:50%;height:1px;background:var(--hair)}
.rm-lab{font-size:13px;font-weight:600;color:var(--ink2)}
.rm-wk .rm-c{font-size:11px;font-weight:600;color:var(--ink3)}
.rm-c{display:flex;justify-content:center;align-items:center;position:relative;z-index:1}
.rm-plan{width:24px;height:24px;border-radius:7px;background:var(--red);color:#fff;font:700 12px/24px var(--f-serif),Poppins,sans-serif;text-align:center}
.rm-review{width:13px;height:13px;border-radius:50%;border:2px solid var(--wine);background:var(--paper)}
.rm-check{width:7px;height:7px;border-radius:50%;background:var(--green)}
.rm-counts{font-size:13px;line-height:1.5;color:var(--ink3);margin:14px 0 0}

.rm-steps{margin:22px 0 0;border-top:1px solid var(--hair)}
.rm-steps>div{display:grid;grid-template-columns:108px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid var(--hair)}
.rm-steps dt{font-size:13px;font-weight:600;line-height:1.45;color:var(--wine)}
.rm-steps dd{margin:0;font-size:15px;line-height:1.45;color:var(--ink2)}
.rm-steps dd b{color:var(--ink);font-weight:600}
.rm-note{font-size:14px;line-height:1.5;color:var(--ink2);margin:14px 0 0}

.rm-track{display:grid;gap:18px}
.rm-track p{font-size:13px;font-weight:600;color:var(--ink3);margin:0 0 8px}
.rm-chips{display:flex;flex-wrap:wrap;gap:8px;list-style:none;margin:0;padding:0}
.rm-chips li{font-size:14px;font-weight:500;line-height:1;color:var(--green);border:1px solid #B9D8C9;background:#F1F8F4;border-radius:999px;padding:8px 12px}

.rm-nothing{background:var(--sunk);border:1px solid var(--hair);border-radius:16px;padding:22px 20px}
.rm-nothing h2{margin-bottom:12px}
.rm-nothing p{margin:0;font-size:16px;line-height:1.55;color:var(--ink2)}
.rm-nothing p+p{margin-top:10px}

.rm-list{list-style:none;margin:0;padding:0;display:grid;gap:11px}
.rm-list li{display:grid;grid-template-columns:20px 1fr;gap:10px;font-size:15px;line-height:1.45}
.rm-list svg{margin-top:2px;color:var(--red)}
.rm-extras{margin-top:22px}
.rm-extras h3{font-size:13px;font-weight:600;color:var(--ink3);margin:0 0 10px}
.rm-extras svg{color:var(--green)}

.rm-price{margin-top:48px;background:#fff;border:1px solid var(--hair);border-radius:20px;padding:24px 20px 20px;
  box-shadow:0 14px 34px -20px rgba(79,7,22,.38)}
.rm-price h2{margin-bottom:6px}
.rm-amount{font-family:var(--f-serif),Poppins,sans-serif;font-weight:700;font-size:44px;line-height:1.05;letter-spacing:-.02em;margin:0;font-variant-numeric:tabular-nums}
.rm-amount span{background:linear-gradient(transparent 60%,var(--marker) 60%,var(--marker) 93%,transparent 93%);padding:0 3px}
.rm-caption{font-size:15px;color:var(--ink2);margin:6px 0 20px}
.rm-pay{display:flex;align-items:center;justify-content:center;gap:8px;min-height:54px;border-radius:14px;padding:0 18px;
  background:var(--red);color:#fff;font:600 17px/1.2 var(--f-sans),Inter,sans-serif;text-decoration:none;
  box-shadow:0 8px 18px -10px rgba(176,16,48,.7);transition:background-color .2s var(--ease),transform .2s var(--ease)}
.rm-pay:hover{background:var(--redH)}
.rm-pay:active{background:var(--redP);transform:translateY(1px)}
.rm-payurl{display:none}
.rm-paynote{font-size:13px;color:var(--ink3);margin:10px 0 0;text-align:center}
.rm-inst{font-size:14px;line-height:1.5;color:var(--ink2);margin:16px 0 0}
.rm-nolink{font-size:16px;line-height:1.5;margin:0}
.rm-terms{display:flex;flex-wrap:wrap;gap:6px 18px;margin:18px 0 0;padding-top:14px;border-top:1px solid var(--hair);font-size:13px}
.rm-terms a{color:var(--wine);text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px}
.rm-terms a:hover{color:var(--wineD)}
.rm-foot{font-size:12px;line-height:1.5;color:var(--ink3);margin:28px auto 0;max-width:44ch;text-align:center}

@media (max-width:359px){
  .rm-coach b{white-space:normal}
}
@media (min-width:640px){
  .rm-sheet{padding:28px 32px 56px}
  .rm-coach b{font-size:15px}
  .rm-dl{font-size:14px;padding:0 14px}
  .rm-title{font-size:44px;margin-top:40px}
  .rm-sec{margin-top:52px}
  .rm-row{grid-template-columns:96px repeat(12,minmax(0,1fr))}
  .rm-row:not(.rm-wk)::before{left:96px}
  .rm-steps>div{grid-template-columns:140px 1fr}
  .rm-price{padding:30px 28px 24px}
}

@page{size:A4;margin:14mm 16mm}
@media print{
  .rm{background:#fff;min-height:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .rm-sheet{max-width:none;padding:0}
  .rm-dl{display:none}
  .rm-title{font-size:32px;margin-top:16px}
  .rm-thanks{font-size:15px}
  .rm-sec{margin-top:20px;break-inside:avoid}
  .rm-sec h2{font-size:19px;margin-bottom:10px}
  .rm-row{height:28px}
  .rm-steps{margin-top:14px}
  .rm-steps>div{padding:7px 0}
  .rm-steps dd{font-size:13.5px}
  .rm-steps>div,.rm-list li{break-inside:avoid}
  .rm-nothing{padding:14px 18px}
  .rm-nothing p{font-size:14px}
  .rm-list{gap:6px}
  .rm-list li{font-size:14px}
  .rm-extras{margin-top:14px}
  .rm-price{margin-top:22px;padding:18px 20px;box-shadow:none;break-inside:avoid}
  .rm-amount{font-size:36px}
  .rm-caption{margin-bottom:14px}
  .rm-pay{box-shadow:none}
  .rm-payurl{display:block;font-size:11px;color:var(--ink3);margin:8px 0 0;word-break:break-all;text-align:center}
  .legal-footer{display:none}
}
`;

function Check() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3.5 9.5 7.25 13 14.5 5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const MARK_IN_TITLE = "12-week";

/**
 * Her page's content as of this request, or null for 404. `preview`: the
 * request is not her opening it, so nothing more is read.
 */
async function loadView(token: string): Promise<RoadmapView | "preview" | null> {
  const db = await getLedgerDb();
  if (!db) return null;
  const page = await roadmapForPage(db, token, Date.now());
  if (!page) return null;

  const h = await headers();
  if (!countsAsOpen(h.get("user-agent"), h.get("sec-purpose") ?? h.get("purpose"))) return "preview";
  if (page.openedAt === null) {
    after(() =>
      markRoadmapOpened(db, token, Date.now()).catch((err) =>
        console.error("[roadmap] opened_at not written:", err instanceof Error ? err.message : String(err)),
      ),
    );
  }
  return roadmapView({ price: page.price, extras: page.extras, callAt: page.callAt, links: await readPaymentLinks(db) });
}

export default async function RoadmapPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = await loadView(token);
  if (!v) notFound();
  if (v === "preview") {
    return (
      <div className={`${deskFontVariables} rm`}>
        <style>{CSS}</style>
        <main className="rm-sheet">
          <h1 className="rm-title">{COPY.pageTitle}</h1>
          <p>{OPEN_IN_BROWSER}</p>
        </main>
      </div>
    );
  }
  const [before, rest] = v.title.includes(MARK_IN_TITLE) ? v.title.split(MARK_IN_TITLE) : [v.title, null];

  return (
    <div className={`${deskFontVariables} rm`}>
      <style>{CSS}</style>
      <main className="rm-sheet">
        <header className="rm-head">
          <div className="rm-coach">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={COACH_IMAGE} alt="" width={42} height={42} />
            <div>
              <b>{COACH_NAME}</b>
              <span>{v.coachRole}</span>
            </div>
          </div>
          <PrintButton label={v.download} />
        </header>

        <h1 className="rm-title">
          {rest === null ? (
            before
          ) : (
            <>
              {before}
              <mark>{MARK_IN_TITLE}</mark>
              {rest}
            </>
          )}
        </h1>
        <p className="rm-prepared">{v.prepared}</p>
        <p className="rm-thanks">{v.thanks}</p>

        <section className="rm-sec" aria-labelledby="rm-map">
          <h2 id="rm-map">{v.map.title}</h2>
          <div className="rm-strip" role="img" aria-label={v.map.stripLabel}>
            <div className="rm-row rm-wk" aria-hidden="true">
              <span />
              {v.map.weeks.map((w) => (
                <span key={w} className="rm-c">
                  {w}
                </span>
              ))}
            </div>
            {v.map.rows.map((row) => (
              <div key={row.kind} className="rm-row" aria-hidden="true">
                <span className="rm-lab">{row.label}</span>
                {row.cells.map((c) => (
                  <span key={c.week} className="rm-c">
                    {c.mark === null ? null : row.kind === "plan" ? (
                      <span className="rm-plan">{c.mark}</span>
                    ) : (
                      <span className={row.kind === "review" ? "rm-review" : "rm-check"} />
                    )}
                  </span>
                ))}
              </div>
            ))}
          </div>
          <p className="rm-counts">{v.map.counts}</p>
          <dl className="rm-steps">
            {v.map.steps.map((s) => (
              <div key={s.what}>
                <dt>{s.when}</dt>
                <dd>
                  <b>{s.what}.</b> {s.detail}
                </dd>
              </div>
            ))}
          </dl>
          <p className="rm-note">{v.map.calls}</p>
        </section>

        <section className="rm-sec" aria-labelledby="rm-track">
          <h2 id="rm-track">{v.track.title}</h2>
          <div className="rm-track">
            {v.track.groups.map((g) => (
              <div key={g.label}>
                <p>{g.label}</p>
                <ul className="rm-chips">
                  {g.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="rm-sec rm-nothing" aria-labelledby="rm-nothing">
          <h2 id="rm-nothing">{v.nothing.title}</h2>
          {v.nothing.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>

        <section className="rm-sec" aria-labelledby="rm-get">
          <h2 id="rm-get">{v.get.title}</h2>
          <ul className="rm-list">
            {v.get.standard.map((item) => (
              <li key={item}>
                <Check />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          {v.get.extras.length > 0 && (
            <div className="rm-extras">
              <h3>{v.get.extrasTitle}</h3>
              <ul className="rm-list">
                {v.get.extras.map((item) => (
                  <li key={item}>
                    <Check />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="rm-sec rm-price" aria-labelledby="rm-price">
          <h2 id="rm-price">{v.price.title}</h2>
          <p className="rm-amount">
            <span>{v.price.amount}</span>
          </p>
          <p className="rm-caption">{v.price.caption}</p>
          {v.price.payUrl ? (
            <>
              <a className="rm-pay" href={v.price.payUrl} rel="noreferrer">
                {v.price.payLabel}
              </a>
              <p className="rm-payurl">{v.price.payUrl}</p>
              <p className="rm-paynote">{v.price.payNote}</p>
            </>
          ) : (
            <p className="rm-nolink">{v.price.noLink}</p>
          )}
          {v.price.instalment && <p className="rm-inst">{v.price.instalment}</p>}
          <p className="rm-terms">
            <a href="/terms-of-service" target="_blank" rel="noopener">
              {v.price.termsLabel}
            </a>
            <a href="/refund-policy" target="_blank" rel="noopener">
              {v.price.refundLabel}
            </a>
          </p>
        </section>

        <p className="rm-foot">{v.footer}</p>
      </main>
    </div>
  );
}

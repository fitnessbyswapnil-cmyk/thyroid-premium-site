/**
 * lib/onboarding-letter-html.ts — PURE. A LetterModel (lib/onboarding-letter.ts)
 * as the full HTML of the client onboarding letter: two A4 pages, ready for
 * the PDF worker (workers/pdf) to print and for the Letters tab to preview in
 * an <iframe srcdoc>.
 *
 * Page 1 welcomes her and confirms the plan: her details, her starting point
 * from the quiz, and the five deliverables. Page 2 is the payment summary,
 * the balance notice when one is due, the first dates, the signature and the
 * links to the three policies.
 *
 * WHAT THE RENDERER ALLOWS
 * The thyroid-pdf worker lets the browser reach only fonts.googleapis.com and
 * fonts.gstatic.com. So the fonts are Google Fonts, the monogram is inline
 * SVG and the photo is a data URI (lib/onboarding-letter-photo.ts).
 *
 * EVERYTHING TYPED IS ESCAPED
 * Every value from the model goes through esc(), so a "<" in a name prints as
 * a "<" and nothing typed into the form can run in the renderer's browser.
 *
 * THE FIT SCRIPT
 * The same as lib/summary-html.ts: once the page has loaded and its fonts are
 * in, any page whose content is taller than its sheet is zoomed down
 * uniformly until it fits, never below 80%, and <html data-fit> is set. The
 * worker waits for that mark before printing.
 */
import type { LetterModel, LetterRow, LetterStep } from "./onboarding-letter.ts";
import { esc } from "./summary-html.ts";
import { COACH_PHOTO_DATA_URI } from "./onboarding-letter-photo.ts";

const FONTS =
  "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500&display=swap";

const COACH = {
  name: "Swapnil Umbarkar",
  brand: "Heal Thyroid with Swapnil",
  credentials: "ACE · INFS · BLS · AIHM certified · Thyroid Fat-Loss Coach for Busy Professionals",
  contact: "WhatsApp 91043 93630 · @heal_thyroid_with_swapnil",
  footer: "Swapnil Umbarkar · ACE · INFS · BLS · AIHM certified · Thyroid Fat-Loss Coach",
};

const CSS = `
  :root{
    --paper:#FBF7F0; --card:#FFFDF9; --ink:#2A1430; --ink2:#56465A; --ink3:#8B7D8C;
    --gold:#A8822F; --goldL:#F3E9D4; --sand:#F3ECE0; --rule:#E6DCCD;
    --red:#A3261F; --redL:#FBECEA; --redB:#E9BDB8;
    --b:"Plus Jakarta Sans","Helvetica Neue",Arial,sans-serif;
    --m:"IBM Plex Mono",ui-monospace,monospace;
  }
  @page{size:A4;margin:0}
  *{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  html,body{background:var(--paper)}
  body{font-family:var(--b);color:var(--ink);-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
  a{color:inherit}
  .page{width:210mm;height:297mm;background:var(--paper);padding:14mm 16mm 11mm;
        display:flex;flex-direction:column;overflow:hidden;position:relative;break-after:page}
  .page:last-of-type{break-after:auto}
  .page>*{flex:0 0 auto}
  @media screen{body{background:#8c8681;padding:20px 0}.page{margin:0 auto 26px;box-shadow:0 10px 40px rgba(0,0,0,.3)}}

  /* header */
  .hd{display:flex;justify-content:space-between;align-items:center;gap:18px;
      padding-bottom:12px;border-bottom:1.5px solid var(--gold)}
  .brand{display:flex;align-items:center;gap:11px}
  .brand svg{width:44px;height:44px;flex:0 0 44px;display:block}
  .wm b{display:block;font-size:14px;font-weight:800;letter-spacing:.2em;line-height:1.15}
  .wm span{display:block;font-size:9.5px;font-weight:700;letter-spacing:.32em;color:var(--gold);margin-top:3px}
  .hr{text-align:right}
  .hr .k{font-size:15px;font-weight:700;letter-spacing:-.01em}
  .hr .d{font-size:10.5px;color:var(--ink3);margin-top:3px;letter-spacing:.02em}

  /* section furniture */
  .eb{font-size:9.5px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;color:var(--gold);margin-bottom:8px}
  h1{font-size:30px;font-weight:800;letter-spacing:-.025em;line-height:1.1}
  .welcome{margin-top:20px}
  .welcome h1{margin-bottom:12px}
  .dear{font-size:13.5px;font-weight:700;margin-bottom:5px}
  .lead{font-size:12.5px;line-height:1.55;color:var(--ink2)}
  .note{font-size:12.5px;line-height:1.55;color:var(--ink);margin-top:8px;padding-left:11px;border-left:2px solid var(--goldL)}
  .sec{margin-top:16px}

  /* details grid */
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--rule);
        border:1px solid var(--rule);border-radius:10px;overflow:hidden}
  .cell{background:var(--card);padding:8px 13px 9px}
  .cell.wide{grid-column:1/-1}
  .lb{font-size:8px;font-weight:800;letter-spacing:.17em;text-transform:uppercase;color:var(--gold)}
  .vl{font-size:12.5px;font-weight:600;margin-top:3px;line-height:1.3;overflow-wrap:anywhere}

  /* starting point */
  .sp{background:var(--sand);border-left:3px solid var(--gold);border-radius:8px;padding:10px 14px 11px}
  .sp .eb{margin-bottom:6px}
  .spl{display:grid;grid-template-columns:44mm 1fr;gap:4px 12px;font-size:11.5px;line-height:1.35}
  .spl dt{color:var(--ink3);font-weight:600}
  .spl dd{color:var(--ink);font-weight:600}

  /* deliverables */
  .dvs{display:flex;flex-direction:column;gap:7px}
  .dv{display:flex;gap:12px;align-items:flex-start;background:var(--card);border:1px solid var(--rule);
      border-radius:12px;padding:9px 14px 10px}
  .dv .n{flex:0 0 24px;width:24px;height:24px;border-radius:50%;background:var(--gold);color:var(--paper);
         font-size:11.5px;font-weight:800;display:flex;align-items:center;justify-content:center;margin-top:1px}
  .dv b{display:block;font-size:12.5px;font-weight:700;letter-spacing:-.005em}
  .dv p{font-size:10.75px;line-height:1.42;color:var(--ink2);margin-top:2px}

  /* footer */
  .ft{margin-top:auto;padding-top:9px;border-top:1px solid var(--rule);display:flex;justify-content:space-between;
      align-items:baseline;gap:16px;font-size:8.5px;color:var(--ink3);letter-spacing:.03em}
  .ft .pg{font-weight:700;color:var(--gold);letter-spacing:.12em}
  .p1 .dvs{margin-bottom:12px}

  /* payment table */
  .tw{border:1px solid var(--rule);border-radius:10px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th{background:var(--ink);color:var(--paper);font-size:8.5px;font-weight:700;letter-spacing:.16em;
     text-transform:uppercase;text-align:left;padding:9px 12px}
  td{padding:9px 12px;border-top:1px solid var(--rule);background:var(--card);vertical-align:middle;line-height:1.3}
  th.r,td.r{text-align:right;white-space:nowrap}
  td.dt{white-space:nowrap;color:var(--ink2)}
  td.it{font-weight:600}
  td.rf{color:var(--ink2)}
  td.rf.m{font-family:var(--m);font-size:9.5px;letter-spacing:-.01em;overflow-wrap:anywhere}
  tr.total td{background:var(--sand);font-weight:800}
  tr.total td.rf{color:var(--ink)}
  tr.bal td{background:var(--redL);color:var(--red);font-weight:800}

  /* balance notice */
  .due{border:1.5px solid var(--redB);background:var(--redL);border-radius:10px;padding:11px 15px}
  .due b{display:block;font-size:12.5px;color:var(--red);font-weight:800;margin-bottom:3px}
  .due p{font-size:11.25px;line-height:1.5;color:#6E2A24}

  /* what happens next */
  .steps{display:grid;gap:9px}
  .st{background:var(--card);border:1px solid var(--rule);border-radius:10px;padding:10px 12px 11px}
  .st .w{font-size:8.5px;font-weight:800;letter-spacing:.15em;color:var(--gold)}
  .st b{display:block;font-size:13px;font-weight:800;margin-top:5px;letter-spacing:-.01em}
  .st p{font-size:10.5px;line-height:1.35;color:var(--ink2);margin-top:2px}
  .st.alert{background:var(--redL);border-color:var(--redB)}
  .st.alert .w,.st.alert b,.st.alert p{color:var(--red)}
  .st.alert p{font-weight:700}

  /* close and signature */
  .close p{font-size:12.5px;line-height:1.55;color:var(--ink2)}
  .close .wr{margin-top:10px;color:var(--ink);font-weight:600}
  .sig{display:flex;align-items:center;gap:14px;margin-top:12px}
  .sig img{width:66px;height:66px;flex:0 0 66px;border-radius:50%;border:2px solid var(--gold);padding:2px;
           background:var(--paper);object-fit:cover;display:block}
  .sig b{display:block;font-size:15px;font-weight:800;letter-spacing:-.01em}
  .sig .br{font-size:11px;font-weight:700;color:var(--gold);margin-top:1px}
  .sig .cr{font-size:9.5px;color:var(--ink2);margin-top:3px;line-height:1.35}
  .sig .ct{font-size:9.5px;color:var(--ink3);margin-top:2px}
  .links{margin-top:16px;padding-top:10px;border-top:1px dashed var(--rule)}
  .links .l{font-size:10.5px;font-weight:600}
  .links .l a{color:var(--ink);text-decoration:underline;text-decoration-color:var(--gold);text-underline-offset:2px}
  .links .u{font-family:var(--m);font-size:8px;color:var(--ink3);margin-top:3px;line-height:1.5;overflow-wrap:anywhere}
  .links .u a{text-decoration:none}
  .p2 .links{margin-bottom:10px}
`;

// Runs in the renderer once the fonts are in; the same as lib/summary-html.ts.
const FIT = `
(function () {
  var MIN = 0.8;
  function zoom(p, z) {
    p.style.zoom = z === 1 ? "" : String(z);
    p.style.width = z === 1 ? "" : "calc(210mm / " + z + ")";
    p.style.height = z === 1 ? "" : "calc(297mm / " + z + ")";
  }
  function fits(p) { return p.scrollHeight <= p.clientHeight; }
  function fit() {
    var pages = document.querySelectorAll(".page");
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i], z = 1;
      zoom(p, 1);
      if (!fits(p)) {
        var lo = MIN, hi = 1;
        zoom(p, lo);
        if (fits(p)) {
          for (var n = 0; n < 7; n++) {
            var mid = (lo + hi) / 2;
            zoom(p, mid);
            if (fits(p)) lo = mid; else hi = mid;
          }
          zoom(p, lo);
        }
        z = lo;
      }
      p.setAttribute("data-zoom", z.toFixed(3));
      p.setAttribute("data-overflow", String(Math.max(0, p.scrollHeight - p.clientHeight)));
    }
    document.documentElement.setAttribute("data-fit", "1");
  }
  function afterFonts() {
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(fit, fit);
  }
  if (document.readyState === "complete") afterFonts();
  else window.addEventListener("load", afterFonts);
})();
`;

/** A plum disc with a gold ring and a gold thyroid (butterfly) glyph. */
export const MONOGRAM_SVG = `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="24" cy="24" r="24" fill="#2A1430"/>
  <circle cx="24" cy="24" r="21" fill="none" stroke="#A8822F" stroke-width="0.9"/>
  <g fill="#C9A24A">
    <path d="M22.6 26.2c-1.1 5.6-4.3 8.8-7.6 8.3-3.4-.5-4.6-5-3.6-10.2 1-5.3 3.9-9.9 6.9-9.6 2.6.3 4.4 3.8 4.6 7.6z"/>
    <path d="M25.4 26.2c1.1 5.6 4.3 8.8 7.6 8.3 3.4-.5 4.6-5 3.6-10.2-1-5.3-3.9-9.9-6.9-9.6-2.6.3-4.4 3.8-4.6 7.6z"/>
    <rect x="20.6" y="25.4" width="6.8" height="3.6" rx="1.8"/>
  </g>
  <path d="M24 13.2v6.4" stroke="#C9A24A" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

function header(m: LetterModel): string {
  return `
  <header class="hd">
    <div class="brand">${MONOGRAM_SVG}<div class="wm"><b>HEAL THYROID</b><span>WITH SWAPNIL</span></div></div>
    <div class="hr"><div class="k">Onboarding Letter</div>${m.letterDate ? `<div class="d">${esc(m.letterDate)}</div>` : ""}</div>
  </header>`;
}

function footer(page: string): string {
  return `
  <footer class="ft"><span>${esc(COACH.footer)}</span><span class="pg">${page}</span></footer>`;
}

/** His note keeps its line breaks. */
const multiline = (s: string) => esc(s).replace(/\n/g, "<br>");

function pageOne(m: LetterModel): string {
  const cells = m.details
    .map((d, i) => {
      const wide = i === m.details.length - 1 && m.details.length % 2 === 1;
      return `      <div class="cell${wide ? " wide" : ""}"><div class="lb">${esc(d.label)}</div><div class="vl">${esc(d.value)}</div></div>`;
    })
    .join("\n");

  const startingPoint = m.startingPoint.length
    ? `
  <div class="sec sp">
    <div class="eb">&mdash; Your starting point</div>
    <dl class="spl">
${m.startingPoint.map((l) => `      <dt>${esc(l.label)}</dt><dd>${esc(l.value)}</dd>`).join("\n")}
    </dl>
  </div>`
    : "";

  return `
<section class="page p1">${header(m)}

  <div class="welcome">
    <div class="eb">&mdash; Welcome</div>
    <h1>Welcome aboard${m.firstName ? `, ${esc(m.firstName)}` : ""}</h1>
    <p class="dear">${esc(m.greeting)}</p>
    <p class="lead">${esc(m.intro)}</p>${m.note ? `
    <p class="note">${multiline(m.note)}</p>` : ""}
  </div>

  <div class="sec">
    <div class="grid">
${cells}
    </div>
  </div>
${startingPoint}

  <div class="sec">
    <div class="eb">&mdash; Your deliverables</div>
    <div class="dvs">
${m.deliverables.map((d) => `      <div class="dv"><span class="n">${esc(d.n)}</span><div><b>${esc(d.title)}</b><p>${esc(d.body)}</p></div></div>`).join("\n")}
    </div>
  </div>
${footer("01 / 02")}
</section>`;
}

function row(r: LetterRow): string {
  const cls = r.kind === "total" ? ' class="total"' : r.kind === "balance" ? ' class="bal"' : "";
  const refCls = r.kind === "payment" && r.ref !== "—" ? "rf m" : "rf";
  return `        <tr${cls}><td class="it">${esc(r.item)}</td><td class="dt">${esc(r.date)}</td><td class="${refCls}">${esc(r.ref)}</td><td class="r">${esc(r.amount)}</td></tr>`;
}

function step(s: LetterStep): string {
  return `      <div class="st${s.alert ? " alert" : ""}"><div class="w">${esc(s.when)}</div><b>${esc(s.title)}</b><p>${esc(s.body)}</p></div>`;
}

function pageTwo(m: LetterModel): string {
  const notice = m.balanceNotice
    ? `
  <div class="sec due">
    <b>Balance due by ${esc(m.balanceDueLong)}</b>
    <p>${esc(m.balanceNotice)}</p>
  </div>`
    : "";

  const steps = m.steps.length
    ? `
  <div class="sec">
    <div class="eb">&mdash; What happens next</div>
    <div class="steps" style="grid-template-columns:repeat(${m.steps.length},1fr)">
${m.steps.map(step).join("\n")}
    </div>
  </div>`
    : "";

  const links = m.links
    .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`)
    .join(" &nbsp;&middot;&nbsp; ");
  const urls = m.links
    .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.url.replace(/^https:\/\//, ""))}</a>`)
    .join(" &nbsp;&middot;&nbsp; ");

  return `
<section class="page p2">${header(m)}

  <div class="welcome">
    <div class="eb">&mdash; Payment</div>
    <h1>Your payment summary</h1>
  </div>

  <div class="sec tw">
    <table>
      <thead><tr><th style="width:30%">Item</th><th style="width:20%">Date</th><th>Reference</th><th class="r" style="width:17%">Amount</th></tr></thead>
      <tbody>
${m.rows.map(row).join("\n")}
      </tbody>
    </table>
  </div>
${notice}
${steps}

  <div class="sec close">
    <p>I&rsquo;m looking forward to working with you. Message me on WhatsApp any time you need help.</p>
    <p class="wr">Warm regards,</p>
    <div class="sig">
      <img src="${COACH_PHOTO_DATA_URI}" alt="${esc(COACH.name)}">
      <div>
        <b>${esc(COACH.name)}</b>
        <div class="br">${esc(COACH.brand)}</div>
        <div class="cr">${esc(COACH.credentials)}</div>
        <div class="ct">${esc(COACH.contact)}</div>
      </div>
    </div>
  </div>

  <div class="links">
    <div class="l">${links}</div>
    <div class="u">${urls}</div>
  </div>
${footer("02 / 02")}
</section>`;
}

export function onboardingLetterHtml(m: LetterModel): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Onboarding Letter &middot; ${esc(m.fullName)}</title>
<link rel="stylesheet" href="${FONTS}">
<style>${CSS}</style>
</head>
<body>
${pageOne(m)}
${pageTwo(m)}
<script>${FIT}</script>
</body>
</html>
`;
}

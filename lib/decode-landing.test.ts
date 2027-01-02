/**
 * Guards on the /decode landing page that a unit test can actually hold.
 *
 * These are source-text assertions, which is unusual here — the rest of the
 * suite tests pure modules. They exist because the two things below have
 * already gone wrong once each, silently, and neither shows up in a build:
 *
 *  1. The three CTAs drifted apart. The sticky bar said "Schedule my…" with no
 *     price while the hero said "Book my… ₹299", so the last thing a visitor
 *     saw before deciding disagreed with the ad that brought her, and the
 *     price — which is what qualifies the click — was missing from it.
 *  2. A client's occupation tag is exactly the kind of detail that gets
 *     "helpfully" filled in. The rule is absolute: names, weights, timeframes
 *     and occupations are never invented, so a card without a confirmed
 *     occupation ships with no pill at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COST_LINE } from "../app/decode/cost-line.ts";
import { FIRST_QUESTION } from "../app/decode/first-question.ts";
import { CALL_FEE, CALL_FEE_TEXT } from "../app/lib/pricing.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

/** Source with comments removed. Every "this string is gone" check needs it:
 *  the comments are where the removed string is quoted and explained, and a
 *  test that forbids explaining a decision is a test that deletes the reason. */
const uncommented = (source: string) =>
  source
    // JSX comments FIRST — stripping /* */ first would leave a bare {} behind
    // and break any assertion that reads across it.
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const rendered = (p: string) => uncommented(read(p));

const PAGE = read("app/decode/page.tsx");
const COACH = read("app/decode/CoachIntro.tsx");
const STICKY = read("app/decode/DecodeStickyCta.tsx");
const WALL = read("app/components/TransformationWall.tsx");

const CTA_LABEL = "Book my 1-1 Thyroid Consultation";
// The consultation went free on 23-Sep-2026 (owner). This was
// "₹299 &middot; 60-min Thyroid Root Cause Session" until then, and
// "Free &middot; 60-min Thyroid Root Cause Session" until 6-Dec-2026 (phase
// 2: the session name meant nothing to her yet; the count is the reason to
// trust it), and "Free &middot; 60-min call &middot; 100+ thyroid women
// coached" until 24-Dec-2026 (owner's brief: she should know before she books
// that the call is free and the coaching is paid). 29-Dec-2026 (owner): the
// call has a fee, and the line says so. The test below still exists for the same
// reason it always did: every CTA must say the same thing about cost, so one
// stale button cannot promise a different offer.
const CTA_SUB = "60-minute call ₹199 · 3-month coaching is separate";
/** A source file with the fee as she reads it. */
const withFee = (source: string) => source.replaceAll("${CALL_FEE_TEXT}", CALL_FEE_TEXT);

/** What she reads in a piece of JSX: no tags, single spaces. */
const plain = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** The hero section of a comment-stripped page source. */
const heroOf = (code: string) =>
  code.slice(code.indexOf('className="decode-hero'), code.indexOf("</section>", code.indexOf('className="decode-hero')));

test("every /decode CTA carries the ad's own label", () => {
  // Since 6-Dec-2026 (phase 2) every Book button on the page is BookButton,
  // so page.tsx writes the pill once; the sticky bar writes its own.
  const labels = [...PAGE.matchAll(/cta-button[\s\S]{0,400}?>\s*\n\s*([^<\n]+)\n/g)]
    .map((m) => m[1].trim());
  assert.ok(labels.length >= 1, "expected the page's Book pill");
  for (const label of labels) assert.equal(label, CTA_LABEL);
  assert.ok(STICKY.includes(CTA_LABEL), "the sticky bar must use the same label");
});

test("a Book button in the hero, after the proof, after the fit list, after the steps and at the end", () => {
  const code = rendered("app/decode/page.tsx");
  // One pill, written once: every other Book button reuses it, so the label
  // and the cost line cannot drift apart inside this file.
  assert.equal((code.match(/className="cta-button/g) ?? []).length, 1, "the pill is written once, in BookButton");
  const uses = (code.match(/<BookButton \/>|<ButtonRow \/>/g) ?? []).length - 1; // minus ButtonRow's own <BookButton />
  assert.ok(uses >= 5, `expected at least 5 Book buttons, found ${uses}`);
  assert.match(PAGE, /<DecodeStickyCta fromTop \/>/, "the sticky bar shows from page load");
});

test("every link goes to the quiz; the policies live once, in the site footer", () => {
  // The page has one job, so it has no menu and no exits. Every link page.tsx
  // and the sticky bar write themselves goes to the quiz. A link written as an
  // expression would slip past the string match below, so expressions are
  // refused outright.
  //
  // 6-Dec-2026: the owner removed the consent line that sat under every Book
  // pill (it cluttered each button). The Terms / No-Refund notice sits
  // in the site-wide legal footer; /decode and its quiz show only the four
  // links there since 24-Dec-2026 (owner; lib/legal/footer.test.ts).
  const hrefs = (src: string) => [...src.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const [file, src] of [["page.tsx", PAGE], ["DecodeStickyCta.tsx", STICKY]]) {
    assert.doesNotMatch(src, /href=\{/, `${file}: write hrefs as plain strings so this test can see them`);
    assert.doesNotMatch(src, /ConsentNote|consent-note/, `${file}: no consent line under the buttons (owner, 6-Dec)`);
  }
  for (const h of [...hrefs(PAGE), ...hrefs(STICKY)]) assert.equal(h, "/decode/quiz");
  assert.doesNotMatch(read("app/decode/DecodeQuiz.tsx"), /ConsentNote|consent-note/, "none in the quiz either");
  assert.match(read("app/components/legal/LegalFooter.tsx"), /legal-footer__notice/, "the notice is in the site footer");
  // Until 6-Dec-2026 /privacy was this page's one exit, in its own small
  // footer. It moved to the site-wide legal footer (app/layout.tsx), which
  // renders under /decode too, so the page carries no second Privacy link.
  assert.ok(!PAGE.includes('"/privacy"'), "Privacy lives in the site footer, not twice on this page");
  assert.match(read("app/layout.tsx"), /<LegalFooter \/>/, "the site footer is mounted in the root layout");
  assert.match(read("app/components/legal/LegalFooter.tsx"), /href="\/privacy"/, "and it carries the privacy link");
  assert.ok(!/"\/decode"/.test(read("lib/tracking-host.ts")), "/decode is a public page, never one the footer skips");
  // The disclaimer stays in /decode's own footer.
  assert.match(
    rendered("app/decode/page.tsx"),
    /<footer[\s\S]*Individual results vary\. Not a substitute for medical advice\.[\s\S]*<\/footer>/,
  );
  // 5-Dec-2026: the certificate thumbnails (CertificateShelf, outside this
  // file) are links to the certificate image itself, the fallback when a tap
  // lands before the page's script or in a browser without <dialog>. They may
  // point at the certificate images and nowhere else.
  const shelf = read("app/decode/CertificateShelf.tsx");
  assert.deepEqual([...new Set([...shelf.matchAll(/href=\{([^}]+)\}/g)].map((m) => m[1]))], ["cert.src"]);
  const certs = read("app/decode/certificates.ts");
  for (const [, src] of certs.matchAll(/src: "([^"]+)"/g)) assert.match(src, /^\/certifications\/hd\/[a-z-]+\.webp$/);
});

test("the one-tap start is one of the quiz's own questions, posted to the quiz", () => {
  // 26-Nov. The page must not carry its own copy of the wording: every option
  // is a stored value and a scoring weight.
  // 9-Dec-2026 (QZ-07), changed on purpose with the page: the <form> is now
  // rendered by OneTapForm, which keeps her tap out of the address
  // (lib/first-answer.test.ts). It is still a GET form to the quiz for a
  // browser without script.
  assert.match(PAGE, /<OneTapForm questionId=\{FIRST_QUESTION\.id\} className="one-tap-form /);
  assert.match(read("app/decode/OneTapForm.tsx"), /<form action="\/decode\/quiz" method="get"/);
  assert.ok(PAGE.includes("FIRST_QUESTION.options.map"), "options come from the shared module");
  // 29-Dec-2026: it follows a video, not a button, so nothing stands before "or".
  assert.equal(plain(PAGE.match(/<p className="one-tap-kicker[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ""), "Start with one tap");
  // The quiz keeps its own literal of the question with this id, wherever it
  // stands in the list; this copy must match it exactly, wording and options.
  const quiz = read("app/decode/DecodeQuiz.tsx");
  const list = quiz.slice(quiz.indexOf("const QUESTIONS: Q[] = ["));
  const entry = list.slice(list.indexOf(`id: "${FIRST_QUESTION.id}"`)).match(/^id: "\w+",\s*q: "([^"]+)",\s*options: \[([^\]]*)\]/);
  assert.ok(entry, `the quiz has no question "${FIRST_QUESTION.id}"`);
  assert.equal(entry[1], FIRST_QUESTION.q);
  assert.deepEqual([...entry[2].matchAll(/"([^"]*)"/g)].map((m) => m[1]), FIRST_QUESTION.options);
  for (const m of (PAGE + read("app/decode/OneTapForm.tsx")).matchAll(/<form action="([^"]+)"/g)) assert.equal(m[1], "/decode/quiz");
});

test("every /decode CTA says the same thing about cost", () => {
  assert.equal(COST_LINE, CTA_SUB, "word for word");
  // One component writes the line, straight under the pill in both places.
  const page = rendered("app/decode/page.tsx");
  const sticky = rendered("app/decode/DecodeStickyCta.tsx");
  assert.match(sticky, /Book my 1-1 Thyroid Consultation[\s\S]{0,400}?<\/a>\s*<CostLine \/>/, "the bar's pill needs its cost line");
  assert.match(page, /function BookButton\(\{ under = <CostLine \/> \}/, "a Book button carries the cost line unless it is given another");
  assert.match(page, /Book my 1-1 Thyroid Consultation[\s\S]{0,400}?<\/a>\s*\{under\}/, "straight under the pill");
  for (const [file, src] of [["page.tsx", page], ["DecodeStickyCta.tsx", sticky]]) {
    assert.doesNotMatch(src, /cta-sub/, `${file}: no second cost line written by hand`);
  }
  // 29-Dec-2026 (owner's brief): the hero's button alone has two lines of its
  // own. They name the same fee, from the same constant, and the same split.
  assert.deepEqual(page.match(/<BookButton under=[^\n]*/g), ["<BookButton under={<HeroNote />} />"], "one exception");
  assert.match(heroOf(page), /<BookButton under=\{<HeroNote \/>\} \/>/, "and it is the hero's");
  const note = page.slice(page.indexOf("function HeroNote()"), page.indexOf("function ButtonRow()"));
  assert.deepEqual(
    [...note.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => plain(m[1].replace(/\{" "\}/g, " ").replace("{CALL_FEE_TEXT}", CALL_FEE_TEXT))),
    ["I go through your blood report with you. 60 minutes, ₹199.", "3-month coaching is separate."],
  );
  const line = rendered("app/decode/CostLine.tsx");
  assert.match(line, /const \[call, coaching\] = COST_LINE\.split\(" · "\);/);
  assert.match(line, /<span className="cta-sub">\s*<span>\{call\}<\/span> <span className="cta-sub__dot">&middot;<\/span> <span>\{coaching\}<\/span>\s*<\/span>/, "the whole line, in order");
});

test("no transformation card carries an occupation nobody confirmed", () => {
  // The competitor page this card design came from puts a pill on every card:
  // ENTREPRENEUR, WORKING PROFESSIONAL, MANAGER. Copying the design does not
  // license copying that, because occupation is a client fact like a name or a
  // weight and only ONE of ours is known — Heenal's own caption already said
  // "IT professional". The other three ship with no pill.
  //
  // Adding a name to CONFIRMED is the deliberate act. Do it only after the
  // owner has actually confirmed that client's occupation.
  // Vaidehi (IT Professional), Surekha (Bank Manager) and Namrata (Homemaker)
  // confirmed by the owner on 26-Nov-2026.
  const CONFIRMED = new Set(["", "IT Professional", "Bank Manager", "Homemaker"]);
  const found = [...WALL.matchAll(/occupation:\s*"([^"]*)"/g)].map((m) => m[1]);
  assert.equal(found.length, 4, "every card must declare the field, even empty");
  for (const occupation of found) {
    assert.ok(
      CONFIRMED.has(occupation),
      `"${occupation}" is not a confirmed occupation — confirm it with the owner before listing it here`,
    );
  }
});

/** Every amount of money in a piece of copy, digits only: "₹20,000" -> "20000". */
const amountsIn = (copy: string) =>
  [...copy.matchAll(/(?:₹|&#8377;|&#x20b9;|\\u20b9|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d+)?\s*(?:k|lakhs?)?\b)/gi)].map((m) =>
    m[1].replace(/[,\s]/g, "").toLowerCase(),
  );

test("the call fee is the only amount on the page and in its share card", () => {
  // Until 24-Dec-2026 a ₹15,000-₹30,000 line sat in page.tsx behind
  // SHOW_PROGRAMME_PRICE, switched off, and this test only checked that the
  // switch existed. The owner's brief that day put ₹20,000 on the page as its
  // one price, in the fit list, the first FAQ answer and the offer block.
  // 28-Dec-2026 (owner): no price on the page at all. The fee depends on her
  // plan and he tells her on the call. 29-Dec-2026 (owner): the call's own fee
  // is on the page, always read from app/lib/pricing.ts, never typed.
  assert.ok(!PAGE.includes("SHOW_PROGRAMME_PRICE"), "the parked price block is gone, not switched on");
  assert.deepEqual(amountsIn(COST_LINE), [String(CALL_FEE)]);
  for (const f of ["app/decode/page.tsx", "app/decode/DecodeStickyCta.tsx", "app/decode/CostLine.tsx", "app/decode/cost-line.ts", "app/decode/CoachIntro.tsx", "app/decode/layout.tsx"]) {
    const code = rendered(f);
    assert.deepEqual(amountsIn(code), [], `${f}: no amount typed`);
    assert.doesNotMatch(code, /₹|&#8377;|&#x20b9;|\\u20b9/i, `${f}: no rupee sign`);
    // A price written without its sign is a price too. The one number in the
    // thousands on this page is a step count.
    const thousands = [...code.matchAll(/\d{1,3}(?:,\d{2,3})+(?: steps)?/g)].map((m) => m[0]);
    assert.deepEqual(thousands, f === "app/decode/page.tsx" ? ["10,000 steps"] : [], `${f}: no bare figure`);
  }
  // The guard itself, both ways.
  assert.deepEqual(amountsIn("₹15,000&ndash;₹30,000, Rs. 299, &#8377;25,000, ₹20k"), ["15000", "30000", "299", "25000", "20k"]);
  assert.deepEqual(amountsIn("10,000 steps, 3 months, 2 parts, hours 40"), []);
});

test("the coaching block says how the 3 months work, and where the fee is told, in the owner's words", () => {
  // 24-Dec-2026 (owner's brief). In the coach band, straight after the coach
  // intro: no band of its own, so the dark and light bands keep their turns.
  // The example report comes before the intro, in the same band.
  const code = rendered("app/decode/page.tsx");
  assert.match(code, /<div className="band-sand">\s*<ReportRead \/>\s*<CoachIntro \/>\s*<section className="coaching-offer [^"]*" aria-labelledby="offer-heading">/);
  const at = code.indexOf('className="coaching-offer');
  const block = code.slice(at, code.indexOf("</section>", at));
  assert.match(block, /<SectionHead id="offer-heading" label="The coaching">/);
  const said = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  assert.equal(said(block.match(/<SectionHead [^>]*>([\s\S]*?)<\/SectionHead>/)?.[1] ?? ""), "How the 3 months work");
  // 28-Dec-2026 (owner): a step for each month, whole and in order, in place
  // of the counted list.
  const months = code.match(/const MONTHS = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
  assert.deepEqual([...months.matchAll(/month: "([^"]+)", h: "([^"]+)", p: "([^"]+)"/g)].map((m) => m.slice(1).join(" ")), [
    "Month 1: Find. We find what is holding the weight, from your reports, food, sleep and routine. Your food and training start here.",
    "Month 2: Move. Every week we look at your weight, inches and energy, and change what is not working.",
    "Month 3: Keep. You learn to hold it through travel, festivals and busy weeks.",
  ]);
  assert.match(
    block,
    /<ol className="offer-months">\s*\{MONTHS\.map\(\(m\) => \(\s*<li key=\{m\.h\}>\s*<h3>\s*<span className="offer-month">\{m\.month\}<\/span> \{m\.h\}\s*<\/h3>\s*<p>\{m\.p\}<\/p>/,
  );
  // His closing line, after the steps and above the week-4 promise.
  assert.equal(
    said(block.match(/<\/ol>\s*<p className="offer-close">([\s\S]*?)<\/p>\s*<div className="offer-foot">/)?.[1] ?? ""),
    "1-to-1 with me. On the call, I show you what your 3 months would look like.",
  );
  // The counts are in the Terms and the after-call roadmap, not on /decode or its quiz.
  for (const dir of ["app/decode", "app/decode/proof", "app/decode/quiz"]) {
    for (const f of readdirSync(join(root, dir)).filter((x) => /\.tsx?$/.test(x))) {
      assert.doesNotMatch(
        rendered(`${dir}/${f}`),
        /onboarding call|\b\d+ (?:[\w-]+ )?(?:diet plans?|training plans?|check-ins?|video reviews?)|WhatsApp support/i,
        `${dir}/${f} counts what the coaching includes`,
      );
    }
  }
  // The fee line ends the block. It was "From ₹20,000 for 3 months. You can
  // pay in 2 parts." until 28-Dec-2026 (owner). Still two spans, one a sentence.
  assert.match(block, /<p className="offer-price">(?:(?!<\/p>)[\s\S])*<\/p>\s*<\/div>/);
  assert.equal(
    said(block.match(/<p className="offer-price">([\s\S]*?)<\/p>/)?.[1] ?? ""),
    "The fee depends on your plan. I tell you on the call.",
  );
  assert.match(block, /<span>The fee depends on your plan\.<\/span> <span>I tell you on the call\.<\/span>/);
  // The block's look, and only on this look. After it come the bold look's
  // sheet, the first screen's, and the quiz's score screen.
  const imports = [...read("app/decode/layout.tsx").matchAll(/^import "(\.\/premium\/[^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports.slice(-5), ["./premium/night-offer.css", "./premium/night-bold.css", "./premium/hero-first.css", "./premium/type-polish.css", "./premium/score-scale.css"]);
  const css = uncommented(read("app/decode/premium/night-offer.css"));
  for (const [, selector] of css.matchAll(/([^{};]+)\{/g)) {
    if (selector.trim().startsWith("@")) continue;
    assert.ok(selector.trim().startsWith(".theme-clinic.decode-premium.look-night "), `${selector.trim()} reaches past /decode`);
  }
  for (const sheet of ["night-bold.css", "hero-first.css", "type-polish.css"]) {
    for (const [, selector] of uncommented(read(`app/decode/premium/${sheet}`)).matchAll(/([^{};]+)\{/g)) {
      if (selector.trim().startsWith("@")) continue;
      assert.ok(selector.trim().startsWith(".theme-clinic.decode-premium.look-night"), `${sheet}: ${selector.trim()} reaches past /decode`);
    }
  }
  assert.doesNotMatch(css, /animation|--n-accent|#dfc28a/i, "nothing moves, and gold stays with buttons, results and progress");
});

test("the page makes a risk-reversal promise, and the old ₹299 stays off it", () => {
  // Until 23-Sep-2026 this pinned the refund sentence from
  // docs/business-handover.md §1 word for word: "Leave the call without knowing
  // your blocker and the ₹299 is refunded." That sentence went with the ₹299.
  // What the test protects is the PROMISE underneath it, which has not
  // changed: she will not leave empty-handed.
  //
  // 6-Dec-2026 (copy cut): this pinned "leave knowing your blocker", the end
  // of the hero's trust line. That line was cut to its first sentence ("No
  // card, nothing to pay."), so the promise is pinned where it now lives: the
  // line under "Three steps to your call" since phase 2 (it sat under "What
  // you leave with" until that became three ticks). Read with comments
  // stripped: the old words are still quoted in a comment, and a pin that a
  // comment can satisfy pins nothing.
  //
  // 7-Dec-2026 (owner): "Even if we never work together, you leave with the
  // answers." went, because it gave away the value of buying (its own test is
  // below). The promise is pinned where it still lives: the hero trust line,
  // which ends "you leave knowing your blocker".
  const code = rendered("app/decode/page.tsx");
  // 24-Dec-2026 (owner: minimal text on the first screen): the trust line left
  // the hero. What she leaves with is said once, under the three steps.
  assert.ok(!code.includes("hero-trust"));
  assert.match(code, /<h3 className="dp-list-card__title">You leave with<\/h3>\s*<MarkList lines=\{GET\} good \/>/);
  // The three ticks, whole. 24-Dec-2026 (owner's brief): the last one was
  // "What your next 90 days should look like".
  const get = code.match(/const GET = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
  assert.deepEqual([...get.matchAll(/"([^"]+)"/g)].map((m) => m[1]), [
    "Your blood report, gone through with you in plain words",
    "Your Root Cause Map",
    "A clear answer on whether my coaching is right for you",
  ]);
  // Comments stripped first: the file explains at length why the ₹299 left and
  // must not come back, and that prose must not itself trip the check.
  const copy = PAGE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.ok(
    !/₹\s*299/.test(copy),
    "a stray ₹299 in the rendered copy names a fee that is not the call's",
  );
  // A method name with a pillar breakdown is the programme's sales material.
  assert.ok((PAGE.match(/T\.H\.Y\.R\.O\.I\.D\./g) ?? []).length <= 1);
});

test("the page keeps its order, and the long argument stays off it", () => {
  // docs/decode-redesign-feeldvibes-style.md. The long page lives at /decode-long.
  //
  // 6-Dec-2026, PHASE 2 (a shorter page): the fit list moved up to sit right
  // after the wall; "Sound familiar", the comparison and the diet loop became
  // one "problem" section; "What you leave with" became three ticks under
  // the steps; "Why now" was cut. Read with comments stripped, so a comment
  // that names a section cannot stand in for it.
  //
  // 7-Dec-2026, THE AAKASH ORDER (owner approved; docs/aakash-varma-
  // framework-plan-2026-12-07.md): who it is for, a headline that names the
  // method, the video right under it, the button, then a lot of proof before
  // any argument: every woman's results, the video stories, the fit list,
  // why the method works (the old problem and method bands, one band), the
  // coach, Hashimoto's, how it works, FAQ, the last button.
  const code = rendered("app/decode/page.tsx");
  //
  // 29-Dec-2026 (owner's brief): one client's video straight after the hero,
  // the one-tap start and the numbers under it, the results, the other videos,
  // then the call itself (the steps, moved up) before the fit list and the
  // method.
  const ORDER = [
    ["hero", 'className="decode-hero"'],
    ["who it's for, as a pill", 'className="hero-for"'],
    ["the headline", 'className="hero-h1'],
    ["the line under it", 'className="hero-line'],
    ["the results line", 'className="hero-results'],
    // His photo since 29-Dec-2026 (owner), in the video's place.
    ["the owner's photo", 'className="hero-photo"'],
    ["the hero button and its two lines", "<BookButton under={<HeroNote />} />"],
    ["one client, on video", '<ClientStories show="first" />'],
    // Since 9-Dec-2026 (QZ-07) the one-tap <form> is rendered by OneTapForm.
    ["the one-tap start", "<OneTapForm "],
    ["the stat tiles", "<HeroProofStrip "],
    // 7-Dec-2026: the owner picked a new look for each proof block; they are
    // /decode-only components (app/decode/proof/), the homepage keeps
    // TransformationWall, VideoTestimonial and WhatsappProofSection. The
    // results wall carries the WhatsApp messages too.
    ["proof: every woman's results", "<CaseWall />"],
    ["proof: the other videos", '<ClientStories show="rest" />'],
    ["how booking works", 'id="steps-heading"'],
    ["what she leaves with", "lines={GET}"],
    ["who this is for", 'id="fit-heading"'],
    // Was SymptomChips, then (23-Sep) the comparison that answers "I have
    // tried five things already", then (6-Dec) "the problem" band. Since
    // 7-Dec the problem and the method are one band with one h2.
    ["why my method works", 'id="method-heading"'],
    ["the diet loop", "<StuckLoop />"],
    ["handed vs instead", "lines={COMPARE_OLD}"],
    ["the way out", "<LeanMethod />"],
    // Since 24-Dec-2026 (owner's brief): how he reads her report, then who he is.
    ["how I read your report", "<ReportRead />"],
    ["meet your coach", "<CoachIntro />"],
    // Since 24-Dec-2026 (owner's brief): what the paid coaching is, in the
    // coach band.
    ["how the 3 months work", 'id="offer-heading"'],
    ["the week-4 promise", 'className="offer-promise"'],
    ["the price", 'className="offer-price"'],
    ["FAQ", 'id="faq-heading"'],
    ["the last button", 'id="close-heading"'],
    ["the disclaimer", "<footer"],
  ] as const;
  const body = code.slice(code.indexOf("export default function DecodePage"));
  let previous = -1;
  for (const [name, marker] of ORDER) {
    const at = body.indexOf(marker);
    assert.ok(at > -1, `${name} is missing from the page`);
    assert.ok(at > previous, `${name} must come after the section before it`);
    assert.equal(body.indexOf(marker, at + 1), -1, `${name} is on the page once`);
    previous = at;
  }
  // NOT_FOR_YOU left this list on 26-Nov-2026: the owner asked for the
  // "not for you" half of the fit section back, as a deliberate push filter.
  for (const gone of ["<DeficitDiagram", "<AbsolveBlock", "<ShareWithFamily", 'id="compare-heading"']) {
    assert.ok(!code.includes(gone), `${gone} was removed on purpose — it lives on /decode-long`);
  }
  // Cut in phase 2 to shorten the page; not on /decode-long either.
  for (const gone of ['id="now-heading"', "WHY_NOW", 'id="get-heading"', "FAMILIAR", "decode-topbar"]) {
    assert.ok(!code.includes(gone), `${gone} was cut on 6-Dec-2026 (phase 2, a shorter page)`);
  }
  // Gone with the Aakash order (7-Dec-2026): the results still under the
  // video (the wall comes straight after the hero), the separate WhatsApp
  // band (its cards are inside CaseWall) and the separate problem band (one
  // "Why my method works" band, one h2).
  for (const gone of ["ResultsMarquee", "ClientMessages", 'id="problem-heading"']) {
    assert.ok(!code.includes(gone), `${gone} left /decode on 7-Dec-2026 (the Aakash order)`);
  }
  // One band, one h2: the way out is a sub-heading inside it, not a section.
  const method = code.slice(code.indexOf('id="method-heading"'), code.indexOf("</section>", code.indexOf('id="method-heading"')));
  assert.ok(!/<SectionHead\b|<h2\b/.test(method), "the method band has one h2");
  assert.match(method, /<h3 className="dp-subhead"[^>]*>\s*The way out: the Thyroid L\.E\.A\.N\. method\s*<\/h3>\s*<LeanMethod \/>/);
});

test("the hero reads like the ad: who it is for, the promise, one line on the work, his photo, the button", () => {
  // 7-Dec-2026 (owner approved). Read with comments stripped: the old words
  // are quoted in comments, and a pin a comment can satisfy pins nothing.
  //
  // 8-Dec-2026 (WP-A2: LEG-01, OFF-04). The headline promises his work, not a
  // kilogram figure: it was "I'll help you lose 10+ kg and get your energy
  // back in 90 days with my Thyroid L.E.A.N. Method". The one red phrase
  // moved from the figure to "what is blocking it". The sub line "L.E.A.N.
  // works on 4 things: ..." became three sentences about how he works; the
  // four names stay in the method block, which has its own test below.
  //
  // 28-Dec-2026 (owner): the headline is one bold sentence, "lose 10+ kg" its
  // one accent, with the 90 days in a smaller line. The line under it says what
  // he finds first, then the coaching.
  const code = rendered("app/decode/page.tsx");
  const hero = heroOf(code);
  assert.match(hero, /<p className="hero-for">Thyroid fat loss for busy working women 35\+<\/p>/);
  //
  // 29-Dec-2026 (owner's brief): his exact words in sentence case, the kilos
  // the one gold phrase. No full-width gold bar and no orange on this screen.
  const h1 = hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>")).replace(/\{" "\}/g, " ");
  assert.equal(
    plain(h1.slice(h1.indexOf(">") + 1)),
    "I&rsquo;ll help you lose 10+ kg and get your energy back",
    "the headline, word for word",
  );
  assert.deepEqual(h1.match(/<span[^>]*>[\s\S]*?<\/span>/g), ['<span className="hero-kg">10+ kg</span>'], "one gold phrase");
  const css = uncommented(read("app/decode/premium/hero-first.css"));
  assert.match(css, /\.decode-hero \.hero-h1 \{[^}]*text-transform: none;/, "sentence case, not capitals");
  assert.match(css, /\.decode-hero \.hero-kg \{\s*color: var\(--n-accent\);/);
  assert.doesNotMatch(css, /--n-ember|#ff8a4c/i, "no orange on the first screen");
  assert.doesNotMatch(code + uncommented(read("app/decode/premium/night-bold.css")), /\bh1-(?:bar|fig|say|gain|with|what)\b/, "the stacked headline and its gold bar are gone");
  // The line under the headline, word for word. The week-4 promise has its own
  // test below.
  assert.equal(plain(hero.match(/<p className="hero-line[^"]*">([\s\S]*?)<\/p>/)?.[1] ?? ""), "90 days of 1-to-1 thyroid coaching with my L.E.A.N. Method");
  assert.ok(!code.includes("First I find what is blocking it"), "the line it replaced is gone");
  // The results line comes straight after it, above the photo.
  assert.match(hero.slice(hero.indexOf('className="hero-line')), /^[^>]*>[\s\S]*?<\/p>\s*<p className="hero-results/);
  assert.ok(!/week 4/.test(hero), "the promise is by the price");
  // 24-Dec-2026 (owner): the first screen keeps the headline, this promise, the
  // picture and the button. The three lines that came off stay off.
  for (const gone of ["hero-sub", "hero-calls", "hero-trust", "Thyroid only. I coach", "calls a week", "I review your case"]) {
    assert.ok(!code.includes(gone), `${gone} came off the first screen`);
  }
  assert.ok(!code.includes("works on 4 things"), "the old sub line is gone");
  // 29-Dec-2026 (owner): his photo stands where his 6-minute video was. It is a
  // picture with his name for a screen reader, and nothing on it plays.
  const photo = hero.match(/<div className="hero-photo">([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(photo, /alt=\{`\$\{COACH_NAME\}, thyroid fat-loss coach`\}/);
  const src = photo.match(/src="([^"]+)"/)?.[1] ?? "";
  const wideSrc = photo.match(/<source media="\(min-width: 1024px\)" srcSet="([^"]+)"/)?.[1] ?? "";
  for (const file of [src, wideSrc]) {
    assert.ok(file.startsWith("/") && existsSync(join(root, "public", file)), `${file} must exist`);
  }
  assert.doesNotMatch(photo, /loading="lazy"/, "it loads at once");
  // "Your coach" shows him in another photo.
  const coachSrc = rendered("app/decode/CoachIntro.tsx").match(/<Image\s+src="([^"]+)"/)?.[1] ?? "";
  assert.ok(coachSrc.startsWith("/") && existsSync(join(root, "public", coachSrc)), `${coachSrc} must exist`);
  assert.ok(![src, wideSrc].includes(coachSrc), "one photo, one place");
  assert.doesNotMatch(code, /HeroVideo|<video|autoPlay|Watch this|6 min\b|media\.swapnil/, "no video of his on the page");
  for (const f of readdirSync(join(root, "app/decode/premium"))) {
    assert.doesNotMatch(read(`app/decode/premium/${f}`), /hero-video|vsl-seek/, `${f} still styles the removed video`);
  }
  // The grey qualifier the pill replaced.
  assert.ok(!code.includes("For working Indian women 28+"), "the old qualifier is gone");
  // Meta's personal-attributes rule (see the COMPLIANCE FLOOR in page.tsx):
  // no sentence tells her she has a thyroid condition.
  assert.doesNotMatch(code, /you have (a |an )?(thyroid|hypothyroid|hashimoto)/i);
  assert.doesNotMatch(code, /your thyroid (condition|disease|problem)/i);
});

// A kilogram figure in the headline ("10+ kg", "10 kg"), and the sentence that
// has to stand on the same screen with it, above his photo, in body size.
const KG_PROMISE = /10\+|10&nbsp;kg/;
const KG_QUALIFIER = "Results differ.";
/** True when a hero names no kilograms, or names them with the qualifier
 *  closing the results line between the headline and the photo. */
const kgPromiseIsQualified = (hero: string) => {
  if (!KG_PROMISE.test(hero)) return true;
  const photo = hero.indexOf('className="hero-photo');
  const copy = hero.slice(hero.indexOf("</h1>"), photo === -1 ? undefined : photo);
  const line = copy.match(/<p className="hero-results([^"]*)">([\s\S]*?)<\/p>/);
  return !!line && plain(line[2]).endsWith(KG_QUALIFIER) && !/fs-xs|fs-sm|caption/.test(line[1]);
};

test("the kilogram figure stands in the headline only, with its qualifier on the same screen", () => {
  // 28-Dec-2026 (owner): "I'll help you lose 10+ kg". One headline ships: no
  // variant, no flag.
  const code = rendered("app/decode/page.tsx");
  const hero = heroOf(code);
  assert.equal((code.match(new RegExp(KG_PROMISE, "g")) ?? []).length, 1, "the figure is written once");
  const h1 = hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>"));
  assert.match(h1, KG_PROMISE, "in the headline");
  assert.ok(kgPromiseIsQualified(hero), "with the qualifier above the photo");
  assert.equal((code.match(/<h1\b/g) ?? []).length, 1, "one headline, not two behind a switch");
  assert.doesNotMatch(code, /guarantee[sd]?\b[^.]{0,40}\bkg\b|\bkg\b[^.]{0,40}\bguarantee/i, "no kilograms are guaranteed");
  // The rule itself, both ways, on made-up heroes.
  const made = (h1Text: string, results: string) =>
    `<h1 className="hero-h1">${h1Text}</h1>\n<p className="hero-line">x</p>\n${results}<div className="hero-photo">`;
  const line = (size: string, text: string) => `<p className="hero-results text-[length:var(--${size})]">${text}</p>\n`;
  assert.ok(kgPromiseIsQualified(made("I find what is blocking it", "")), "no figure, nothing needed");
  assert.ok(!kgPromiseIsQualified(made("Lose 10+ kg", "")), "a figure alone fails");
  assert.ok(!kgPromiseIsQualified(made("Lose 10&nbsp;kg", "")), "written either way");
  assert.ok(kgPromiseIsQualified(made("Lose 10+ kg", line("fs-base", KG_QUALIFIER))), "with the qualifier it passes");
  assert.ok(
    kgPromiseIsQualified(made("Lose 10+ kg", line("fs-base", `Clients in the photos lost 4 to 9 kg. ${KG_QUALIFIER}`))),
    "and with the range of kilos in front of it",
  );
  assert.ok(!kgPromiseIsQualified(made("Lose 10+ kg", line("fs-xs", KG_QUALIFIER))), "caption size is not enough");
  assert.ok(!kgPromiseIsQualified(`${made("Lose 10+ kg", "")}${line("fs-base", KG_QUALIFIER)}`), "under the photo is too far down");
});

// The proof sentence on the first screen: the smallest and the largest loss on
// the page's own before/after photo cards.
const PROOF_SENTENCE = /^Clients in the photos lost (\d+) to (\d+) kg\. Results differ\.$/;
/** The kilos lost on each photo card the wall draws: the four in WALL, and
 *  those in WALL_MORE whose condition names thyroid. */
const photoCardKilos = () => {
  const wall = read("app/components/TransformationWall.tsx");
  const cards = `${wall.slice(wall.indexOf("export const WALL"))}\n${read("app/decode/proof/wall-more.ts")}`;
  return [...cards.matchAll(/condition: "([^"]+)",[\s\S]*?\bkg: "(\d+) kg"/g)]
    .filter(([, condition]) => /thyroid/i.test(condition))
    .map(([, , kg]) => Number(kg));
};

test("the results line gives the range on the page's photo cards, with no placeholder", () => {
  // Raw source, comments included: a placeholder is wrong anywhere in this file.
  assert.ok(!PAGE.includes("[X") && !/\bX to Y\b/.test(PAGE), "a placeholder figure is in app/decode/page.tsx");
  const code = rendered("app/decode/page.tsx");
  assert.equal((code.match(/Clients in the photos/g) ?? []).length, 1, "said once");
  const line = plain(heroOf(code).match(/<p className="hero-results[^"]*">([\s\S]*?)<\/p>/)?.[1] ?? "");
  const said = line.match(PROOF_SENTENCE);
  assert.ok(said, "the whole sentence, in the results line");
  const kilos = photoCardKilos();
  assert.equal(kilos.length, 8, "eight photo cards");
  assert.deepEqual([Number(said[1]), Number(said[2])], [Math.min(...kilos), Math.max(...kilos)], "the two figures are the cards' own");
  // The pattern, both ways.
  assert.match("Clients in the photos lost 4 to 9 kg. Results differ.", PROOF_SENTENCE);
  assert.doesNotMatch("Clients in the photos lost 4 to 9 kg.", PROOF_SENTENCE);
});

// Words Meta's health standard keeps out of ad copy and the page behind it.
const CURE_WORDS = /\b(heal|heals|cure|cures|reverse|reverses|reversal)\b/i;
/** The first such word in what a file writes, or "" when it is clean.
 *  Comments are stripped (they quote old lines); the Instagram handle is his
 *  account's name, not copy; and `.reverse()` with nothing in its brackets is
 *  JavaScript turning a list around, not a word she reads. */
const cureWordIn = (source: string) =>
  uncommented(source).replace(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/[\w.]+/gi, " ").replace(/\)\.reverse\(\)/g, ")").match(CURE_WORDS)?.[0] ?? "";

test("no cure word in what /decode or the after-call PDF writes", () => {
  // 8-Dec-2026 (WP-A2, ADS-07).
  const tsxUnder = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? tsxUnder(`${dir}/${e.name}`) : e.name.endsWith(".tsx") ? [`${dir}/${e.name}`] : [],
    );
  const files = [...tsxUnder("app/decode"), "lib/summary.ts", "lib/summary-html.ts"];
  for (const must of ["app/decode/page.tsx", "app/decode/DecodeQuiz.tsx", "app/decode/proof/CaseWall.tsx", "app/decode/quiz/page.tsx"]) {
    assert.ok(files.includes(must), `${must} must be read`);
  }
  for (const f of files) assert.equal(cureWordIn(read(f)), "", `${f} writes a cure word`);
  // The guard itself, both ways.
  assert.equal(cureWordIn("<p>I heal your metabolism</p>"), "heal");
  assert.equal(cureWordIn('const A = "A thyroid reversal programme";'), "reversal");
  assert.equal(cureWordIn("will not Reverse on their own"), "Reverse");
  assert.equal(cureWordIn("const last = list.filter((m) => m.hit).reverse();"), "");
  assert.equal(cureWordIn("<p>Your thyroid can reverse.</p>"), "reverse");
  assert.equal(cureWordIn("<p>Healthy meals, cured of nothing, in reversed order</p>"), "");
  assert.equal(cureWordIn("{/* the risk-reversal sentence */}\n// heal\n<p>Plain</p>"), "");
  assert.equal(cureWordIn('href="https://www.instagram.com/heal.example"'), "");
});

// Phrases that describe a doctor's work, not a coach's (9-Dec-2026, WP-A4:
// LEG-03, ADS-07). "read as normal" is matched with its quotation marks
// written any way, as an entity too.
const DOCTOR_WORDS = /line by line|which tests to get|labs leave|read as (?:&[a-z]+;|\W)?normal|specialist/i;
/** The first such phrase in what a file writes, or "" when it is clean.
 *  Comments are stripped: they quote the old lines to explain why they went. */
const doctorWordIn = (source: string) => uncommented(source).match(DOCTOR_WORDS)?.[0] ?? "";
/** The standing line near every result, word for word. */
const COACHING_LINE = "This is coaching. It does not replace your doctor or your medicine.";

test("no doctor's phrase in what /decode, the quiz or the result writes", () => {
  const sourcesUnder = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? sourcesUnder(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
    );
  const files = sourcesUnder("app/decode");
  for (const must of ["app/decode/page.tsx", "app/decode/DecodeQuiz.tsx", "app/decode/ScoreReport.tsx", "app/decode/quiz/page.tsx"]) {
    assert.ok(files.includes(must), `${must} must be read`);
  }
  for (const f of files) assert.equal(doctorWordIn(read(f)), "", `${f} writes a doctor's phrase`);
  // Both standing lines: the one under the payment, and the one for a visit with no score.
  for (const line of ["Coaching does not replace your doctor or medicine.", "It does not replace your doctor or your medicine."]) {
    assert.ok(uncommented(read("app/decode/ScoreReport.tsx")).includes(line), line);
  }
  // The guard itself, both ways.
  assert.equal(doctorWordIn('const GET = ["Your blood report read line by line"];'), "line by line");
  assert.equal(doctorWordIn("<p>I tell you which tests to get, and why most labs leave some out.</p>"), "which tests to get");
  assert.equal(doctorWordIn("<p>and why most labs leave some out</p>"), "labs leave");
  assert.equal(doctorWordIn("<>a report that was read as &ldquo;normal&rdquo;</>"), "read as &ldquo;normal");
  assert.equal(doctorWordIn('"a report that was read as \u201cnormal\u201d"'), "read as \u201cnormal");
  assert.equal(doctorWordIn('label: "Video: A Coach, thyroid fat-loss Specialist",'), "Specialist");
  assert.equal(doctorWordIn("<p>I go through your report with you, in plain words.</p>"), "");
  assert.equal(doctorWordIn("<p>Which tests are worth asking your doctor about.</p>"), "");
  assert.equal(doctorWordIn("{/* read line by line */}\n// a specialist\n<p>Plain</p>"), "");
});

test("the page, the quiz and the result say what a coach does, in these words", () => {
  // 9-Dec-2026 (WP-A4, LEG-03). He goes through her report with her, in plain
  // words, and tells her which tests are worth asking her doctor about. Read
  // with comments stripped: a pin a comment can satisfy pins nothing.
  const code = rendered("app/decode/page.tsx");
  // The description search engines and link previews show.
  assert.ok(
    withFee(code).includes(
      "`Book your 1-1 Thyroid Fat Loss Consultation. The 60-minute call is ₹199. I go through your own blood report with you, in plain words, to find what is blocking your weight.`",
    ),
    "the meta description",
  );
  assert.match(code, /const GET = \[\s*"Your blood report, gone through with you in plain words",/, "the first tick under the steps");
  assert.match(code, /const COMPARE_NEW = \[\s*"TSH, T3, T4: your report, gone through with you",/, "the first line of what we do instead");
  const faq = code.match(/const FAQ = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
  const answers = new Map([...faq.matchAll(/q: "([^"]+)",\s*a: ["`]([^"`]+)["`]/g)].map((m) => [m[1], m[2]]));
  assert.equal(
    answers.get("What happens on the call?"),
    "You talk to me, not an assistant or a sales team, for 60 minutes. I go through your report with you, in plain words, and you leave with your Root Cause Map.",
  );
  assert.equal(
    answers.get("No blood report yet?"),
    "Answer the questions anyway. On the call I tell you which tests are worth asking your doctor about.",
  );
  assert.ok(
    code.includes(
      'A <span className="dp-hl">&ldquo;normal&rdquo; TSH</span> does not always explain why the weight is stuck.',
    ),
    "the line under the method heading; the highlighted phrase is unchanged",
  );

  // The result.
  const quiz = rendered("app/decode/DecodeQuiz.tsx");

  // The standing line. The small print under the payment says it in the
  // owner's shorter words, typed once and drawn on every result screen,
  // whether she can book or not. COACHING_LINE is for the admin snapshot.
  const score = rendered("app/decode/ScoreReport.tsx");
  assert.ok(score.includes(`export const COACHING_LINE = "${COACHING_LINE}";`));
  assert.equal(
    score.split("From your answers, not a diagnosis. Coaching does not replace your doctor or medicine.").length - 1,
    1,
    "word for word, typed once",
  );
  const foot = score.slice(score.indexOf("export function ScoreFoot("), score.indexOf("export function BookingPlace("));
  assert.match(foot, /\n\s*<p>From your answers, not a diagnosis\./, "in the small print, under no condition");
  assert.match(quiz, /\n\s*<ScoreFoot\b[^\n]*<\/ScoreFoot>\s*<\/Shell>/, "drawn with and without a score");
  assert.ok(!quiz.includes("COACHING_LINE"), "and no second time in other words");
  const typed = (src: string) => (src.match(/It does not replace your doctor/g) ?? []).length;
  assert.deepEqual([typed(score), typed(quiz), typed(code)], [1, 0, 0], "typed once, in ScoreReport.tsx");
});

test("the old keep-coaching-free promise is gone from /decode, and the week-4 line is said once, just above the price", () => {
  // 7-Dec-2026 (owner approved). "Or I'll keep coaching you free until you
  // get there." promised an outcome, and Terms 15.2 says the Company
  // guarantees none. The week-4 line promises a rebuilt plan at no extra
  // cost, which is his to give. 24-Dec-2026 (owner's brief): it moved from the
  // hero to the offer card, in his new words. Comments stripped: they quote the old line
  // to explain why it went.
  assert.match(
    read("lib/legal/terms-v1-0.ts"),
    /15\.2 The Company does not guarantee any specific outcome/,
    "the clause this line answers to; if it changes, revisit the offer card",
  );
  const files = ["app/decode", "app/decode/proof", "app/decode/quiz"].flatMap((dir) =>
    readdirSync(join(root, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`),
  );
  assert.ok(files.includes("app/decode/page.tsx") && files.includes("app/decode/DecodeQuiz.tsx"));
  for (const f of files) {
    assert.ok(!/keep coaching you free|until you get there/i.test(rendered(f)), `${f} still makes the old promise`);
  }
  const code = rendered("app/decode/page.tsx");
  assert.match(
    code,
    /<p className="offer-promise">\s*If you follow the system and your weight hasn&rsquo;t moved by week 4, I rebuild it with you at no extra cost\.\s*<\/p>\s*<p className="offer-price">/,
    "whole, and directly above the price",
  );
  assert.equal((code.match(/no extra cost/g) ?? []).length, 1, "said once");
  assert.equal((code.match(/week 4/g) ?? []).length, 1, "said once");
});

test("how I read your report: the owner's words, an example that is nobody's, and no verdict", () => {
  // 24-Dec-2026 (owner's brief): no real client's report, no diagnosis, no
  // "normal" or "abnormal" on a number, no advice on medicine.
  const code = rendered("app/decode/ReportRead.tsx");
  const reads = code.match(/const READS = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
  assert.deepEqual([...reads.matchAll(/tap: "([^"]+)", line: "([^"]+)"/g)].map((m) => [m[1], m[2]]), [
    ["TSH", "What most people look at first."],
    ["T3 and T4", "I look at these with it, not TSH alone."],
    ["Your week", "Then food, sleep, stress and training. That is where the blocker usually shows."],
  ]);
  const jsx = code.slice(code.indexOf("return ("));
  const ORDER = [
    "How I read your report",
    "Example report",
    "Your week: food, sleep, stress, training",
    "Your doctor treats the thyroid. I coach the food, training and habits around it.",
  ];
  const said = plain(jsx);
  let previous = -1;
  for (const line of ORDER) {
    const at = said.indexOf(line);
    assert.ok(at > previous, `"${line}" is missing or out of order`);
    previous = at;
  }
  // The sheet: a test, a value and a unit a row, and nothing that judges it.
  const rows = code.match(/const ROWS = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
  assert.deepEqual([...rows.matchAll(/test: "([^"]+)", value: "([\d.]+)", unit: "([^"]+)", read: "(\w+)"/g)].map((m) => [m[1], m[4]]), [["TSH", "tsh"], ["T3", "t3t4"], ["T4", "t3t4"]]);
  assert.doesNotMatch(code, /normal|abnormal|\bhigh\b|\blow\b|range|reference|borderline|diagnos|medicine|tablet|dose|<Image|<img/i);
  // Native radios and CSS: nothing of it runs in the browser. Without :has()
  // the first line shows, and the first tap is the one chosen.
  assert.doesNotMatch(code, /"use client"|useState|useEffect|onClick|onChange|<button/);
  assert.match(code, /<input type="radio" name="report-read" value=\{read\.id\} defaultChecked=\{i === 0\}/);
  const css = uncommented(read("app/decode/premium/report-read.css"));
  for (const id of ["tsh", "t3t4", "week"]) {
    assert.ok(css.includes(`:has([value="${id}"]:checked) [data-part="${id}"]`), `${id} is highlighted`);
    assert.ok(css.includes(`:has([value="${id}"]:checked) .report-lines > [data-line="${id}"]`), `${id}'s line shows`);
  }
  assert.ok(css.includes('.report-lines > p:not([data-line="tsh"]) {'));
  assert.match(css, /\.report-tap span \{[^}]*min-height: 48px;/, "a tap is at least 44px high");
  for (const [, selector] of css.matchAll(/([^{};]+)\{/g)) {
    if (selector.trim().startsWith("@")) continue;
    for (const one of selector.split(/,\s*\n/)) assert.ok(one.trim().startsWith(".theme-clinic.decode-premium.look-night "), `${one.trim()} reaches past /decode`);
  }
});

test("how it works says what the call is, and no longer gives the call away", () => {
  // 7-Dec-2026 (owner): "Even if we never work together, you leave with the
  // answers." told her the call was all she needed, which gave away the
  // value of buying. The sub line now says what the call is. Calls stay 60
  // minutes.
  const code = rendered("app/decode/page.tsx");
  const at = code.indexOf('id="steps-heading"');
  const steps = code.slice(at, code.indexOf("</section>", at));
  assert.match(steps, /sub="60 minutes on Google Meet, at a time that suits your work day\."/);
  assert.ok(!/never work together|leave with the answers/i.test(code), "the old line is gone");
});

test("the page's visible copy keeps the copy rules", () => {
  // No em dash, no banned words. Comments stripped: the history may quote
  // old lines that broke these rules.
  const code = rendered("app/decode/page.tsx");
  assert.ok(!code.includes("—") && !code.includes("&mdash;"), "no em dashes in what she reads");
  assert.doesNotMatch(code, /\b(unlock|elevate|transform|journey|dive into|weigh)\b/i, "banned words");
});

// Pressure this page never uses, wherever the words sit. "Pick your slot" is a
// step, not a count, so only a count or a limit is matched.
const FAKE_URGENCY =
  /limited|hurry|last chance|deadline|filling (?:up|fast)|act now|(?:slots?|spots?|seats?|places?|calls?) (?:left|remaining)|only (?:a few|\d+) (?:\w+ )?(?:slots?|spots?|seats?|places?|calls?|women)|calls a week|offer ends|price goes up/i;

test("no fake urgency anywhere on the page, and the lists talk of money once and never of who decides", () => {
  // Added 26-Nov with the "Why now" and "not for you" lists. Urgency on this
  // page comes from her life, never from a slots-left count or a deadline.
  // "Why now" was cut on 6-Dec-2026 (phase 2); the rule holds for what is
  // left. The one stated limit, "I take only 5 calls a week.", came off the
  // page on 24-Dec-2026 (owner).
  //
  // Later on 24-Dec-2026 (owner's brief) the rule that kept money out of both
  // lists ended: the last "for you" line says she will invest, and it is the
  // only line in either list that may talk about money. Who decides at home is
  // still not a filter: the FAQ invites them to the call. The urgency half is
  // wider than it was: it reads the whole page now, not two lists.
  // 28-Dec-2026 (owner): that line says "paid coaching"; until then it said
  // "₹20,000 or more in 3 months of coaching".
  const MONEY_LINE = "You can start within 30 days and invest in paid coaching";
  for (const name of ["NOT_FOR_YOU", "FOR_YOU"]) {
    const list = PAGE.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const;`))?.[1] ?? "";
    assert.ok(list.length > 0, `${name} must exist`);
    assert.ok(!/limited|slot|spots|deadline|hurry|last chance|only \d/i.test(list), `${name} must not invent scarcity`);
    assert.ok(!/decision|husband|family decide/i.test(list), `${name} must not filter on who decides`);
    assert.equal(list.includes(`"${MONEY_LINE}",`), name === "FOR_YOU", `${name}: the money line is in the "for you" list only`);
    const others = list.replace(`"${MONEY_LINE}",`, "");
    assert.ok(!/invest|₹|cost|afford|price|\bpay\b/i.test(others), `${name}: money is in the one approved line only`);
  }
  for (const f of ["app/decode/page.tsx", "app/decode/CoachIntro.tsx", "app/decode/DecodeStickyCta.tsx"]) {
    assert.doesNotMatch(rendered(f), FAKE_URGENCY, `${f}: no fake urgency and no slots-left count`);
  }
  // The guard itself, both ways.
  for (const bad of ["Only 3 slots left", "2 spots remaining", "I take only 5 calls a week.", "Limited seats", "Only a few places", "Offer ends tonight"]) {
    assert.match(bad, FAKE_URGENCY);
  }
  for (const fine of ["Pick your slot", "You only want a free consultation or a diet chart", "I explain it on the call only if I can help you."]) {
    assert.doesNotMatch(fine, FAKE_URGENCY);
  }
});

test("both fit lists hold exactly the owner's lines, paid coaching in the last one", () => {
  // 7-Dec-2026 (Aakash order, owner approved): six lines. The three that
  // stood alone since 6-Dec stay; the other three describe a busy working
  // woman's day, never a diagnosis.
  //
  // 24-Dec-2026 (owner's brief): until then this test kept money out of the
  // list. The last line was "You are ready to start within the next 30 days"
  // and now also says she will invest; the "not for you" list's second line
  // was "You want a diet chart only". Every line is pinned now, so no other
  // filter can slip in beside them. 28-Dec-2026 (owner): the last line names
  // no amount.
  const linesOf = (name: string) =>
    [...(PAGE.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const;`))?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const forYou = linesOf("FOR_YOU");
  assert.deepEqual(forYou, [
    "You are 35+, working long days, and the weight keeps creeping up",
    "Two years or more on the tablet, and the scale has not moved",
    "You eat less than everyone at home and still gain",
    "By evening you are too tired to train, and there is no time left anyway",
    "You have paid for a diet before. The weight came off, then came back",
    "You can start within 30 days and invest in paid coaching",
  ]);
  assert.deepEqual(linesOf("NOT_FOR_YOU"), [
    "You want a quick fix",
    "You only want a free consultation or a diet chart",
    "You cannot give 30 minutes a day",
  ]);
  assert.ok(!/you have (a |an )?(thyroid|hypothyroid|hashimoto)/i.test(forYou.join("\n")), "describe her day, never diagnose her");
});

test("the FAQ opens with what it costs, then joining, then family, in the owner's words", () => {
  // 7-Dec-2026 to 24-Dec-2026: "Is it really free?" then "Will you try to sell
  // me something?", with no price in any answer. The owner's brief replaced
  // both, put the starting price in the first answer and added the family
  // question. The answers after them did not change. 28-Dec-2026 (owner): no
  // price in any answer again; the first one says the fee depends on her plan.
  // 29-Dec-2026 (owner): the first answer names the call's fee, and no other.
  const faq = withFee(PAGE.match(/const FAQ = \[([\s\S]*?)\] as const;/)?.[1] ?? "");
  const pairs = [...faq.matchAll(/q: "([^"]+)",\s*a: ["`]([^"`]+)["`]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(pairs.slice(0, 3), [
    [
      "What does it cost?",
      "The 60-minute call is ₹199. The 3-month coaching is separate, and you can pay it in 2 parts. The fee depends on your plan. I tell you on the call, before you decide.",
    ],
    [
      "Do I have to join on the call?",
      "No. If I can help you, I show you the coaching and the fee. If I can't, I tell you that honestly. You decide.",
    ],
    ["I decide with my husband or family.", "Bring them to the call. It is easier when you both hear it once."],
  ]);
  assert.deepEqual(pairs.slice(3).map(([q]) => q), [
    "Tried diets and dietitians before. What is different?",
    "What happens on the call?",
    "No blood report yet?",
    "What about thyroid medicine?",
    "I work long hours. Will this fit?",
  ]);
  assert.equal((faq.match(/\bq: /g) ?? []).length, pairs.length, "every entry was read");
  for (const [q, a] of pairs) assert.doesNotMatch(a.replace(CALL_FEE_TEXT, ""), /₹|\brs\.?\s*\d|\d{1,3},\d{3}|price/i, `"${q}": no figure but the call's fee`);
  for (const old of ["Is it really free?", "Will you try to sell me something?", "What is free and what is paid?"]) assert.ok(!faq.includes(`q: "${old}"`), `"${old}" was replaced`);
});

test("the coach section says only what the owner said, and the hype stays off", () => {
  // Was "the call stays ₹299": that rule died on 23-Sep when the owner made the
  // call free (PR #145). What survives is the ban on the reference page's
  // borrowed hype — "no obligation", "spots left" — which reads as a funnel
  // template rather than as him.
  assert.ok(!/no obligation|spots left|limited spots/i.test(rendered("app/decode/page.tsx")));
  // 7-Dec-2026 (Aakash Varma's funnel, owner approved): the coach part stays
  // small. His VSL line and the count stay; "Scientific Thyroid Lean Method
  // for fat loss" went, because the L.E.A.N. method block right under this
  // section says it in full.
  const coach = rendered("app/decode/CoachIntro.tsx");
  assert.ok(coach.includes("5 years, one kind of client: Indian women with hypothyroidism."));
  assert.ok(coach.includes('<span className="coach-intro__num">100+</span> thyroid women coached'));
  assert.ok(!coach.includes("Scientific Thyroid Lean Method"), "said once, by the method block");
  // 27-Nov: badges. Exactly the four he names in the /decode VSL, no more.
  // 5-Dec: the badges became his real certificates (app/decode/certificates.ts),
  // so the same rule now holds for the certificate list: nothing beyond those four.
  // 7-Dec: the coach section names them in one line, built from that list.
  const certs = read("app/decode/certificates.ts");
  const shorts = [...certs.matchAll(/short: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(shorts, ["ACE", "INFS", "AIHM", "AHA BLS"]);
  assert.match(coach, /Qualifications:\{" "\}\s*\{COACH_CERTS\.map\(/, "the names come from certificates.ts, never typed here");
  for (const s of shorts) assert.ok(!coach.includes(`>${s}<`), `"${s}" must not be typed by hand`);
  // "50,000+ women trained" and the S.H.A.P.E. framework belong to the page this
  // one is benchmarked against. They are not his and never go on this page.
  // The keep-coaching-free guarantee USED to be banned by this same line; the
  // owner adopted it deliberately on 23-Sep as his own offer. On 7-Dec-2026 it
  // became the week-4 rebuild promise, to match Terms 15.2 (see "the old
  // keep-coaching-free promise is gone" below). The false-scale claims stay
  // banned.
  assert.ok(!/50,000|S\.H\.A\.P\.E/i.test(COACH + PAGE), "never the reference page's claims");
});

// The page's own word budget. It is the owner's number and moves only with his
// yes. 620 until 24-Dec-2026, when his brief added the coaching block and three
// FAQ answers and the count came to 697. He was shown what could be cut to stay
// under 620 and chose to cut nothing, so the budget is the count he approved.
// 707 since his next brief, the same day: it supplied the exact headline, the
// line under it and the week-4 sentence.
// 730 since 28-Dec-2026: his brief gave the first screen its new headline, the
// line under it and the results line, word for word.
const WORD_BUDGET = 730;
/** The words the page itself writes: JSX text and string constants, not the
 *  proof components, the imports, the metadata or the class names. */
const pageWords = () => {
  const code = rendered("app/decode/page.tsx")
    .replace(/^import[\s\S]*?;$/gm, "")
    .replace(/export const metadata[\s\S]*?\};/, "")
    .replace(/className="[^"]*"|style=\{\{[\s\S]*?\}\}|href="[^"]*"|aria-[a-z]+="[^"]*"|id="[^"]*"|key=\{[^}]*\}/g, " ");
  const text = [
    ...code.matchAll(/>([^<>{}]+)</g),
    ...code.matchAll(/"([^"\n]{12,})"/g),
    ...code.matchAll(/\b(?:label|sub|title)="([^"\n]{1,11})"/g),
  ].map((m) => m[1]).join(" ");
  return text.match(/[A-Za-z₹0-9']+/g) ?? [];
};

test("the page's own words stay under budget", () => {
  // Text the page itself writes: JSX text and string constants, not the proof
  // components. ~1,850 words became a short page; the coach, method and fit
  // sections added ~200 more. The ceiling leaves room, not a license.
  //
  // Raised 560 -> 700 on 23-Sep. Nothing was added to the page: the symptom
  // section was a component, so its words were never counted here, and the
  // comparison that replaced it writes its twelve lines inline. Same amount of
  // reading for her, 123 more words visible to this test. Do not raise it again
  // to make room for new copy — move copy out or cut it.
  //
  // Lowered 700 -> 640 on 6-Dec-2026, when the page was cut from 693 to 580
  // words (section labels, half the comparison, the hero trust line's second
  // sentence, one line each from "Why now" and "This is for you if"). The new
  // ceiling is that count plus about 10%. Of the 580, about 45 are never seen
  // (the parked price line and the import paths) and about 85 sit in the
  // collapsed FAQ answers.
  //
  // Lowered 640 -> 530 on 6-Dec-2026 (phase 2, a shorter page: 586 -> 489).
  // Cut: "Why now", the "Sound familiar?" strip, two quotes under buttons, and
  // the "What you leave with" lines down to three short ticks. Added: one
  // two-or-three-word label per section. Section labels and card titles are
  // props now (SectionHead, ListCard), so short ones are counted too: they
  // are words she reads like any other.
  //
  // Raised 530 -> 620 on 7-Dec-2026 (the Aakash order, 486 -> 590), and only
  // for copy the owner approved word for word: three more "This is for you
  // if" lines in a busy working woman's voice (+37), the FAQ "Will you try to
  // sell me something?" (+45, collapsed until tapped), the line under the
  // guarantee naming the four things I fix (+24) and a headline that names
  // the method (+5). Shorter elsewhere the same day, outside this count: the
  // results still under the video, the WhatsApp band and the quote under
  // the steps' button went, and the problem and method bands became one.
  // The rule above stands: do not raise it again to make room for new copy.
  //
  // Later on 7-Dec-2026 (604 -> 620, ceiling NOT raised): the week-4 promise
  // replaced the keep-coaching-free line (+11), "I take only 5 calls a week."
  // went under the hero button (+7) and the steps' sub line became the call's
  // length and format (+2). Paid for by cutting ", read line by line," from
  // the "Tried diets" FAQ answer (-4); the page says it three more times.
  //
  // 8-Dec-2026 (WP-A2, 620 -> 619, ceiling NOT raised): the headline that
  // promises his work (-1 by this count) and three sentences about how he
  // works in place of the four L.E.A.N. names (the same count). The proof
  // sentence under the headline is not on the page yet and is 17 words by
  // this count, which would make 636: when it goes in, cut 16 elsewhere in
  // the hero or get the owner's yes first.
  //
  // 9-Dec-2026 (WP-A4, 619 -> 626, ceiling NOT raised): the doctor's phrases
  // became the report's exact words. "read line by line" became "gone through
  // with you in plain words" in the first tick (+3) and in the "What happens
  // on the call?" answer (+3); "which tests to get and why" became "which
  // tests are worth asking your doctor about" (+2); the line under the method
  // heading is one word shorter (-1); the comparison line is the same length.
  // 24-Dec-2026 (owner's brief): 697, and he raised the budget to that.
  // 24-Dec-2026, his next brief: 707, all of it his exact copy.
  // 28-Dec-2026 (owner): still 707, all of it his exact copy. The fifth "This
  // is for you" line (+2) and the first FAQ answer (+4) are longer, the last
  // "This is for you" line is shorter (-6), and the offer block's fee line is
  // the same length. Later that day (owner's brief): the three months took the
  // place of the counted list, and the small line under the fee went.
  const words = pageWords();
  assert.ok(words.length > 100, `word count looks broken (${words.length})`);
  assert.equal(WORD_BUDGET, 730, "the budget is the owner's number: it moves only with his yes");
  assert.ok(words.length <= WORD_BUDGET, `the page writes ${words.length} words of its own; the budget is ${WORD_BUDGET}: cut, do not add`);
  // The same number of lines a side, so neither column of the comparison
  // outweighs the other. Three since 6-Dec-2026 (six until then).
  assert.ok(/const COMPARE_OLD = \[(\s*"[^"]+",){3}\s*\] as const;/.test(PAGE), "three lines on the left");
  assert.ok(/const COMPARE_NEW = \[(\s*"[^"]+",){3}\s*\] as const;/.test(PAGE), "three lines on the right");
});

test("proof is capped, and never cut", () => {
  // The WhatsApp screenshots had a band of their own (ClientMessages, three
  // cards, never all of them) until 7-Dec-2026. In the Aakash order they sit
  // inside the results wall, so the page renders no separate block for them;
  // the wall's own file carries whatever cap applies to them now.
  assert.ok(!PAGE.includes("<ClientMessages"), "the WhatsApp cards are inside CaseWall, not a band of their own");
  // Faces and voices: owner's explicit call — never cut. Every card and every
  // story in the shared data renders.
  assert.ok(PAGE.includes("<CaseWall />"));
  assert.match(read("app/decode/proof/CaseWall.tsx"), /WALL\.map\(/);
  // 7-Dec-2026 (the Aakash wall): one wall, one card template, every
  // published woman. Every WhatsApp card renders too: no slice, no cap.
  const caseWall = rendered("app/decode/proof/CaseWall.tsx");
  assert.match(caseWall, /ALL_CARDS\.map\(/);
  assert.ok(!/ALL_CARDS\.slice\(/.test(caseWall), "every WhatsApp woman renders on the wall");
  // Women only, even if a male client is ever added to the shared lists.
  assert.match(caseWall, /const MEN = new Set\(\[[\s\S]*"Rozal"[\s\S]*"Nehamia"[\s\S]*\]\)/);
  assert.match(caseWall, /\.filter\(\(c\) => !MEN\.has\(/);
  // A headline in quotation marks must be her own words. Sima's shared line
  // is a caption (the "4kg down" is the coach's reply), so her card stays off
  // /decode; the shared data, and so the homepage, keep it (7-Dec-2026).
  assert.match(caseWall, /const NOT_HER_WORDS = new Set\(\["Sima"\]\)/);
  assert.match(caseWall, /!NOT_HER_WORDS\.has\(/);
  assert.ok(!caseWall.includes('"chat:Sima"'), "Sima is not in the wall's order");
  // Whole screenshots, never a zoomed-in window (owner, 7-Dec-2026: bubbles
  // cut out of the phone screen read as text typed on a blank page).
  assert.ok(!/wall-c-lens|FOCUS\b|--wall-c-z/.test(caseWall), "no cropped window on a WhatsApp screenshot");
  assert.match(caseWall, /className="wall-c-shot-img"/);
  assert.ok(!/wall-c-shot[^"]*"[^}]*object-fit:\s*cover/.test(read("app/decode/premium/case-wall.css")), "a screenshot is never cover-cropped");
  // Every before/after photo before every chat (owner, 7-Dec-2026).
  const order = caseWall.slice(caseWall.indexOf("const ORDER = ["), caseWall.indexOf("];", caseWall.indexOf("const ORDER = [")));
  assert.ok(order.lastIndexOf('"photo:') < order.indexOf('"chat:'), "every photo card comes before the first chat card");
  assert.match(caseWall, /PHOTOS\.map\(/);
  assert.match(caseWall, /CHATS\.map\(/);
  // The three video stories share ONE card template (owner, 7-Dec-2026).
  const stories = rendered("app/decode/proof/ClientStories.tsx");
  assert.ok(!/FeaturedCard|video-c-feature/.test(stories), "no separate large card for one story");
  assert.match(stories, /place\.stories\.map\(\(story\) => \(\s*<StoryCard /);
  // 29-Dec-2026 (owner's brief): one client under the hero, the others after the
  // results. The two halves are the featured story and every other one, so each
  // story in the shared list is on the page once; the headings count them.
  assert.match(stories, /first: \{[^}]*stories: STORIES\.filter\(\(s\) => s\.featured\),\s*lead: "One of my clients,",\s*gold: "in her own words\.",/);
  assert.match(stories, /rest: \{[^}]*stories: STORIES\.filter\(\(s\) => !s\.featured\),\s*lead: "Two more clients,",\s*gold: "in their own words\.",/);
  const shared = read("app/components/VideoTestimonial.tsx").match(/export const STORIES: Story\[\] = \[([\s\S]*?)\n\];/)?.[1] ?? "";
  const people = shared.split(/^    id: /gm).slice(1);
  assert.equal(people.length, 3, "three stories: one, then two");
  const featured = people.filter((one) => /^    featured: true,/m.test(one));
  assert.equal(featured.length, 1, "one story stands first");
  assert.match(featured[0], /^"kshama"/, "and it is Kshama's");
  assert.deepEqual(rendered("app/decode/page.tsx").match(/<ClientStories\b[^>]*>/g), ['<ClientStories show="first" />', '<ClientStories show="rest" />'], "each half once");
  // The heading counts women, not cards (Namrata has two), and is derived.
  assert.match(caseWall, /new Set\(CARDS\.map\(\(c\) => c\.name\)\)\.size/);
  // No ages on the labels: the hero speaks to working women 35+.
  assert.ok(!/entry\.age\b/.test(caseWall), "the segment label carries no age");
  // Stacked, never a carousel (owner rule).
  assert.ok(!/scroll-snap|overflow-x:\s*(auto|scroll)/.test(read("app/decode/premium/case-wall.css")), "the wall never scrolls sideways");
  assert.equal((WALL.match(/src: "\/transformations\//g) ?? []).length, 4);
});

test("neither line that cost him closes is anywhere in the funnel", () => {
  // "…whether or not you ever work with me" told her the plan was hers to take
  // and leave. "You will not be asked to decide anything on the call"
  // pre-authorised "let me think about it" in his own words. Both read as
  // generous; both argued against the sale while he was making it. They lived
  // on the free funnel too — the close rate is a property of the CALL, not of
  // one page — so both pages are checked here.
  const RENDERED = [PAGE, read("app/components/CallAgenda.tsx"), read("app/components/FAQSection.tsx")]
    .join("\n")
    // strip comments: they explain why the lines are gone, and must be allowed
    // to quote them
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/ever work with me/i.test(RENDERED));
  assert.ok(!/not be asked to decide/i.test(RENDERED));
  // 7-Dec-2026: "Either way, you keep your plan" was drafted for the new
  // "Will you try to sell me something?" answer and cut for the same reason.
  assert.ok(!/keep your plan/i.test(RENDERED));
});

test("nothing is printed on top of the evidence", () => {
  // The WhatsApp screenshots are the one thing on this page nobody can fake.
  // Each used to carry one or two of our own labels — "TSH Improved",
  // "Metabolism Fixed" — set in marketing type over somebody's real message,
  // which is exactly what makes real evidence read as staged. The video cards
  // carried nine chipped metrics between them, and a "Real Client Story" pill
  // on every single thumbnail, which therefore distinguished no thumbnail.
  const wa = rendered("app/components/WhatsappProofSection.tsx");
  const video = rendered("app/components/VideoTestimonial.tsx");
  assert.ok(!/tags:/.test(wa), "badge data must not come back with the badges");
  assert.ok(!/stats:/.test(video), "the chips are a caption line now");
  for (const label of ["Real Client Story", "Featured Story", "take my word"]) {
    assert.ok(!video.includes(label), `"${label}" is gone on purpose`);
    assert.ok(!rendered("app/decode/proof/ClientStories.tsx").includes(label), `"${label}" is gone on purpose`);
  }
  // /decode's own proof blocks (7-Dec-2026): no badge or chip data either.
  for (const f of ["app/decode/proof/ClientMessages.tsx", "app/decode/proof/ClientStories.tsx", "app/decode/proof/CaseWall.tsx"]) {
    assert.ok(!/\b(tags|stats):/.test(rendered(f)), `${f} must not carry badge data`);
  }
});

test("no emoji in anything this page renders", () => {
  // One 🎬 sat above a heading written in a practitioner's voice. Decoration is
  // seen before copy is read, which is why a single emoji could undo the tone
  // of everything under it.
  // Pictographs only. The arrow in "72 kg → 60 kg" and the box-drawing in the
  // comment banners are punctuation, not decoration.
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  for (const f of [
    "app/decode/page.tsx",
    "app/decode/CoachIntro.tsx",
    "app/components/VideoTestimonial.tsx",
    "app/components/WhatsappProofSection.tsx",
    "app/components/TransformationWall.tsx",
    "app/decode/proof/CaseWall.tsx",
    "app/decode/proof/ClientStories.tsx",
    "app/decode/proof/ClientMessages.tsx",
  ]) {
    // HTML entities hide them from a plain scan: the one this removed was
    // written &#127916;, not as a literal character.
    const src = rendered(f)
      .replace(/&#(\d+);/g, (m, n) => (Number(n) > 0x2500 ? "EMOJI" : m))
      // Not copy: three video files on disk are named with emoji, and the
      // paths quote them. Renaming the assets is a separate job from this one.
      .replace(/encodeURIComponent\([\s\S]*?\)/g, "");
    assert.ok(!EMOJI.test(src) && !src.includes("EMOJI"), `${f} has an emoji in it`);
  }
});

test("neither templated \"Real X. Real Y.\" heading is back", () => {
  const wall = rendered("app/components/TransformationWall.tsx");
  assert.ok(!wall.includes("Real women"));
  assert.ok(!rendered("app/components/WhatsappProofSection.tsx").includes("Real feedback"));
  // The transformation heading names a count, so it has to be DERIVED from the
  // array or it becomes a lie the first time a card is added or dropped.
  assert.match(wall, /COUNT_WORD/);
  assert.ok(!/\b(Three|Four|Five) women\./.test(wall), "the count must not be typed by hand");
  // /decode's own before/after block follows the same rule.
  const caseWall = rendered("app/decode/proof/CaseWall.tsx");
  assert.ok(!caseWall.includes("Real women"));
  assert.match(caseWall, /COUNT_WORD/);
  assert.ok(!/\b(Three|Four|Five) women\./.test(caseWall), "the count must not be typed by hand");
  assert.ok(!rendered("app/decode/proof/ClientMessages.tsx").includes("Real feedback"));
});

// Was "no certificate scans" (14-Sep trim, when the page was cut for length).
// On 5-Dec-2026 the owner sent his certificates and asked for them on the
// page with minimal text, so they came back as small thumbnails that open full
// size on a tap: never a full-size wall of scans in the page itself.
// 7-Dec-2026: the coach section shrank (Aakash Varma's funnel, owner
// approved) and the four thumbnails became one plain line of names. The
// shelf stays for HashimotoProof's single card, so its own guards stay too.
test("the coach names his certificates in one line, never a wall of scans", async () => {
  assert.ok(!PAGE.includes("<Image"), "no certificate scans in page.tsx itself");
  assert.ok(!COACH.includes("CertificationsSection"), "not the home page's full certificate grid");
  const coach = rendered("app/decode/CoachIntro.tsx");
  assert.ok(!coach.includes("<CertificateShelf"), "no thumbnails in the coach section");
  assert.equal((coach.match(/<Image\b/g) ?? []).length, 1, "one picture: his photo");
  // The only links are the four names, each to its own scan, so the printed
  // dates stay one tap away (owner, 5-Dec: never hide the dates).
  assert.equal((coach.match(/href=/g) ?? []).length, 1, "one link, inside the names map");
  assert.match(coach, /href=\{cert\.src\}/, "each name opens its own certificate");
  // The line names exactly the four, in the VSL's order, from certificates.ts.
  const { COACH_CERTS } = await import("../app/decode/certificates.ts");
  assert.deepEqual(COACH_CERTS.map((c) => c.short), ["ACE", "INFS", "AIHM", "AHA BLS"]);
  const shelf = read("app/decode/CertificateShelf.tsx");
  assert.match(shelf, /showModal/, "full size only inside the tap-to-open view");
  assert.match(shelf, /\{open \? \(/, "the full-size image is not even in the page until she taps");
  assert.match(shelf, /loading="lazy"/);
});

test("the proof claim is never inflated", () => {
  // "thyroid women" since 6-Dec-2026, when the cost line under every button
  // said "100+ thyroid women coached". That line changed on 24-Dec-2026, so
  // the coach section, which still says it, is read here too (tags off: the
  // number has a span of its own).
  const coachCopy = rendered("app/decode/CoachIntro.tsx").replace(/<[^>]+>/g, "");
  assert.match(coachCopy, /100\+ thyroid women coached/);
  for (const src of [PAGE, WALL, coachCopy]) {
    const claims = [...src.matchAll(/(\d[\d,]*)\+?\s*(?:Indian\s+|thyroid\s+)?women/gi)].map((m) => m[1]);
    for (const n of claims) assert.equal(n, "100");
  }
});

test("the L.E.A.N. method names the four areas and never gives the programme away", () => {
  // 5-Dec-2026, owner: the full form must sound technical but reveal nothing an
  // educated reader could do alone. Names only (his option B), no numbers, no
  // instructions; the call is where she learns which letter is hers.
  const lean = rendered("app/decode/LeanMethod.tsx"); // comments stripped: the history may name the old chips
  for (const w of ["Labs", "Decoded", "Eat for", "Hormones", "Activate", "Metabolism", "Nourish", "Recovery"]) {
    assert.ok(lean.includes(`"${w}"`), `missing ${w}`);
  }
  assert.ok(lean.includes(">The call finds which one.<"));
  assert.ok(!/g\/kg|protein|hours|days a week|TSH|ferritin|vitamin/i.test(lean), "no programme details on the page");
  assert.match(PAGE, /<LeanMethod \/>/);
});

// ── The quiz tab title carries no step count (9-Dec-2026, WP-A14, QZ-06) ────
// It ended " · Step 1 of 2" while the booking card counted three. The funnel's
// one step count is the booking card's own line, held in
// lib/free-consult-copy.test.ts.
test("the quiz tab title has no step count", () => {
  const quizPage = rendered("app/decode/quiz/page.tsx");
  assert.ok(quizPage.includes('title: "Book your consultation | Swapnil Umbarkar",'), "the quiz tab title, with no step count");
  assert.doesNotMatch(quizPage, /Step \d of \d/);
});

test("a shared /decode or /decode/quiz link has its own card, with the offer the page makes", () => {
  const layout = rendered("app/decode/layout.tsx");
  assert.match(layout, /import \{ COST_LINE \} from "\.\/cost-line";/);
  assert.ok(
    layout.includes("`${COST_LINE}. I go through your own blood report with you, in plain words, to find what is blocking your weight.`"),
    "it opens with the line under every button",
  );
  assert.match(layout, /openGraph: \{\s*title: SHARE_TITLE,\s*description: SHARE_DESCRIPTION,\s*url: "\/decode",/);
  assert.match(layout, /twitter: \{ card: "summary_large_image", title: SHARE_TITLE, description: SHARE_DESCRIPTION,/);
  // No other amount in the card, no promise of a plan and no false scarcity.
  assert.doesNotMatch(layout, /₹|90-day|limited|slots/i);
  // Neither page sets its own, which would drop this one whole.
  for (const p of ["app/decode/page.tsx", "app/decode/quiz/page.tsx"]) assert.doesNotMatch(rendered(p), /openGraph|twitter:/, p);
});

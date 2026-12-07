/**
 * The Hashimoto's section may only repeat claims this site already makes.
 *
 * It exists because prospects ask for Hashimoto's proof by name, which makes
 * it the most tempting place on the site to stretch. On 25-Sep the request was
 * to relabel two named video clients as Hashimoto's cases and publish a "40%
 * antibody drop" for them. One of those women is on record here as a partial
 * thyroidectomy, the other as a general coaching client, and neither has a
 * published antibody number.
 *
 * So the rules are enforced rather than remembered: every woman named in this
 * section must already appear in SocialProof as a Hashimoto's client, and no
 * antibody result may be asserted anywhere in it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const PROOF = read("app/components/HashimotoProof.tsx");
const SOCIAL = read("app/components/SocialProof.tsx");
const VIDEO = read("app/components/VideoTestimonial.tsx");
const PAGE = read("app/decode/page.tsx");

const namesIn = (src: string) => [...src.matchAll(/name: "([^"]+)"/g)].map((m) => m[1]);

test("every woman named here is already published as a Hashimoto's client", () => {
  const names = namesIn(PROOF);
  assert.ok(names.length >= 2, "the section needs at least two named stories");
  const entries = SOCIAL.split(/\{\s*\n\s*name:/).slice(1);
  for (const n of names) {
    const entry = entries.find((e) => e.startsWith(` "${n}"`));
    assert.ok(entry, `${n} is not in SocialProof — this section may not introduce a new client`);
    assert.match(
      entry,
      /condition:\s*"Hashimoto/,
      `${n} is published as something other than Hashimoto's — her condition may not be changed to fit this section`,
    );
  }
});

test("the video clients are not quietly relabelled as Hashimoto's", () => {
  // Kshama Handa is on record as a partial thyroidectomy and Fathima P. as a
  // general thyroid coaching client. Neither is a Hashimoto's case, and a
  // thyroidectomy has no meaningful antibody story at all.
  assert.match(VIDEO, /Partial Thyroidectomy/i, "Kshama's actual condition is still recorded");
  for (const name of namesIn(VIDEO)) {
    assert.ok(
      !PROOF.includes(name),
      `${name} is a video-testimonial client and is not published as Hashimoto's — do not move her here`,
    );
  }
});

test("no antibody result is asserted, in any form", () => {
  // TPO antibodies swing on their own, rarely fall quickly, and track symptoms
  // poorly. A promised drop is unsupportable, and this audience researches.
  //
  // Comments are stripped first: the file's own header explains why the 25-Sep
  // "40% drop" request was refused, and that explanation must not read as the
  // claim it exists to forbid.
  const shipped = PROOF.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
  assert.doesNotMatch(
    shipped,
    /\b\d+\s*%\s*(drop|fall|reduction|lower)|\b(anti-?\s?TPO|TPO)\b[^.\n]{0,40}\b\d{2,}\b/i,
    "an antibody number or percentage drop appeared — it must never be asserted here",
  );
  assert.match(shipped, /rise and fall on their own/i, "the honest line about antibodies stays");
});

test("marker rows stay empty until real, dated, permissioned numbers exist", () => {
  assert.match(PROOF, /\/\*\* Real, dated, permissioned lab movements only\. Empty until then\. \*\//);
  assert.doesNotMatch(PROOF, /markers:\s*\[/, "a marker row was populated — the numbers must come from the owner");
});

test("on /decode it is the two quotes, verbatim, and one line", () => {
  // 7-Dec-2026 (owner approved: a shorter page, proof first). The premium
  // look draws both women's words and one line on what moves, in place of
  // the two list cards, which stay on the homepage path only.
  const start = PROOF.indexOf("function PremiumBody");
  const end = PROOF.indexOf("export default function HashimotoProof");
  assert.ok(start > -1 && end > start, "PremiumBody is defined before the section");
  const body = PROOF.slice(start, end);

  // Verbatim means read from HASHIMOTO_STORIES, never retyped in the markup.
  assert.match(body, /HASHIMOTO_STORIES\.map\(/, "the quotes come from the shared data");
  assert.match(body, /\{h\.quote\}/, "each quote is rendered whole");
  assert.match(body, /\{h\.name\}/, "each quote keeps her name");
  assert.doesNotMatch(body, /I cried on our first call|I walked in expecting/, "a quote was typed in by hand");
  assert.match(PROOF, /\{premium && <PremiumBody \/>\}/, "the premium look renders it");

  // The list cards are the homepage's only.
  assert.match(
    PROOF,
    /\{!premium && \(\s*<div className="mt-4 grid[^"]*">\s*<Column/,
    "the two list cards render without `premium` only",
  );

  // The one line repeats the lists' claims and adds none: no number (the
  // hormone names T3 and T4 aside), no em dash, and the honest antibody line
  // stays.
  const note = body.match(/<p className="hp-p-note">([\s\S]*?)<\/p>/)?.[1].replace(/\s+/g, " ").trim() ?? "";
  assert.ok(note.length > 0, "the one line is there");
  assert.doesNotMatch(note, /(?<![A-Za-z])\d/, "no number in the line");
  assert.doesNotMatch(note, /—/, "no em dash in visible copy");
  assert.match(note, /eight to twelve weeks/);
  assert.match(note, /rise and fall on their own/);
});

test("the section carries the same qualifier the rest of the page carries", () => {
  assert.match(PROOF, /Individual results vary/i);
  assert.match(PROOF, /replaces your doctor/i);
});

test("the page renders it once, after the proof blocks", () => {
  const at = PAGE.indexOf("<HashimotoProof premium />");
  assert.ok(at > -1, "the section is on the page");
  assert.equal(PAGE.indexOf("<HashimotoProof premium />", at + 1), -1, "and only once");
  // /decode's own proof blocks since 7-Dec-2026 (the Aakash order, proof
  // first): CaseWall (before/after, with the WhatsApp messages folded in)
  // and ClientStories (videos), in app/decode/proof/. Hashimoto's has its
  // own band further down the page.
  const wall = PAGE.indexOf("<CaseWall />");
  const videos = PAGE.indexOf("<ClientStories />");
  assert.ok(wall > -1 && videos > -1, "both proof blocks are on the page");
  assert.ok(at > wall && at > videos, "it follows them");
});

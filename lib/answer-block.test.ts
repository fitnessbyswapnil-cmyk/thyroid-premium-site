/**
 * Her question and half its answer on the score screen
 * (app/decode/AnswerBlock.tsx), RENDERED and read: the words and their order for
 * all five questions, the lines that depend on her answers, and the mask.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HER_QUESTIONS, NO_REPORT_LINE, TABLET_LINE, TIRED, herQuestion, type HerQuestion } from "./her-question.ts";

const root = join(import.meta.dirname, "..");
const FILE = "app/decode/AnswerBlock.tsx";
const STYLES = "app/decode/premium/answer-block.css";
const read = (p: string) => readFileSync(join(root, p), "utf8");
const requireFromRoot = createRequire(join(root, "package.json"));

/** The component as a module node can load. Its stylesheet is a stand-in. */
const js = ts
  .transpileModule(read(FILE), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replace(/(from\s+|import\s+)"([^"]+)"/g, (_, kw, spec) => {
    const to = spec.endsWith(".css") ? "data:text/javascript,"
      : spec === "../../lib/her-question" ? pathToFileURL(join(root, "lib/her-question.ts")).href
      : pathToFileURL(requireFromRoot.resolve(spec)).href;
    return `${kw}"${to}"`;
  });
const { default: AnswerBlock } = (await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)) as {
  default: FC<{ question: HerQuestion; tablet: boolean; noReport: boolean }>;
};

const draw = (question: HerQuestion, tablet = false, noReport = false) =>
  renderToStaticMarkup(createElement(AnswerBlock, { question, tablet, noReport }));
/** The words on the page, one entry for each heading or line. */
const lines = (html: string) => html.split(/<[^>]+>/).map((x) => x.trim()).filter(Boolean);

test("each question: what she asked, what he can say now, what he cannot say yet", () => {
  assert.equal(HER_QUESTIONS.length, 5);
  for (const q of HER_QUESTIONS) {
    assert.deepEqual(lines(draw(q)), [
      "You asked", q.ask,
      "What I can tell you now", q.now, ...(q.care ? [q.care] : []),
      "What I cannot tell you yet", q.notYet,
    ]);
  }
});

test("the tablet line and the doctor line stand under Now, the report line under Not yet", () => {
  const tired = herQuestion(TIRED)!;
  assert.deepEqual(lines(draw(tired, true, true)), [
    "You asked", tired.ask,
    "What I can tell you now", tired.now, TABLET_LINE, "If it is new or strong, see your doctor first.",
    "What I cannot tell you yet", tired.notYet, NO_REPORT_LINE,
  ]);
  const [first] = HER_QUESTIONS;
  assert.ok(!draw(first, true).includes(NO_REPORT_LINE));
  assert.ok(!draw(first, false, true).includes(TABLET_LINE));
});

test("Clarity masks the whole block, and nothing in it can be tapped", () => {
  const html = draw(HER_QUESTIONS[0], true, true);
  assert.match(html, /^<section[^>]*data-clarity-mask="true"/);
  assert.doesNotMatch(html, /<(a|button|input)\b/);
});

test("the block brings its stylesheet, and every class it uses has a rule there", () => {
  assert.ok(existsSync(join(root, STYLES)));
  assert.match(read(FILE), /import "\.\/premium\/answer-block\.css"/);
  const css = read(STYLES);
  const used = new Set([...draw(herQuestion(TIRED)!).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(" ")));
  for (const name of used) assert.match(css, new RegExp(`\\.${name}[\\s:,){]`), name);
});

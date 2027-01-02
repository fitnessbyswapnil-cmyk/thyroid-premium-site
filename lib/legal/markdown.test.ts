import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { markdownToHtml, slugify } from "./markdown.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

/** What a reader sees: tags stripped, entities decoded, whitespace collapsed. */
function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The source with its markdown markers removed, whitespace collapsed. */
function sourceText(md: string): string {
  return md
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      if (/^\s*-{3,}\s*$/.test(line)) return ""; // horizontal rule
      if (line.includes("|") && /^[\s|:-]*$/.test(line)) return ""; // table delimiter row
      let text = line.replace(/^#{1,3}\s+/, "").replace(/^>\s?/, "").replace(/^-\s+/, "");
      if (text.trimStart().startsWith("|")) text = text.replace(/\|/g, " ");
      return text.replace(/\*\*/g, "");
    })
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

/** Asserts every non-void tag is closed, in order. */
function assertBalanced(html: string): void {
  const stack: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)[^>]*>/g)) {
    const [, closing, name] = m;
    if (name === "br" || name === "hr") continue;
    if (closing) assert.equal(stack.pop(), name, `</${name}> closes the wrong tag`);
    else stack.push(name);
  }
  assert.deepEqual(stack, [], "unclosed tags");
}

test("headings # ## ### get id slugs, unique within one document", () => {
  const html = markdownToHtml(
    "# Terms of Service\n\n## 12. Fees, Payment and Instalments\n\n### Notes & **Remarks**\n\n## Notes & Remarks",
  );
  assert.equal(
    html,
    [
      '<h1 id="terms-of-service">Terms of Service</h1>',
      '<h2 id="12-fees-payment-and-instalments">12. Fees, Payment and Instalments</h2>',
      '<h3 id="notes-remarks">Notes &amp; <strong>Remarks</strong></h3>',
      '<h2 id="notes-remarks-1">Notes &amp; Remarks</h2>',
    ].join("\n"),
  );
  assert.equal(slugify("No-Refund, Cancellation & Program Deferment Policy"), "no-refund-cancellation-program-deferment-policy");
  assert.equal(markdownToHtml("#### Not a heading"), "<p>#### Not a heading</p>");
});

test("**bold** becomes <strong>, inside quotes and across a sentence", () => {
  assert.equal(
    markdownToHtml('These Terms ("**Terms**") bind **Swapnil Umbarkar** and **no claim, express or implied,** is made.'),
    '<p>These Terms ("<strong>Terms</strong>") bind <strong>Swapnil Umbarkar</strong> and <strong>no claim, express or implied,</strong> is made.</p>',
  );
  // An unmatched marker is text, not a tag.
  assert.equal(markdownToHtml("a ** b"), "<p>a ** b</p>");
});

test("- bullet lists", () => {
  assert.equal(
    markdownToHtml('1.1 In these Terms:\n\n- **"Fee"** means the total.\n- **"Website"** means the site.\n\n1.2 Headings.'),
    [
      "<p>1.1 In these Terms:</p>",
      "<ul>",
      '<li><strong>"Fee"</strong> means the total.</li>',
      '<li><strong>"Website"</strong> means the site.</li>',
      "</ul>",
      "<p>1.2 Headings.</p>",
    ].join("\n"),
  );
});

test("GFM pipe tables with a header row", () => {
  const md = [
    "| Deliverable | Timeline |",
    "|---|---|",
    "| Onboarding call (45–60 minutes) | Within seven (7) days |",
    "| **Diet Plan 2** | Week 5 |",
    "| Short row |",
  ].join("\n");
  assert.equal(
    markdownToHtml(md),
    [
      "<table>",
      "<thead>",
      "<tr>",
      "<th>Deliverable</th>",
      "<th>Timeline</th>",
      "</tr>",
      "</thead>",
      "<tbody>",
      "<tr>",
      "<td>Onboarding call (45–60 minutes)</td>",
      "<td>Within seven (7) days</td>",
      "</tr>",
      "<tr>",
      "<td><strong>Diet Plan 2</strong></td>",
      "<td>Week 5</td>",
      "</tr>",
      "<tr>",
      "<td>Short row</td>",
      "<td></td>",
      "</tr>",
      "</tbody>",
      "</table>",
    ].join("\n"),
  );
});

test("> blockquotes", () => {
  assert.equal(
    markdownToHtml("**Acceptance declaration:**\n\n> I have read and agree.\n> All fees are final."),
    [
      "<p><strong>Acceptance declaration:</strong></p>",
      "<blockquote>",
      "<p>I have read and agree.<br>\nAll fees are final.</p>",
      "</blockquote>",
    ].join("\n"),
  );
});

test("--- horizontal rules", () => {
  assert.equal(markdownToHtml("Before.\n\n---\n\n## 2. Next"), '<p>Before.</p>\n<hr>\n<h2 id="2-next">2. Next</h2>');
});

test("paragraphs: blank lines split them, single newlines become <br>", () => {
  const md = [
    "**Heal Thyroid with Swapnil**",
    "**Version:** 1.0",
    "",
    "2.2 Acceptance is recorded by one of the following:",
    "(a) ticking the checkbox;",
    "(b) replying \"I agree\"; or",
    "(c) signing.",
  ].join("\n");
  assert.equal(
    markdownToHtml(md),
    [
      "<p><strong>Heal Thyroid with Swapnil</strong><br>",
      "<strong>Version:</strong> 1.0</p>",
      "<p>2.2 Acceptance is recorded by one of the following:<br>",
      "(a) ticking the checkbox;<br>",
      '(b) replying "I agree"; or<br>',
      "(c) signing.</p>",
    ].join("\n"),
  );
  assert.equal(markdownToHtml("a\r\nb"), "<p>a<br>\nb</p>", "CRLF line endings");
});

test("bare https:// URLs become links, trailing punctuation stays outside", () => {
  assert.equal(
    markdownToHtml("**\"Website\"** means https://swapnilumbarkarfitness.in, its sub-domains."),
    '<p><strong>"Website"</strong> means <a href="https://swapnilumbarkarfitness.in">https://swapnilumbarkarfitness.in</a>, its sub-domains.</p>',
  );
  assert.equal(
    markdownToHtml("published at [https://swapnilumbarkarfitness.in/refund-policy], which"),
    '<p>published at [<a href="https://swapnilumbarkarfitness.in/refund-policy">https://swapnilumbarkarfitness.in/refund-policy</a>], which</p>',
  );
  assert.equal(
    markdownToHtml("See (https://example.com/a). Or https://en.wikipedia.org/wiki/A_(b)."),
    '<p>See (<a href="https://example.com/a">https://example.com/a</a>). Or <a href="https://en.wikipedia.org/wiki/A_(b)">https://en.wikipedia.org/wiki/A_(b)</a>.</p>',
  );
  assert.equal(
    markdownToHtml("Website: https://swapnilumbarkarfitness.in"),
    '<p>Website: <a href="https://swapnilumbarkarfitness.in">https://swapnilumbarkarfitness.in</a></p>',
  );
  assert.equal(markdownToHtml("just https:// alone"), "<p>just https:// alone</p>");
});

test("all text is HTML-escaped, quotes too inside attributes", () => {
  assert.equal(
    markdownToHtml('Cancellation & <script>alert("x")</script>'),
    '<p>Cancellation &amp; &lt;script&gt;alert("x")&lt;/script&gt;</p>',
  );
  assert.equal(
    markdownToHtml("Pay at https://x.in/pay?a=1&b=it's"),
    '<p>Pay at <a href="https://x.in/pay?a=1&amp;b=it&#39;s">https://x.in/pay?a=1&amp;b=it\'s</a></p>',
  );
});

/**
 * The policy texts: lib/legal/*-v1-0.ts when those exist, else the owner's
 * files in ~/Downloads (not in the repo), else the test skips.
 */
async function loadPolicy(moduleFile: string, exportName: string, downloadsFile: string): Promise<string | null> {
  const modulePath = path.join(here, moduleFile);
  if (existsSync(modulePath)) {
    const mod = await import(pathToFileURL(modulePath).href);
    assert.equal(typeof mod[exportName], "string", `${moduleFile} exports ${exportName}`);
    return mod[exportName] as string;
  }
  const downloadsPath = path.join(homedir(), "Downloads", downloadsFile);
  if (existsSync(downloadsPath)) return readFileSync(downloadsPath, "utf8");
  return null;
}

const POLICIES = [
  { name: "Terms of Service", module: "terms-v1-0.ts", exportName: "TERMS_V1_0_MD", downloads: "terms-of-service_1.md" },
  { name: "No-Refund Policy", module: "refund-v1-0.ts", exportName: "REFUND_V1_0_MD", downloads: "refund-policy_1.md" },
  // Versions 1.1 to 1.4 live in the repo only; there is no owner's file to fall back to.
  { name: "Terms of Service v1.1", module: "terms-v1-1.ts", exportName: "TERMS_V1_1_MD", downloads: "terms-of-service_v1-1.md" },
  { name: "No-Refund Policy v1.1", module: "refund-v1-1.ts", exportName: "REFUND_V1_1_MD", downloads: "refund-policy_v1-1.md" },
  { name: "Terms of Service v1.2", module: "terms-v1-2.ts", exportName: "TERMS_V1_2_MD", downloads: "terms-of-service_v1-2.md" },
  { name: "No-Refund Policy v1.2", module: "refund-v1-2.ts", exportName: "REFUND_V1_2_MD", downloads: "refund-policy_v1-2.md" },
  { name: "Terms of Service v1.3", module: "terms-v1-3.ts", exportName: "TERMS_V1_3_MD", downloads: "terms-of-service_v1-3.md" },
  { name: "No-Refund Policy v1.3", module: "refund-v1-3.ts", exportName: "REFUND_V1_3_MD", downloads: "refund-policy_v1-3.md" },
  { name: "Terms of Service v1.4", module: "terms-v1-4.ts", exportName: "TERMS_V1_4_MD", downloads: "terms-of-service_v1-4.md" },
  { name: "No-Refund Policy v1.4", module: "refund-v1-4.ts", exportName: "REFUND_V1_4_MD", downloads: "refund-policy_v1-4.md" },
];

for (const policy of POLICIES) {
  test(`${policy.name}: every word and character survives, only markers are consumed`, async (t) => {
    const md = await loadPolicy(policy.module, policy.exportName, policy.downloads);
    if (md === null) {
      t.skip(`neither lib/legal/${policy.module} nor ~/Downloads/${policy.downloads} exists`);
      return;
    }
    const html = markdownToHtml(md);

    assert.equal(visibleText(html), sourceText(md));
    assertBalanced(html);
    assert.doesNotMatch(html, /\*\*/, "no bold marker left over");

    const lines = md.replace(/\r\n?/g, "\n").split("\n");
    const count = (re: RegExp) => lines.filter((l) => re.test(l)).length;
    assert.equal((html.match(/<hr>/g) ?? []).length, count(/^-{3,}\s*$/), "one <hr> per ---");
    assert.equal((html.match(/<h2 /g) ?? []).length, count(/^## /), "one <h2> per ##");
    assert.equal((html.match(/<table>/g) ?? []).length, count(/^\|[\s:|-]*-[\s:|-]*$/), "one <table> per delimiter row");

    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, "heading ids are unique");

    for (const m of html.matchAll(/href="([^"]+)"/g)) {
      assert.match(m[1], /^https:\/\//, `links are https: ${m[1]}`);
      assert.doesNotMatch(m[1], /[.,;:!?)\]]$/, `no trailing punctuation in ${m[1]}`);
    }
  });
}

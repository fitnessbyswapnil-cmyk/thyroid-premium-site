/**
 * A small markdown-to-HTML converter for the two policy texts (Terms of
 * Service and the No-Refund Policy).
 *
 * Dependency-free on purpose: the Workers bundle is capped at 3 MB gzipped
 * and the policies use only a handful of constructs, so a full CommonMark
 * parser would be dead weight. It handles exactly what they use:
 *
 *   - `#`, `##`, `###` headings, each with an id slug (see `slugify`);
 *   - `**bold**`;
 *   - `- ` bullet lists;
 *   - GFM pipe tables with a header row;
 *   - `> ` blockquotes;
 *   - `---` horizontal rules;
 *   - paragraphs, where a single newline becomes `<br>` (GFM `breaks: true`),
 *     so clause items such as "(a) ..." and lines such as "**Version:** 1.0"
 *     stay on their own lines;
 *   - bare http(s):// URLs, which become links with trailing punctuation
 *     kept outside the link.
 *
 * Anything else (ordered lists, italics, code, raw HTML) is left as plain,
 * escaped text. The visible text keeps every character of the source: only
 * markdown markers are consumed. markdown.test.ts checks that against both
 * policies.
 */

const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/;
const RULE = /^ {0,3}-{3,}[ \t]*$/;
const BULLET = /^ {0,3}-[ \t]+(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const TABLE_DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const BOLD = /\*\*(\S(?:[\s\S]*?\S)?)\*\*/g;
const URL = /https?:\/\/[^\s<>"[\]]+/g;
/** Characters that end a sentence rather than a URL. */
const URL_TRAILING = ".,:;!?'\"*_~";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * The id a heading gets: lower case, every run of characters other than a-z
 * and 0-9 turned into one hyphen, hyphens trimmed from the ends. Bold markers
 * are ignored. "## 12. Fees, Payment and Instalments" -> "12-fees-payment-and-instalments".
 */
export function slugify(text: string): string {
  const slug = text
    .replace(/\*\*/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

/** Splits a URL match from the sentence punctuation that follows it. */
function trimUrl(match: string): [url: string, rest: string] {
  let end = match.length;
  for (;;) {
    const ch = match[end - 1];
    if (URL_TRAILING.includes(ch)) {
      end--;
      continue;
    }
    if (ch === ")") {
      const body = match.slice(0, end);
      const opens = body.split("(").length - 1;
      const closes = body.split(")").length - 1;
      if (closes > opens) {
        end--;
        continue;
      }
    }
    break;
  }
  return [match.slice(0, end), match.slice(end)];
}

/** Escapes text and turns bare URLs in it into links. */
function linkify(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(URL)) {
    const index = m.index ?? 0;
    const [url, rest] = trimUrl(m[0]);
    out += escapeHtml(text.slice(last, index));
    if (/^https?:\/\/[^/?#\s]/.test(url)) {
      out += `<a href="${escapeAttr(url)}">${escapeHtml(url)}</a>`;
    } else {
      out += escapeHtml(url);
    }
    out += escapeHtml(rest);
    last = index + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

/** Inline markdown: **bold**, bare URLs, and newlines as <br>. */
function renderInline(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(BOLD)) {
    const index = m.index ?? 0;
    out += linkify(text.slice(last, index));
    out += `<strong>${linkify(m[1])}</strong>`;
    last = index + m[0].length;
  }
  out += linkify(text.slice(last));
  return out.replace(/\n/g, "<br>\n");
}

/** Cells of one table row, with the outer pipes removed. `\|` is a literal pipe. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && row[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (row[i] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += row[i];
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isTableStart(lines: string[], i: number): boolean {
  const header = lines[i];
  const delimiter = lines[i + 1];
  if (header === undefined || delimiter === undefined) return false;
  if (!header.includes("|") || !delimiter.includes("|")) return false;
  if (!TABLE_DELIMITER.test(delimiter)) return false;
  return splitRow(header).length === splitRow(delimiter).length;
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

/** True when the line at i opens a block that ends the paragraph before it. */
function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    BULLET.test(line) ||
    isTableStart(lines, i)
  );
}

function renderBlocks(lines: string[], usedIds: Set<string>): string[] {
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      const base = slugify(heading[2]);
      let id = base;
      for (let n = 1; usedIds.has(id); n++) id = `${base}-${n}`;
      usedIds.add(id);
      out.push(`<h${level} id="${escapeAttr(id)}">${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        inner.push((QUOTE.exec(lines[i]) as RegExpExecArray)[1]);
        i++;
      }
      out.push(`<blockquote>\n${renderBlocks(inner, usedIds).join("\n")}\n</blockquote>`);
      continue;
    }

    if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length && BULLET.test(lines[i])) {
        const item = [(BULLET.exec(lines[i]) as RegExpExecArray)[1].trim()];
        i++;
        // A line that starts no block of its own continues the item (GFM lazy continuation).
        while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines, i)) {
          item.push(lines[i].trim());
          i++;
        }
        items.push(`<li>${renderInline(item.join("\n"))}</li>`);
      }
      out.push(`<ul>\n${items.join("\n")}\n</ul>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = splitRow(lines[i]);
      const width = header.length;
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|") && !startsBlock(lines, i)) {
        const cells = splitRow(lines[i]).slice(0, width);
        while (cells.length < width) cells.push("");
        rows.push(cells);
        i++;
      }
      const head = `<tr>\n${header.map((c) => `<th>${renderInline(c)}</th>`).join("\n")}\n</tr>`;
      const body = rows
        .map((row) => `<tr>\n${row.map((c) => `<td>${renderInline(c)}</td>`).join("\n")}\n</tr>`)
        .join("\n");
      out.push(
        `<table>\n<thead>\n${head}\n</thead>` + (rows.length ? `\n<tbody>\n${body}\n</tbody>` : "") + "\n</table>",
      );
      continue;
    }

    const paragraph = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines, i)) {
      paragraph.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${renderInline(paragraph.join("\n"))}</p>`);
  }

  return out;
}

/**
 * Converts the policy markdown to an HTML string. Every piece of source text
 * is HTML-escaped; heading ids are unique within one call.
 */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  return renderBlocks(lines, new Set()).join("\n");
}

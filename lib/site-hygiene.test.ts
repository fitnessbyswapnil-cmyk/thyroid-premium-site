/**
 * Site hygiene: the build needs no network for fonts, the worker carries only
 * the Google API it uses, the operator inbox's install manifest stays on the
 * inbox, redirects take one hop, and the crawl rules match intent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

const read = (p: string) => readFileSync(p, "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const SOURCES = [...walk("app"), ...walk("lib")];

// ── Fonts ──────────────────────────────────────────────────────────────────

test("no font is fetched from Google at build time: next/font/google is not imported anywhere in app/ or lib/", () => {
  const hits = SOURCES.filter((f) => /^import[^\n]*from\s+["']next\/font\/google["']/m.test(read(f)));
  assert.deepEqual(hits, [], "a next/font/google import makes the Cloudflare build depend on fonts.googleapis.com");
});

test("every next/font/local src file is in the repo", () => {
  let seen = 0;
  for (const f of SOURCES) {
    const src = read(f);
    if (!/^import[^\n]*from\s+["']next\/font\/local["']/m.test(src)) continue;
    for (const m of src.matchAll(/path:\s*["']([^"']+\.woff2)["']/g)) {
      seen++;
      const file = join(dirname(f), m[1]);
      assert.ok(existsSync(file), `${f} loads ${m[1]}, which is not in the repo`);
    }
  }
  assert.ok(seen >= 7, `expected the site's and the desk's font files, found ${seen}`);
});

/** Code points mapped by a WOFF2 font's cmap (formats 4 and 12). */
function woff2CodePoints(file: string): Set<number> {
  const buf = readFileSync(file);
  assert.equal(buf.toString("latin1", 0, 4), "wOF2", `${file} is not a WOFF2 file`);
  const numTables = buf.readUInt16BE(12);
  let off = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[off++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error("bad UIntBase128");
  };
  let cmapStart = -1;
  let cmapLen = 0;
  let pos = 0;
  for (let i = 0; i < numTables; i++) {
    const flags = buf[off++];
    const tagIdx = flags & 0x3f;
    let tag = "";
    if (tagIdx === 63) {
      tag = buf.toString("latin1", off, off + 4);
      off += 4;
    }
    const version = flags >> 6;
    const origLength = base128();
    // glyf (10) and loca (11) are transformed at version 0; every other table at version != 0.
    const isGlyfLoca = tagIdx === 10 || tagIdx === 11 || tag === "glyf" || tag === "loca";
    const transformed = isGlyfLoca ? version === 0 : version !== 0;
    const length = transformed ? base128() : origLength;
    if (tagIdx === 0 || tag === "cmap") {
      cmapStart = pos;
      cmapLen = length;
    }
    pos += length;
  }
  const totalCompressed = buf.readUInt32BE(20);
  const data = brotliDecompressSync(buf.subarray(off, off + totalCompressed));
  assert.ok(cmapStart >= 0, `${file} has no cmap`);
  const cmap = data.subarray(cmapStart, cmapStart + cmapLen);

  const cps = new Set<number>();
  const n = cmap.readUInt16BE(2);
  for (let i = 0; i < n; i++) {
    const platform = cmap.readUInt16BE(4 + i * 8);
    const sub = cmap.readUInt32BE(8 + i * 8);
    if (platform !== 0 && platform !== 3) continue;
    const format = cmap.readUInt16BE(sub);
    if (format === 4) {
      const segX2 = cmap.readUInt16BE(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = cmap.readUInt16BE(ends + s * 2);
        const start = cmap.readUInt16BE(starts + s * 2);
        const delta = cmap.readUInt16BE(deltas + s * 2);
        const ro = cmap.readUInt16BE(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g: number;
          if (ro === 0) g = (c + delta) & 0xffff;
          else {
            const gi = ranges + s * 2 + ro + (c - start) * 2;
            g = cmap.readUInt16BE(gi);
            if (g !== 0) g = (g + delta) & 0xffff;
          }
          if (g !== 0) cps.add(c);
        }
      }
    } else if (format === 12) {
      const groups = cmap.readUInt32BE(sub + 12);
      for (let gi = 0; gi < groups; gi++) {
        const start = cmap.readUInt32BE(sub + 16 + gi * 12);
        const end = cmap.readUInt32BE(sub + 20 + gi * 12);
        for (let c = start; c <= end; c++) cps.add(c);
      }
    }
  }
  return cps;
}

test("the rupee sign (U+20B9) is in the site's Inter and Newsreader files, with basic latin", () => {
  for (const f of ["app/fonts/inter-var.woff2", "app/fonts/newsreader-600.woff2", "app/fonts/poppins-700.woff2"]) {
    const cps = woff2CodePoints(f);
    assert.ok(cps.has(0x20b9), `${f} has no U+20B9: the rupee sign would fall out of the face`);
    assert.ok(cps.has(0x41) && cps.has(0x30) && cps.has(0x0101), `${f} must hold latin AND latin-ext`);
  }
});

test("the desk fonts hold basic latin", () => {
  for (const f of ["newsreader-desk-var", "ibm-plex-sans-var", "ibm-plex-mono-400", "ibm-plex-mono-500", "caveat-600"]) {
    const cps = woff2CodePoints(`app/fonts/${f}.woff2`);
    assert.ok(cps.has(0x41) && cps.has(0x7a) && cps.has(0x30), `${f} is missing basic latin`);
  }
});

test("each font family ships its OFL licence", () => {
  for (const fam of ["Inter", "Newsreader", "Caveat", "IBMPlexSans", "IBMPlexMono", "Poppins", "Montserrat"]) {
    assert.match(read(`app/fonts/OFL-${fam}.txt`), /SIL Open Font License/);
  }
});

// ── googleapis ─────────────────────────────────────────────────────────────

test("nothing imports the googleapis root (it bundles every Google API into the worker)", () => {
  const hits = SOURCES.filter((f) => /^import[^\n]*from\s+["']googleapis["']/m.test(read(f)));
  assert.deepEqual(hits, []);
  assert.match(read("lib/google.ts"), /from "googleapis\/build\/src\/apis\/sheets\/index\.js"/);
});

test("every GoogleAuth still passes clientOptions: googleClientOptions (AGENTS.md)", () => {
  let n = 0;
  for (const f of SOURCES) {
    const src = read(f);
    for (const m of src.matchAll(/new google\.auth\.GoogleAuth\(\{/g)) {
      n++;
      const body = src.slice(m.index, src.indexOf("})", m.index));
      assert.match(body, /clientOptions:\s*googleClientOptions/, `${f}: a GoogleAuth without googleClientOptions`);
    }
  }
  // The floor only proves the regex still finds the clients. It was 12 on
  // 01c5d72; #220 retired two of them (the /api/booking-access Cashfree/Sheets
  // check and the /api/leads appender) and #223 a third (/api/booking is a
  // no-op now), which leaves 9.
  assert.ok(n >= 9, `expected the 9 GoogleAuth clients, found ${n}`);
});

test("the slim google object is the real Sheets client and auth classes", async () => {
  const { google } = await import("./google.ts");
  assert.equal(typeof google.sheets, "function");
  assert.equal(typeof google.auth.GoogleAuth, "function");
  assert.equal(typeof google.auth.JWT, "function");
  const sheets = google.sheets({ version: "v4" });
  assert.equal(typeof sheets.spreadsheets.values.get, "function");
});

// ── Manifest ───────────────────────────────────────────────────────────────

test("the inbox install manifest is linked from /inbox only; the site has its own", () => {
  assert.ok(!existsSync("app/manifest.ts"), "app/manifest.ts is linked from EVERY page by Next");
  assert.ok(!existsSync("app/manifest.json") && !existsSync("app/manifest.webmanifest"));

  const inbox = JSON.parse(read("public/inbox.webmanifest"));
  assert.equal(inbox.id, "/inbox", "the installed inbox keeps its identity (implicit id was start_url)");
  assert.equal(inbox.start_url, "/inbox");
  assert.equal(inbox.scope, "/inbox");
  assert.match(read("app/inbox/page.tsx"), /manifest: "\/inbox\.webmanifest"/);

  const site = JSON.parse(read("public/site.webmanifest"));
  assert.equal(site.start_url, "/");
  assert.doesNotMatch(JSON.stringify(site), /inbox|WhatsApp/i);
  assert.match(read("app/layout.tsx"), /manifest: "\/site\.webmanifest"/);
  for (const icon of [...inbox.icons, ...site.icons]) {
    const p = icon.src === "/favicon.ico" ? "app/favicon.ico" : `public${icon.src}`;
    assert.ok(existsSync(p), `manifest icon ${icon.src} is missing`);
  }
});

// ── Redirects ──────────────────────────────────────────────────────────────

test("/payment goes straight to /decode, and no redirect lands on another redirect", async () => {
  const { default: config } = await import("../next.config.ts");
  const rules = (await config.redirects!()) as { source: string; destination: string }[];
  const bySource = new Map(rules.map((r) => [r.source, r.destination]));
  assert.equal(bySource.get("/payment"), "/decode");
  for (const r of rules) {
    assert.ok(!bySource.has(r.destination), `${r.source} → ${r.destination} hops again to ${bySource.get(r.destination)}`);
  }
});

// ── Crawl rules ────────────────────────────────────────────────────────────

test("robots.txt keeps crawlers out of the operator tools and the API, and leaves the thank-you pages to their noindex", async () => {
  const { default: robots } = await import("../app/robots.ts");
  const r = robots();
  const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
  const disallow = rules.flatMap((x) => [x.disallow ?? []].flat());
  for (const p of ["/admin", "/crm", "/inbox", "/api/"]) assert.ok(disallow.includes(p), `${p} is not disallowed`);
  for (const p of ["/session-booked", "/booking-confirmed", "/payment-success", "/", "/decode"]) {
    assert.ok(!disallow.includes(p), `${p} must stay crawlable`);
  }
  assert.equal(r.sitemap, "https://www.swapnilumbarkarfitness.in/sitemap.xml");
});

test("the sitemap lists only the indexable public pages", async () => {
  const { default: sitemap } = await import("../app/sitemap.ts");
  assert.deepEqual(
    sitemap().map((e) => e.url),
    [
      "https://www.swapnilumbarkarfitness.in/",
      "https://www.swapnilumbarkarfitness.in/privacy",
      "https://www.swapnilumbarkarfitness.in/terms-of-service",
      "https://www.swapnilumbarkarfitness.in/refund-policy",
    ],
  );
});

test("the thank-you and booking pages are noindex through a pass-through layout", () => {
  for (const d of ["session-booked", "booking-confirmed", "payment-success"]) {
    assert.match(read(`app/${d}/page.tsx`), /^"use client";/, `${d}: if the page stops being a client page, move the metadata into it`);
    const layout = read(`app/${d}/layout.tsx`);
    assert.match(layout, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/);
    assert.match(layout, /return children;/, `${d}: the layout must render nothing of its own`);
  }
});

test("a mistyped URL gets a page with a way back to /decode and to /", () => {
  const nf = read("app/not-found.tsx");
  assert.match(nf, /href="\/decode"/);
  assert.match(nf, /href="\/"/);
});

// ── Privacy policy ─────────────────────────────────────────────────────────

test("the privacy policy names today's processors, not the retired ones, and no consult fee", () => {
  const p = read("app/privacy/page.tsx").replace(/\s+/g, " ");
  for (const gone of ["Vercel", "Make", "Stape", "AiSensy", "pay for a consultation"]) {
    assert.ok(!p.includes(gone), `privacy still says "${gone}"`);
  }
  for (const kept of ["Cloudflare", "Microsoft Clarity", "Google Analytics", "Cal.com", "Cashfree", "Fathom", "WhatsApp"]) {
    assert.ok(p.includes(kept), `privacy does not name ${kept}`);
  }
});

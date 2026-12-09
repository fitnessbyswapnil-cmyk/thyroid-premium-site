import localFont from "next/font/local";

/**
 * The operator desk's faces, shared by /admin, /crm and /inbox: the /decode
 * pair. Poppins 700 sets headings (variable --f-serif, name kept so every
 * component keeps reading it), Inter sets text, and Inter again sets figures
 * (--f-mono), with tabular numerals switched on by the desk wrapper.
 *
 * Self-hosted from this folder (see scripts/build-fonts.py) instead of
 * next/font/google, which downloads the files from Google at build time and
 * fails the Cloudflare build when that download flakes. Loading them here, in
 * one module, also means the three routes get the very same files and cache.
 *
 * The variable names are unchanged from the earlier faces: everything
 * downstream reads var(--f-serif) / var(--f-sans) / var(--f-mono).
 *
 * The variable files are declared once per weight, the way Google's CSS
 * declared them, so a weight that is not listed still resolves to
 * the nearest listed face rather than to a new in-between rendering.
 */
export const deskSerif = localFont({
  src: [{ path: "./poppins-700.woff2", weight: "700", style: "normal" }],
  variable: "--f-serif",
  display: "swap",
  adjustFontFallback: "Arial",
});

export const deskSans = localFont({
  src: [
    { path: "./inter-var.woff2", weight: "400", style: "normal" },
    { path: "./inter-var.woff2", weight: "500", style: "normal" },
    { path: "./inter-var.woff2", weight: "600", style: "normal" },
    { path: "./inter-var.woff2", weight: "700", style: "normal" },
  ],
  variable: "--f-sans",
  display: "swap",
});

export const deskMono = localFont({
  src: [
    { path: "./inter-var.woff2", weight: "400", style: "normal" },
    { path: "./inter-var.woff2", weight: "500", style: "normal" },
    { path: "./inter-var.woff2", weight: "600", style: "normal" },
  ],
  variable: "--f-mono",
  display: "swap",
});

/** All three variables, for the wrapper element of each desk route. */
export const deskFontVariables = `${deskSerif.variable} ${deskSans.variable} ${deskMono.variable}`;

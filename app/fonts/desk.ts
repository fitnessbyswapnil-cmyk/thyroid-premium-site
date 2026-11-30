import localFont from "next/font/local";

/**
 * The operator desk's three faces, shared by /admin, /crm and /inbox.
 *
 * Self-hosted from this folder (see scripts/build-fonts.py) instead of
 * next/font/google, which downloads the files from Google at build time and
 * fails the Cloudflare build when that download flakes. Loading them here, in
 * one module, also means the three routes get the very same files and cache.
 *
 * Latin only, exactly as before. The variable names are unchanged: everything
 * downstream reads var(--f-serif) / var(--f-sans) / var(--f-mono).
 *
 * The variable files are declared once per weight, the way Google's CSS
 * declared them, so a weight that is not listed (700 here) still resolves to
 * the nearest listed face rather than to a new in-between rendering.
 */
export const deskSerif = localFont({
  src: [
    { path: "./newsreader-desk-var.woff2", weight: "400", style: "normal" },
    { path: "./newsreader-desk-var.woff2", weight: "500", style: "normal" },
    { path: "./newsreader-desk-var.woff2", weight: "600", style: "normal" },
  ],
  variable: "--f-serif",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

export const deskSans = localFont({
  src: [
    { path: "./ibm-plex-sans-var.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-sans-var.woff2", weight: "500", style: "normal" },
    { path: "./ibm-plex-sans-var.woff2", weight: "600", style: "normal" },
  ],
  variable: "--f-sans",
  display: "swap",
});

export const deskMono = localFont({
  src: [
    { path: "./ibm-plex-mono-400.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-mono-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--f-mono",
  display: "swap",
});

/** All three variables, for the wrapper element of each desk route. */
export const deskFontVariables = `${deskSerif.variable} ${deskSans.variable} ${deskMono.variable}`;

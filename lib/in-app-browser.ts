/**
 * lib/in-app-browser.ts: PURE. Is this page open inside Instagram, Facebook or
 * an app like them, and the link that opens it in Chrome instead.
 *
 * Those apps show a page in a browser of their own, which often cannot open
 * GPay or PhonePe. WhatsApp opens links in the phone's browser, so it is not on
 * the list.
 */

/** Barcelona is Threads. */
const APPS = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Barcelona|Line\/|Twitter|Snapchat|MicroMessenger/i;

/** Which phone she is on when the page is open inside such an app, else null. */
export function inAppBrowser(ua: string): "android" | "ios" | null {
  if (!APPS.test(ua)) return null;
  if (/Android/i.test(ua)) return "android";
  return /iPhone|iPad|iPod/i.test(ua) ? "ios" : null;
}

/** Android: opens an https address in Chrome. A phone without Chrome opens the address itself. */
export const chromeIntent = (url: string): string =>
  `intent://${url.replace(/^https:\/\//, "")}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;

/** lib/in-app-browser.ts: which browsers get a way out before the pay button, and the link that opens Chrome. */
import test from "node:test";
import assert from "node:assert/strict";
import { chromeIntent, inAppBrowser } from "./in-app-browser.ts";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A146B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83";

test("Instagram, Facebook, Messenger and Threads are told apart by phone", () => {
  for (const ua of [
    `${ANDROID} Instagram 361.0.0.46.88 Android (34/14; 450dpi; 1080x2125; samsung; SM-A146B)`,
    `${ANDROID} [FB_IAB/FB4A;FBAV/490.0.0.50.82;]`,
    `${ANDROID} [FB_IAB/Orca-Android;FBAV/490.0.0.50.82;]`,
    `${ANDROID} Barcelona 361.0.0.46.88 Android`,
  ]) assert.equal(inAppBrowser(ua), "android", ua);
  for (const ua of [
    `${IPHONE} Instagram 361.0.0.35.82 (iPhone14,5; iOS 18_1; en_IN)`,
    `${IPHONE} [FBAN/FBIOS;FBAV/490.0.0.50.82;FBDV/iPhone14,5]`,
    `${IPHONE} [FBAN/MessengerForiOS;FBAV/490.0.0.50.82;FBDV/iPhone14,5]`,
    `${IPHONE} Barcelona 361.0.0.35.82 (iPhone14,5; iOS 18_1)`,
  ]) assert.equal(inAppBrowser(ua), "ios", ua);
});

test("a normal browser, a link opened from WhatsApp and a computer get no way out", () => {
  for (const ua of [
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    `${ANDROID} WhatsApp/2.24.25.80 A`,
    `${IPHONE} WhatsApp/24.25.80 i`,
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "",
  ]) assert.equal(inAppBrowser(ua), null, ua);
});

test("the Chrome link holds the same page, names Chrome, and falls back to the page itself", () => {
  const page = "https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_1766900000000_aaaaaa";
  const link = chromeIntent(page);
  const [address, rest] = link.split("#Intent;");
  assert.equal(address, page.replace("https://", "intent://"));
  assert.deepEqual(rest.split(";"), [
    "scheme=https", "package=com.android.chrome", `S.browser_fallback_url=${encodeURIComponent(page)}`, "end",
  ]);
});

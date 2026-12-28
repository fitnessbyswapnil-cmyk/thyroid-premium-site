/**
 * lib/photo-kind.ts: what her photo or PDF is, from her caption, the file
 * name, her answer to the report question and her booking. Pure, no I/O.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { countsAsReport, photoKind, type PhotoKindInput } from "./photo-kind.ts";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-12-07T10:00:00Z");

/** No caption, no file name, nothing known about her. */
const bare = (over: Partial<PhotoKindInput> = {}): PhotoKindInput => ({ flow: null, booking: null, now: NOW, ...over });
/** She booked, then said yes, nothing has arrived, and her call is tomorrow. */
const FLOW = { reportAnswer: "yes" as const, reportAnsweredAt: NOW - HOUR, reportReceivedAt: null };
const BOOKING = { createdMs: NOW - 2 * HOUR, startMs: NOW + 24 * HOUR };
const expected = (over: Partial<PhotoKindInput> = {}) => bare({ flow: FLOW, booking: BOOKING, ...over });

test("a payment word in her caption or the file name: payment", () => {
  for (const words of [
    "payment done", "Paid", "pay kar diya", "UPI", "gpay", "Google Pay", "PhonePe", "paytm se bheja",
    "transaction id 1234", "txn 1234", "UTR 1234", "NEFT", "imps", "RTGS", "receipt", "Invoice", "cashfree",
    "500 rupees", "Rs 500", "rs.500", "Rs. 5,000", "5000rs", "₹500", "₹ 500", "screenshot",
    "paise bhej diye", "payment ho gaya", "Paisa transfer ho gaya", "razorpay se kiya", "bill", "ss dekh lo", "SS",
    "पेमेंट केले आहे", "पेमेंटचा स्क्रीनशॉट", "पैसे भेज दिए हैं", "भुगतान हो गया",
    "report ke 500 rupaye bhej diye", "report ke liye 500 rupay", "fee", "Report fees done sir", "Amount transferred, report bhejti hu",
    "transfer", "INR 500", "bank statement", "रिपोर्ट के लिए 500 रुपये भेज दिए", "500 रुपए", "रिपोर्ट की फीस", "फी दिली",
  ]) {
    assert.equal(photoKind(bare({ caption: words })), "payment", `caption: ${words}`);
  }
  for (const name of ["Screenshot_20261207-101500.png", "payment-receipt.pdf", "PaymentReceipt2026.pdf", "UPI_1234.jpg", "GPay123.png", "Rs_500.pdf", "razorpay_order_1.png", "Pharmacy_Bill_1.pdf", "Thyroid_Fat_Loss_Fees.pdf", "Transfer_Report_1.pdf", "statement_report.pdf"]) {
    assert.equal(photoKind(bare({ filename: name })), "payment", `file: ${name}`);
  }
});

test("payment words win over report words, and over a report she was about to send", () => {
  assert.equal(photoKind(bare({ caption: "payment for thyroid report" })), "payment");
  assert.equal(photoKind(bare({ caption: "my report", filename: "Screenshot_1.png" })), "payment");
  assert.equal(photoKind(expected({ caption: "payment ho gaya" })), "payment");
});

test("a report word in her caption, and only ordinary words beside it: report", () => {
  for (const words of [
    "My report", "reports", "TSH", "t3 and t4", "T3,T4", "T3T4 TSH", "FT3", "ft4", "thyroid report", "thyroid test", "blood test", "thyrocare",
    "Dr Lal PathLabs", "lalpath", "pathlabs", "Metropolis", "CBC", "_report_", "report👍", "TSH 5.6", "TSH-5.6", "Report 28/12",
    "Hello sir, this is my latest blood report. Please check, thank you 🙏", "Report attached", "report page 2", "Lab report 12 Dec 2026",
    "ye meri nayi report hai, dekh lijiye", "purani report bheji hai sir", "maza report pathavla aahe, bagha",
    "ही माझी रिपोर्ट", "यह मेरी थायरॉइड की रिपोर्ट है", "थायरॉईड TSH", "सर, ब्लड टेस्ट की रिपोर्ट देखिए",
  ]) {
    assert.equal(photoKind(bare({ caption: words })), "report", `caption: ${words}`);
  }
});

test("a report word in the file name: report", () => {
  for (const name of ["TSH_report-2026.pdf", "report2026.pdf", "2026TSH.pdf", "T3_T4_1.pdf", "BloodReport.pdf", "TSHReport.pdf", "blood-test.pdf", "LalPathLabs_12.pdf", "lab_1.pdf", "Thyroid_Profile.pdf", "Profile-Thyroid.pdf", "ThyroidPanel.pdf", "Thyroid_Function_1.pdf", "थायरॉइड_रिपोर्ट.pdf"]) {
    assert.equal(photoKind(bare({ filename: name })), "report", `file: ${name}`);
  }
  for (const name of ["Thyroid diet plan.pdf", "Thyroid_Coaching.pdf", "thyroid ebook.pdf", "थायरॉइड.pdf"]) {
    assert.equal(photoKind(expected({ filename: name })), "unsure", `file: ${name}`);
  }
});

test("a caption of ordinary words only, or emoji, says nothing: like no caption, the facts decide", () => {
  for (const words of ["Please check sir", "ye lijiye sir 🙏", "🙏", "👍❤️", "Hello sir", "thyroid", "lab", "सर हे बघा", "नमस्ते सर", "..."]) {
    assert.equal(photoKind(bare({ caption: words })), "unsure", words);
    assert.equal(photoKind(expected({ caption: words })), "report", `call ahead: ${words}`);
    assert.equal(photoKind(expected({ caption: words, filename: "Meal plan.pdf" })), "unsure", "the file has a name of its own");
    assert.equal(countsAsReport("unsure", words), true, words);
  }
});

test("countsAsReport: a report, or a file we cannot place that came with no words of hers", () => {
  assert.equal(countsAsReport("report", "My TSH report"), true);
  assert.equal(countsAsReport("report", undefined), true);
  for (const none of [undefined, "", "  "]) assert.equal(countsAsReport("unsure", none), true);
  for (const words of ["aaj ka lunch", "report kal bhejungi", "15000", "ok?"]) assert.equal(countsAsReport("unsure", words), false, words);
  assert.equal(countsAsReport("payment", undefined), false);
  assert.equal(countsAsReport("payment", "payment done"), false);
});

test("a word inside another word is not that word", () => {
  for (const words of ["label", "prepaid", "collab", "Payal", "reporter", "cupid", "24 hours 5", "flowers 2", "t30", "att4", "comparison", "billing", "class", "boss", "सुपेमेंट"]) {
    assert.equal(photoKind(bare({ caption: words })), "unsure", words);
  }
  assert.equal(photoKind(bare({ filename: "ss_1.png" })), "unsure", "ss is a word only in her own caption");
  for (const name of ["IMG-20261207-WA0001.jpg", "DOC-20261207-WA0002.pdf", "document.pdf", "", "   "]) {
    assert.equal(photoKind(bare({ filename: name, caption: name })), "unsure", name);
  }
});

test("a report word with any other word, or a question mark: unsure", () => {
  for (const words of [
    "report kal bhejungi", "report nahi hai", "Report nahin mili", "kaunsi report?", "which report", "report abhi nahi aayi",
    "will send report tomorrow", "no report", "report later", "report baad mein bhej dungi", "my report is not ready", "TSH report bhejunga",
    "report bheju?", "my report?", "Report nai hai, ye meri dawai hai", "Done sir, report bhejti hu", "report pending", "15000 sent. report soon",
    "I am at lab", "thyroid ki goli roz leti hu", "थायरॉईड की दवा", "notes on my report", "माझा रिपोर्टचा फोटो", "रिपोर्टसाठी 500", "blood test karwa liya, report parso aayegi", "report udya pathavte",
    "उद्या रिपोर्ट पाठवते", "रिपोर्ट कल भेजूंगी", "रिपोर्ट नाही", "रिपोर्ट नहीं है",
  ]) {
    assert.equal(photoKind(bare({ caption: words })), "unsure", words);
    assert.equal(photoKind(expected({ caption: words })), "unsure", `call ahead: ${words}`);
  }
  assert.equal(photoKind(bare({ caption: "is this ok?", filename: "TSH_report.pdf" })), "report", "the file names itself");
  assert.equal(photoKind(bare({ caption: "payment done, report kal bhejungi" })), "payment", "payment still wins");
});

test("no caption and no name of its own: report only when she said she has one, for this booking, before the call, and none has arrived", () => {
  assert.equal(photoKind(expected()), "report");
  assert.equal(photoKind(expected({ flow: { ...FLOW, reportAnswer: "old" } })), "report");
  for (const name of [
    "IMG-20261207-WA0001.jpg", "DOC-20261207-WA0002.pdf", "WhatsApp Image 2026-12-07 at 10.32.11.jpeg",
    "WhatsApp Image 2026-12-07 at 10.32.11 AM (1).jpeg", "20261207_103211.jpg", "  ",
    `img${"1".repeat(5000)}z`, // only the first 200 characters of a name are read
  ]) {
    assert.equal(photoKind(expected({ caption: "  ", filename: name })), "report", `no name of its own: ${name}`);
  }
  for (const name of ["Meal plan.pdf", "STK-20261207-WA0003.webp", "aadhaar.jpg", "जेवण.jpg"]) {
    assert.equal(photoKind(expected({ filename: name })), "unsure", `a name of its own: ${name}`);
  }
  for (const words of ["aaj ka lunch 😋", "good morning sir", "78.4", "15000 sir", "please check?"]) {
    assert.equal(photoKind(expected({ caption: words })), "unsure", `a caption about something else: ${words}`);
  }
  assert.equal(photoKind(expected({ booking: { ...BOOKING, createdMs: FLOW.reportAnsweredAt } })), "report", "answered the moment it was made");

  const unsure: [string, Partial<PhotoKindInput>][] = [
    ["nothing known about her", { flow: null }],
    ["she said no", { flow: { ...FLOW, reportAnswer: "no" } }],
    ["she never answered", { flow: { ...FLOW, reportAnswer: null, reportAnsweredAt: null } }],
    ["no time on her answer", { flow: { ...FLOW, reportAnsweredAt: null } }],
    ["a report is already in", { flow: { ...FLOW, reportReceivedAt: NOW - HOUR / 2 } }],
    ["no booking", { booking: null }],
    ["booking time unknown", { booking: { startMs: BOOKING.startMs } }],
    ["booking time unreadable", { booking: { ...BOOKING, createdMs: NaN } }],
    ["her answer is older than the booking", { booking: { ...BOOKING, createdMs: FLOW.reportAnsweredAt + 1 } }],
    ["the call has started", { booking: { ...BOOKING, startMs: NOW } }],
    ["the call is over", { booking: { ...BOOKING, startMs: NOW - HOUR } }],
    ["call time unreadable", { booking: { ...BOOKING, startMs: NaN } }],
  ];
  for (const [why, over] of unsure) assert.equal(photoKind(expected(over)), "unsure", why);
});

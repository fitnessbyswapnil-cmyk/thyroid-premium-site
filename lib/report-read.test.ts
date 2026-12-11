/**
 * lib/report-read.ts: the rules that decide whether a report's numbers can be
 * used, and the shape of the one API request. Every extraction here is a
 * made-up fixture; no report is read and no API is called (the client is a
 * fake that records what it was given).
 */
import test from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  apiFailureLabel,
  checkReading,
  isoDateOf,
  nameMatches,
  parsePrintedNumber,
  readReportFile,
  reportReadModel,
  type ReportExtraction,
  type ReportReadClient,
} from "./report-read.ts";
import { EXTRACT_MODEL } from "./call-extract.ts";
import { statusOf } from "./root-cause.ts";

// 12 Dec 2026, 11:30 IST.
const NOW = Date.parse("2026-12-12T06:00:00Z");
const HER = { firstNames: ["Test"], now: NOW };

const marker = (o: Partial<ReportExtraction["markers"][number]> = {}): ReportExtraction["markers"][number] => ({
  marker: "TSH", value: "6.8", unit: "uIU/mL", ref_low: "0.4", ref_high: "4.2", ref_text: "0.4 - 4.2", flag: "unknown", ...o,
});
const report = (o: Partial<ReportExtraction> = {}): ReportExtraction => ({
  patient_name_printed: "MRS. TEST LEAD",
  lab_name: "Example Diagnostics",
  report_date: "2026-11-20",
  markers: [marker(), marker({ marker: "Haemoglobin", value: "11.2", unit: "g/dL", ref_low: "12", ref_high: "15.5", ref_text: "12 - 15.5" })],
  ...o,
});

// ── Values ──────────────────────────────────────────────────────────────────

test("a value counts only when it is a plain number; commas only as thousands", () => {
  for (const [raw, want] of [
    ["6.8", 6.8], [" 120 ", 120], [".5", 0.5], ["-1.2", -1.2], ["1,234", 1234], ["2,50,000", 250000], ["1,234,567.5", 1234567.5],
  ] as const) assert.equal(parsePrintedNumber(raw), want, raw);
  for (const raw of ["", "?", "<0.1", "> 40", "6.8 H", "6,8", "1,23,4567", "Nil", "6.8.1", "1e3", "NaN"]) {
    assert.equal(parsePrintedNumber(raw), null, raw);
  }
});

// ── Her name ────────────────────────────────────────────────────────────────

test("the printed name matches her first name whatever the case, dots, titles or word order", () => {
  for (const printed of ["MRS. TEST LEAD", "Lead Test", "test lead", "Smt.Test Lead", "TEST-LEAD", "Ms TEST"]) {
    assert.equal(nameMatches(printed, ["Test"]), true, printed);
  }
  assert.equal(nameMatches("ANN MARIE LEAD", ["Annmarie"]), true, "words written apart");
  assert.equal(nameMatches("ANNMARIE LEAD", ["Ann"]), false, "a part of a word is not her name");
});

test("a different or missing name never matches", () => {
  assert.equal(nameMatches("TESTINA LEAD", ["Test"]), false, "a longer name that starts the same");
  assert.equal(nameMatches("OTHER PERSON", ["Test"]), false);
  assert.equal(nameMatches("T. LEAD", ["Test"]), false, "an initial is not a match");
  assert.equal(nameMatches("", ["Test"]), false);
  assert.equal(nameMatches("MRS. TEST LEAD", []), false, "no name of hers to compare with");
  assert.equal(nameMatches("MRS. TEST LEAD", ["T"]), false, "one letter is too little to compare");
});

test("a report date must be a real yyyy-mm-dd day", () => {
  assert.equal(isoDateOf("2026-11-20"), "2026-11-20");
  for (const raw of ["", "2026-02-30", "20/11/2026", "2026-1-5", "Nov 20 2026"]) assert.equal(isoDateOf(raw), null, raw);
});

// ── The rules ───────────────────────────────────────────────────────────────

test("a good report is verified, with its markers exactly as printed and no flag from the model", () => {
  const x = report({ markers: [marker({ flag: "normal" })] });
  const r = checkReading(x, HER);
  assert.equal(r.status, "verified");
  if (r.status !== "verified") return;
  assert.equal(r.reportDate, "2026-11-20");
  assert.deepEqual(r.markers, [{ name: "TSH", value: 6.8, unit: "uIU/mL", low: 0.4, high: 4.2 }]);
  // The model called it normal; the code, from the printed range, says high.
  assert.equal(statusOf(r.markers[0]), "high");
  assert.ok(!("flag" in r.markers[0]), "the model's flag is not kept");
  assert.ok(!JSON.stringify(r).includes("TEST LEAD"), "the printed name is not in the result");
});

test("a report whose name is someone else's needs a check", () => {
  assert.deepEqual(checkReading(report({ patient_name_printed: "MR. OTHER PERSON" }), HER), { status: "needs_check", reason: "name_mismatch" });
  assert.deepEqual(checkReading(report({ patient_name_printed: "" }), HER), { status: "needs_check", reason: "name_mismatch" });
});

test("a report older than 12 months needs a check; one exactly a year old passes", () => {
  assert.deepEqual(checkReading(report({ report_date: "2025-10-01" }), HER), { status: "needs_check", reason: "too_old" });
  assert.deepEqual(checkReading(report({ report_date: "2025-12-11" }), HER), { status: "needs_check", reason: "too_old" });
  assert.equal(checkReading(report({ report_date: "2025-12-12" }), HER).status, "verified");
});

test("a missing, unreal or future date needs a check", () => {
  for (const report_date of ["", "2026-02-30", "2026-12-13"]) {
    assert.deepEqual(checkReading(report({ report_date }), HER), { status: "needs_check", reason: "no_date" }, report_date);
  }
  assert.equal(checkReading(report({ report_date: "2026-12-12" }), HER).status, "verified", "today in India is fine");
});

test("a photo that is not a lab report needs a check", () => {
  const blank: ReportExtraction = { patient_name_printed: "", lab_name: "", report_date: "", markers: [] };
  assert.deepEqual(checkReading(blank, HER), { status: "needs_check", reason: "not_a_lab_report" });
});

test("one value that is not a plain number holds back the whole report", () => {
  const x = report({ markers: [marker(), marker({ marker: "Vitamin D", value: "<4.0" })] });
  assert.deepEqual(checkReading(x, HER), { status: "needs_check", reason: "unparsed_value" });
  assert.deepEqual(checkReading(report({ markers: [marker({ value: "?" })] }), HER), { status: "needs_check", reason: "unparsed_value" });
});

test("a value without a usable printed range needs a check", () => {
  const cases = [
    marker({ ref_low: "", ref_high: "", ref_text: "" }),
    marker({ ref_low: "", ref_high: "", ref_text: "See trimester ranges" }),
    marker({ ref_low: "4.2", ref_high: "0.4" }),
    marker({ ref_high: "4.2 (adults)" }),
  ];
  for (const m of cases) assert.deepEqual(checkReading(report({ markers: [m] }), HER), { status: "needs_check", reason: "no_range" }, JSON.stringify(m));
  // One printed limit is a range: "< 200".
  const oneSided = checkReading(report({ markers: [marker({ marker: "Cholesterol", value: "230", ref_low: "", ref_high: "200" })] }), HER);
  assert.equal(oneSided.status, "verified");
});

test("the rules run in a fixed order, so the reason is always the first that fails", () => {
  const all = report({ patient_name_printed: "OTHER PERSON", report_date: "2020-01-01", markers: [marker({ value: "?", ref_low: "", ref_high: "" })] });
  assert.deepEqual(checkReading(all, HER), { status: "needs_check", reason: "name_mismatch" });
  assert.deepEqual(checkReading({ ...all, patient_name_printed: "Test Lead" }, HER), { status: "needs_check", reason: "too_old" });
});

// ── The request ─────────────────────────────────────────────────────────────

function fakeClient(reply: { stop_reason: string; parsed_output: ReportExtraction | null }) {
  const calls: Record<string, unknown>[] = [];
  const client = { messages: { parse: async (params: Record<string, unknown>) => (calls.push(params), reply) } };
  return { client: client as unknown as ReportReadClient, calls };
}

test("a photo goes as an image block, a PDF as a document block, with the strict schema and the model asked for", async () => {
  const { client, calls } = fakeClient({ stop_reason: "end_turn", parsed_output: report() });
  const photo = await readReportFile(client, { base64: "AAAA", mime: "image/jpeg" }, "model-a");
  assert.deepEqual(photo, { ok: true, extraction: report() });
  await readReportFile(client, { base64: "BBBB", mime: "application/pdf" }, "model-b");

  const [a, b] = calls as Array<{ model: string; system: string; output_config: { format: { type: string } }; messages: Array<{ content: Array<{ type: string; source?: { media_type: string; data: string } }> }> }>;
  assert.equal(a.model, "model-a");
  assert.equal(b.model, "model-b");
  assert.equal(a.output_config.format.type, "json_schema");
  assert.deepEqual(a.messages[0].content[0], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } });
  assert.deepEqual(b.messages[0].content[0], { type: "document", source: { type: "base64", media_type: "application/pdf", data: "BBBB" } });
  assert.match(a.system, /Do not interpret, explain, diagnose or advise/);
});

test("a refusal or an answer without the structured result is not a reading", async () => {
  assert.deepEqual(await readReportFile(fakeClient({ stop_reason: "refusal", parsed_output: null }).client, { base64: "A", mime: "image/png" }, "m"), { ok: false, error: "refused" });
  assert.deepEqual(await readReportFile(fakeClient({ stop_reason: "max_tokens", parsed_output: null }).client, { base64: "A", mime: "image/png" }, "m"), { ok: false, error: "no_output" });
});

test("the model is REPORT_READ_MODEL when set, else the call extractor's", () => {
  assert.equal(reportReadModel({}), EXTRACT_MODEL);
  assert.equal(reportReadModel({ REPORT_READ_MODEL: "  " }), EXTRACT_MODEL);
  assert.equal(reportReadModel({ REPORT_READ_MODEL: "model-x" }), "model-x");
});

test("a failed API call is logged by its status only, never its message", () => {
  assert.equal(apiFailureLabel(new Anthropic.APIError(429, undefined, "slow down", undefined)), "api_429");
  assert.equal(apiFailureLabel(new Anthropic.APIConnectionError({ message: "offline" })), "api_connection");
  assert.equal(apiFailureLabel(new Error("anything at all")), "api_failed");
});

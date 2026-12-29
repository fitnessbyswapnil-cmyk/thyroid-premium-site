/** lib/call-extract.ts: what the prompt tells the AI about the call, read as source (the prompt is not exported). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the AI is told the call is a 60-minute consultation, not a free one", () => {
  const source = readFileSync(new URL("./call-extract.ts", import.meta.url), "utf8");
  const prompt = source.slice(source.indexOf("const SYSTEM = `"));
  assert.match(prompt, /\nThe call is a 60-minute consultation\. The transcript may mix English, Hindi and Hinglish\.\n/);
  assert.doesNotMatch(prompt, /\bfree\b/i);
});

import test from "node:test";
import assert from "node:assert/strict";
import type { Schema } from "./types.ts";
import { problemWith } from "./validate.ts";

const SCHEMA: Schema = {
  type: "object",
  properties: {
    phone: { type: "string", minLength: 10, maxLength: 16, pattern: "^[+0-9 ]+$" },
    field: { type: "string", enum: ["msg1", "msg2"] },
    amount: { type: "integer", minimum: 1, maximum: 100 },
    on: { type: "boolean" },
    list: { type: "array", maxItems: 2, items: { type: "string" } },
    input: { type: "object" },
  },
  required: ["phone"],
  additionalProperties: false,
};
const phone = "9000000001";

test("good arguments have no problem, and a free-form object inside stays free", () => {
  assert.equal(problemWith(SCHEMA, { phone }), null);
  assert.equal(problemWith(SCHEMA, { phone, field: "msg1", amount: 5, on: false, list: ["a", "b"], input: { any: { thing: 1 } } }), null);
});

test("each wrong argument is named in one sentence", () => {
  const cases: [unknown, RegExp][] = [
    [{}, /"phone" is missing/],
    [[], /must be a set of fields/],
    [null, /must be a set of fields/],
    [{ phone: 9000000001 }, /"phone" must be text/],
    [{ phone: "" }, /"phone" is empty/],
    [{ phone: "900" }, /"phone" is too short/],
    [{ phone: "9".repeat(17) }, /"phone" is too long/],
    [{ phone: "90000x0001" }, /"phone" is not in the right form/],
    [{ phone, field: "msg9" }, /"field" must be one of: msg1, msg2/],
    [{ phone, amount: 1.5 }, /whole number/],
    [{ phone, amount: 0 }, /1 or more/],
    [{ phone, amount: 101 }, /100 or less/],
    [{ phone, amount: NaN }, /whole number/],
    [{ phone, on: "true" }, /"on" must be yes or no/],
    [{ phone, list: ["a", "b", "c"] }, /too many/],
    [{ phone, list: ["a", 2] }, /"list" 2 must be text/],
    [{ phone, extra: 1 }, /"extra" is not something this takes/],
    [JSON.parse(`{"phone":"${phone}","__proto__":{}}`), /"__proto__" is not something this takes/],
  ];
  for (const [value, want] of cases) assert.match(problemWith(SCHEMA, value) ?? "", want, JSON.stringify(value));
});

test("the sentence never repeats the value", () => {
  assert.doesNotMatch(problemWith(SCHEMA, { phone: "private words here" }) ?? "", /private/);
});

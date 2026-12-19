import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bookingEventFor } from "./booking-routing.ts";
import { defaultFlags } from "./automation-flags.ts";

test("switch off, as it is by default: every band books 60 minutes", () => {
  for (const band of ["Hot", "Warm", "Cool", null] as const) {
    assert.equal(bookingEventFor(band, { band_routing: false }), "60min", String(band));
    assert.equal(bookingEventFor(band, defaultFlags()), "60min", String(band));
  }
});

test("switch on: Hot books 60 minutes, Warm and Cool 15, no band 60", () => {
  const on = { band_routing: true };
  assert.equal(bookingEventFor("Hot", on), "60min");
  assert.equal(bookingEventFor("Warm", on), "15min");
  assert.equal(bookingEventFor("Cool", on), "15min");
  assert.equal(bookingEventFor(null, on), "60min");
});

test("it imports types only, so the D1 binding never reaches the browser", () => {
  const src = readFileSync(new URL("./booking-routing.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /^import (?!type )/m);
});

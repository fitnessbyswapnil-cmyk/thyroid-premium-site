/**
 * lib/identity-hash.ts: the hashed identity the browser pushes (TRK-03, PR 1).
 *
 * Three things are pinned here, all with fakes (no browser, no network):
 *  1. THE VALUE. em_sha256, ph_sha256 and fn_sha256 are the same hex digests
 *     the server legs send for the same person. The comparison is against the
 *     server's own hashValue / hashPhone (lib/server-tracking.ts).
 *  2. THE STORE. It holds hashes and check numbers only, never a readable
 *     email, phone or name, and it gives a hash back only for the exact value
 *     the hash was made from.
 *  3. THE FAILURES. No hasher, a refused storage, a failing digest: nothing
 *     throws, nothing rejects, and the answer is simply "not ready".
 *
 * What the pushes carry is in lib/datalayer-identity.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";

import {
  createIdentityHasher,
  HASHED_IDENTITY_STORE,
  HASHED_KEYS,
  KEPT_PER_KEY,
  normalizeEmail,
  normalizeFirstName,
  normalizePhone,
  sha256Hex,
  type DigestLike,
  type StorageLike,
} from "./identity-hash.ts";
import { hashPhone, hashValue } from "./server-tracking.ts";

// Made up. Never a real person's details in a test.
const HER = { email: " Meera.Example@Example.org ", phone: "9000000002", first_name: " Meera " };

const subtle = webcrypto.subtle as unknown as DigestLike;
const nodeSha = (text: string) => createHash("sha256").update(text).digest("hex");

function fakeStorage(seed: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(seed));
  const box: StorageLike = {
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => void data.set(k, String(v)),
  };
  return { data, box };
}

/** A hasher that counts its digests, over the real SHA-256. */
function counting() {
  const calls: string[] = [];
  const digest: DigestLike = {
    digest: (algorithm, bytes) => {
      calls.push(new TextDecoder().decode(bytes as Uint8Array));
      return subtle.digest(algorithm, bytes);
    },
  };
  return { calls, digest };
}

const hasherOver = (box: StorageLike | undefined, digest: DigestLike | undefined = subtle) =>
  createIdentityHasher({ storage: () => box, subtle: () => digest });

// ── 1. The value ────────────────────────────────────────────────────────────

test("the three keys this file adds, and no other", () => {
  assert.deepEqual([...HASHED_KEYS], ["em_sha256", "ph_sha256", "fn_sha256"]);
});

test("sha256Hex is plain lower-case hex SHA-256", async () => {
  assert.equal(await sha256Hex("abc", subtle), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(await sha256Hex("919000000002", subtle), nodeSha("919000000002"));
});

test("sha256Hex answers '' for nothing to hash or no hasher, without throwing", async () => {
  assert.equal(await sha256Hex("", subtle), "");
  assert.equal(await sha256Hex("abc", undefined), "");
  assert.equal(await sha256Hex("abc", null), "");
});

test("normalising: email trimmed and lower-cased, phone as digits with 91, first name trimmed and lower-cased", () => {
  assert.equal(normalizeEmail(" Meera.Example@Example.org "), "meera.example@example.org");
  assert.equal(normalizeEmail(undefined), "");
  for (const typed of ["9000000002", "+919000000002", "+91 90000 00002", "91-90000-00002", "09000000002"]) {
    assert.equal(normalizePhone(typed), "919000000002", typed);
  }
  assert.equal(normalizePhone(""), "");
  assert.equal(normalizePhone("abc"), "");
  assert.equal(normalizeFirstName("  Meera "), "meera");
  assert.equal(normalizeFirstName(undefined), "");
});

test("the browser's hashes equal the server's for the same email, phone and first name", async () => {
  const { box } = fakeStorage();
  const hasher = hasherOver(box);
  await hasher.prepare(HER);
  const ready = hasher.ready(HER);
  assert.equal(ready.em_sha256, hashValue(HER.email), "email: same digest as lib/server-tracking hashValue");
  assert.equal(ready.ph_sha256, hashPhone(HER.phone), "phone: same digest as lib/server-tracking hashPhone");
  assert.equal(ready.fn_sha256, hashValue(HER.first_name), "first name: same digest as hashValue");
  for (const key of HASHED_KEYS) assert.match(ready[key]!, /^[0-9a-f]{64}$/);
});

test("phone: with +91 and without it are one hash, the server's", async () => {
  for (const typed of ["9000000002", "+919000000002", "+91 90000 00002", "919000000002"]) {
    const hasher = hasherOver(fakeStorage().box);
    await hasher.prepare({ phone: typed });
    const got = hasher.ready({ phone: typed }).ph_sha256;
    assert.equal(got, hashPhone(typed), `${typed}: equal to the server's hash of the same text`);
    assert.equal(got, hashPhone("9000000002"), `${typed}: equal to the 10-digit form`);
    assert.equal(got, nodeSha("919000000002"));
  }
});

// ── 2. The store ────────────────────────────────────────────────────────────

test("what is stored: hashes and check numbers, nothing readable", async () => {
  const { box, data } = fakeStorage();
  await hasherOver(box).prepare(HER);
  assert.deepEqual([...data.keys()], [HASHED_IDENTITY_STORE], "one sessionStorage entry");
  const raw = data.get(HASHED_IDENTITY_STORE)!;
  assert.doesNotMatch(raw, /@/, "no email");
  assert.doesNotMatch(raw.replace(/[0-9a-f]{64}/g, ""), /\d{10}/, "no phone outside the digests");
  assert.doesNotMatch(raw, /meera|example/i, "no name, no email part");
  assert.doesNotMatch(raw, /9000000002/);
  const stored = JSON.parse(raw) as Record<string, Array<{ of: string; h: string }>>;
  assert.deepEqual(Object.keys(stored).sort(), ["em_sha256", "fn_sha256", "ph_sha256"]);
  for (const entries of Object.values(stored)) {
    assert.equal(entries.length, 1);
    for (const entry of entries) {
      assert.deepEqual(Object.keys(entry).sort(), ["h", "of"]);
      assert.match(entry.h, /^[0-9a-f]{64}$/);
      assert.match(entry.of, /^[0-9a-z]{1,7}$/);
    }
  }
});

test("READY for the exact value it was made from; NOT for any other value", async () => {
  const hasher = hasherOver(fakeStorage().box);
  await hasher.prepare({ phone: "9000000002", first_name: "Meera" });
  // Given: the same values, however they were typed.
  assert.deepEqual(hasher.ready({ phone: "+91 90000 00002", first_name: "meera " }), {
    ph_sha256: hashPhone("9000000002"),
    fn_sha256: hashValue("Meera"),
  });
  // Withheld: a different phone, a different first name, nothing at all.
  assert.deepEqual(hasher.ready({ phone: "9000000003", first_name: "Asha" }), {});
  assert.deepEqual(hasher.ready({ phone: "9000000003", first_name: "Meera" }), { fn_sha256: hashValue("Meera") });
  assert.deepEqual(hasher.ready({}), {});
  assert.deepEqual(hasher.ready(undefined), {});
});

test("not ready until the hashing has finished", async () => {
  const hasher = hasherOver(fakeStorage().box);
  const work = hasher.prepare({ phone: "9000000002" });
  assert.deepEqual(hasher.ready({ phone: "9000000002" }), {}, "asked in the same tick: nothing yet");
  await work;
  assert.equal(hasher.ready({ phone: "9000000002" }).ph_sha256, hashPhone("9000000002"));
});

test("empty fields are not hashed and never get a key", async () => {
  const { calls, digest } = counting();
  const hasher = hasherOver(fakeStorage().box, digest);
  await hasher.prepare({ email: "", phone: "", first_name: "Meera" });
  assert.deepEqual(calls, ["meera"]);
  assert.deepEqual(Object.keys(hasher.ready({ email: "", phone: "", first_name: "Meera" })), ["fn_sha256"]);
});

test("hashed once: a second prepare of the same values does no work", async () => {
  const { calls, digest } = counting();
  const hasher = hasherOver(fakeStorage().box, digest);
  await hasher.prepare(HER);
  await hasher.prepare(HER);
  await Promise.all([hasher.prepare(HER), hasher.prepare(HER)]);
  assert.equal(calls.length, 3, "one digest per field, once");
});

test("two prepares in the same tick share one digest per field", async () => {
  const { calls, digest } = counting();
  const hasher = hasherOver(fakeStorage().box, digest);
  await Promise.all([hasher.prepare({ phone: "9000000002" }), hasher.prepare({ phone: "+919000000002" })]);
  assert.deepEqual(calls, ["919000000002"]);
});

test("the next page in the same tab reads the stored hashes without hashing again", async () => {
  const { box } = fakeStorage();
  await hasherOver(box).prepare(HER);
  const { calls, digest } = counting();
  const nextPage = hasherOver(box, digest);
  assert.equal(nextPage.ready(HER).ph_sha256, hashPhone(HER.phone), "ready at once, from sessionStorage");
  await nextPage.prepare(HER);
  assert.deepEqual(calls, [], "nothing re-hashed");
});

test("a corrected phone: the old hash is not given for the new number; each number only ever gets its own", async () => {
  const hasher = hasherOver(fakeStorage().box);
  await hasher.prepare({ phone: "9000000002" });
  const corrected = { phone: "9000000003" };
  assert.deepEqual(hasher.ready(corrected), {}, "the first number's hash never rides with the second number");
  await hasher.prepare(corrected);
  assert.equal(hasher.ready(corrected).ph_sha256, hashPhone("9000000003"));
  assert.equal(hasher.ready({ phone: "9000000002" }).ph_sha256, hashPhone("9000000002"));
  assert.notEqual(hashPhone("9000000002"), hashPhone("9000000003"));
});

test("one visit, one field in three forms: first name at the quiz, full name at the calendar step, first name again on the booked page", async () => {
  const { calls, digest } = counting();
  const hasher = hasherOver(fakeStorage().box, digest);
  await hasher.prepare({ first_name: "Meera", phone: "9000000002" }); // the quiz gate
  await hasher.prepare({ first_name: "Meera Example", phone: "9000000002" }); // the calendar step
  // The booked page, in the same tick as its own persistUserIdentity: ready at once.
  const work = hasher.prepare({ first_name: "Meera", phone: "9000000002" });
  assert.deepEqual(hasher.ready({ first_name: "Meera", phone: "9000000002" }), {
    ph_sha256: hashPhone("9000000002"),
    fn_sha256: hashValue("Meera"),
  });
  await work;
  assert.deepEqual(calls, ["919000000002", "meera", "meera example"], "each text hashed once");
  assert.equal(hasher.ready({ first_name: "Meera Example" }).fn_sha256, hashValue("Meera Example"));
});

test(`at most ${KEPT_PER_KEY} values are kept per key, newest first; an older one is hashed again when it comes back`, async () => {
  const { box, data } = fakeStorage();
  const { calls, digest } = counting();
  const hasher = hasherOver(box, digest);
  const names = ["Asha", "Meera", "Kavya", "Diya", "Riya"];
  assert.equal(names.length, KEPT_PER_KEY + 1);
  for (const first_name of names) await hasher.prepare({ first_name });
  const stored = JSON.parse(data.get(HASHED_IDENTITY_STORE)!) as Record<string, Array<{ h: string }>>;
  assert.deepEqual(
    stored.fn_sha256.map((entry) => entry.h),
    names.slice(1).reverse().map((name) => hashValue(name)),
  );
  assert.deepEqual(hasher.ready({ first_name: names[0] }), {}, "the oldest fell off");
  await hasher.prepare({ first_name: names[0] });
  assert.equal(hasher.ready({ first_name: names[0] }).fn_sha256, hashValue(names[0]));
  assert.equal(calls.length, names.length + 1);
  // Giving the same value again does not grow the list.
  await hasher.prepare({ first_name: names[0] });
  assert.equal((JSON.parse(data.get(HASHED_IDENTITY_STORE)!) as typeof stored).fn_sha256.length, KEPT_PER_KEY);
});

test("two values for one key hashed at the same time: each ends up with its own hash, whichever finishes first", async () => {
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => (releaseFirst = resolve));
  let n = 0;
  const slowFirst: DigestLike = {
    digest: async (algorithm, bytes) => {
      if (n++ === 0) await gate;
      return subtle.digest(algorithm, bytes);
    },
  };
  const hasher = hasherOver(fakeStorage().box, slowFirst);
  const older = hasher.prepare({ phone: "9000000002" });
  const newer = hasher.prepare({ phone: "9000000003" });
  await newer;
  assert.deepEqual(hasher.ready({ phone: "9000000002" }), {}, "still being hashed");
  assert.equal(hasher.ready({ phone: "9000000003" }).ph_sha256, hashPhone("9000000003"));
  releaseFirst();
  await older;
  assert.equal(hasher.ready({ phone: "9000000003" }).ph_sha256, hashPhone("9000000003"));
  assert.equal(hasher.ready({ phone: "9000000002" }).ph_sha256, hashPhone("9000000002"));
});

// ── 3. The failures ─────────────────────────────────────────────────────────

test("no hasher (crypto.subtle missing): never ready, nothing thrown, nothing stored", async () => {
  const { box, data } = fakeStorage();
  const hasher = createIdentityHasher({ storage: () => box, subtle: () => undefined });
  await assert.doesNotReject(hasher.prepare(HER));
  assert.deepEqual(hasher.ready(HER), {});
  assert.equal(data.size, 0);
});

test("a hasher that throws or rejects: prepare still resolves, and a later prepare tries again", async () => {
  const { box } = fakeStorage();
  let broken = true;
  const flaky: DigestLike = {
    digest: (algorithm, bytes) => (broken ? Promise.reject(new Error("refused")) : subtle.digest(algorithm, bytes)),
  };
  const hasher = createIdentityHasher({
    storage: () => box,
    subtle: () => {
      if (broken) return flaky;
      return subtle;
    },
  });
  await assert.doesNotReject(hasher.prepare(HER));
  assert.deepEqual(hasher.ready(HER), {});
  broken = false;
  await hasher.prepare(HER);
  assert.equal(hasher.ready(HER).em_sha256, hashValue(HER.email));

  const throwing = createIdentityHasher({
    storage: () => box,
    subtle: () => {
      throw new Error("no crypto here");
    },
  });
  await assert.doesNotReject(throwing.prepare({ phone: "9000000004" }));
  assert.deepEqual(throwing.ready({ phone: "9000000004" }), {});
});

test("storage refused (reads and writes throw): the hashes are kept in memory for this page", async () => {
  const refusing: StorageLike = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
  };
  const hasher = hasherOver(refusing);
  await assert.doesNotReject(hasher.prepare(HER));
  assert.equal(hasher.ready(HER).ph_sha256, hashPhone(HER.phone));
  assert.equal(hasher.ready(HER).fn_sha256, hashValue(HER.first_name));
});

test("no storage at all, or a storage getter that throws: memory again", async () => {
  const none = hasherOver(undefined);
  await none.prepare(HER);
  assert.equal(none.ready(HER).em_sha256, hashValue(HER.email));

  const getterThrows = createIdentityHasher({
    storage: () => {
      throw new Error("SecurityError");
    },
    subtle: () => subtle,
  });
  await getterThrows.prepare(HER);
  assert.equal(getterThrows.ready(HER).em_sha256, hashValue(HER.email));
});

test("writes refused but reads allowed: memory takes over", async () => {
  const readOnly: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  const hasher = hasherOver(readOnly);
  await hasher.prepare(HER);
  assert.equal(hasher.ready(HER).ph_sha256, hashPhone(HER.phone));
});

test("anything else found in the storage entry is ignored, not trusted and not thrown on", async () => {
  for (const junk of [
    "not json",
    "null",
    "[]",
    JSON.stringify({ ph_sha256: "abc" }),
    JSON.stringify({ ph_sha256: { of: "zzzz", h: "a".repeat(64) } }),
    JSON.stringify({ ph_sha256: [null, 7, "x", { of: 5, h: "x" }] }),
    JSON.stringify({ ph_sha256: [{ of: "zzzz", h: "G".repeat(64) }] }),
    JSON.stringify({ other: [{ of: "a", h: "a".repeat(64) }] }),
  ]) {
    const { box } = fakeStorage({ [HASHED_IDENTITY_STORE]: junk });
    const hasher = hasherOver(box);
    assert.deepEqual(hasher.ready(HER), {}, junk);
    await hasher.prepare({ phone: HER.phone });
    assert.equal(hasher.ready(HER).ph_sha256, hashPhone(HER.phone), `${junk}: replaced by a real hash`);
  }
});

test("a well-formed entry for another value is kept in the store but not given out", async () => {
  const entry = { ph_sha256: [{ of: "notmine", h: "a".repeat(64) }] };
  const { box, data } = fakeStorage({ [HASHED_IDENTITY_STORE]: JSON.stringify(entry) });
  const hasher = hasherOver(box);
  assert.deepEqual(hasher.ready(HER), {});
  await hasher.prepare({ phone: HER.phone });
  assert.equal(hasher.ready(HER).ph_sha256, hashPhone(HER.phone));
  const stored = JSON.parse(data.get(HASHED_IDENTITY_STORE)!) as Record<string, Array<{ of: string }>>;
  assert.deepEqual(stored.ph_sha256.map((kept) => kept.of).slice(1), ["notmine"], "the newer one goes in front");
});

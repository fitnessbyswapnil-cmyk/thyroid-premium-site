/**
 * Hashed identity for the browser's dataLayer pushes (TRK-03, PR 1 of 2).
 *
 * The four conversion pushes (lead, initiate_checkout, purchase, schedule) and
 * metaUserDataReady carry three keys beside what they carried before:
 *
 *   em_sha256   SHA-256 of her email, trimmed and lower-cased
 *   ph_sha256   SHA-256 of her phone, digits with the country code
 *   fn_sha256   SHA-256 of her first name, trimmed and lower-cased
 *
 * Each is the lower-case hex digest of the same normalised text the server legs
 * hash (lib/server-tracking.ts hashValue / hashPhone), so for one person the
 * browser and the server hold the same value. lib/datalayer-identity.test.ts
 * checks that against the server's own functions.
 *
 * WHY A STORE. crypto.subtle.digest is asynchronous and the track functions
 * are not. So the hashes are made once, when she gives her details
 * (persistUserIdentity), kept in this tab's sessionStorage (and in memory where
 * the storage is refused), and each push reads whatever is ready. A push whose
 * hash is not ready yet goes out without that key: its event id is unchanged
 * and the server leg with the same id carries her identity.
 *
 * WHICH HASH BELONGS TO WHICH VALUE. Every stored hash keeps a short check
 * number of the text it was made from. A push is given a hash only when the
 * check number of its OWN value matches, so a push never carries the hash of a
 * value it does not carry itself (a corrected phone, a different first name on
 * the booking). The last few values of each key are kept, newest first.
 * Nothing here stores her email, phone or name.
 *
 * No import, no window, no document: the caller hands in the storage and the
 * hasher, so node:test can run it with fakes.
 */

export type RawIdentity = {
  email?: string;
  phone?: string;
  first_name?: string;
};

export type HashedIdentity = {
  em_sha256?: string;
  ph_sha256?: string;
  fn_sha256?: string;
};

export type HashedKey = keyof HashedIdentity;

/** The dataLayer keys this file adds. Nothing else is added to any push. */
export const HASHED_KEYS: readonly HashedKey[] = ["em_sha256", "ph_sha256", "fn_sha256"];

/** sessionStorage entry: the hashes and their check numbers, nothing readable. */
export const HASHED_IDENTITY_STORE = "meta_identity_sha256";

// ── Normalising: the text that is hashed ────────────────────────────────────
// Meta matches on normalised values. Email: trimmed, lower-cased. Phone: digits
// only, no leading zeros, with the country code (a 10-digit Indian mobile gets
// 91). First name: trimmed, lower-cased. app/lib/analytics.ts re-exports the
// first two, so the readable keys and the hashed keys cannot drift apart.

export function normalizeEmail(email?: string): string {
  return email ? email.trim().toLowerCase() : "";
}

export function normalizePhone(phone?: string): string {
  if (!phone) return "";
  let digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return "";
  // 10-digit Indian mobile → prepend country code 91 → E.164 digits
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
}

export function normalizeFirstName(name?: string): string {
  return name ? name.trim().toLowerCase() : "";
}

const FIELDS: ReadonlyArray<{
  raw: keyof RawIdentity;
  key: HashedKey;
  normalize: (value?: string) => string;
}> = [
  { raw: "email", key: "em_sha256", normalize: normalizeEmail },
  { raw: "phone", key: "ph_sha256", normalize: normalizePhone },
  { raw: "first_name", key: "fn_sha256", normalize: normalizeFirstName },
];

// ── Hashing ─────────────────────────────────────────────────────────────────

/** The one method of SubtleCrypto this file calls. */
export type DigestLike = {
  digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>;
};

const HEX_64 = /^[0-9a-f]{64}$/;

/**
 * Lower-case hex SHA-256 of `text`, exactly as given (normalise first).
 * Resolves "" when there is nothing to hash or no hasher (crypto.subtle exists
 * only on https pages and on localhost).
 */
export async function sha256Hex(text: string, subtle?: DigestLike | null): Promise<string> {
  if (!text || !subtle) return "";
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  let hex = "";
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * The check number kept beside a hash: 32-bit FNV-1a of the normalised text,
 * in base 36. It only answers "was this hash made from this value?".
 */
function checkNumber(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

// ── The store ───────────────────────────────────────────────────────────────

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

type Entry = { of: string; h: string };
type Stored = Partial<Record<HashedKey, Entry[]>>;

/**
 * How many values are remembered per key, newest first. More than one because
 * one visit gives the same field in more than one form: the calendar step
 * stores her full name where the quiz stored her first name, and the booked
 * page then asks for the first name again.
 */
export const KEPT_PER_KEY = 4;

export type IdentityHasher = {
  /**
   * Starts hashing whatever in `identity` has no ready hash yet. Resolves when
   * that work has settled. Never rejects.
   */
  prepare(identity: RawIdentity | undefined): Promise<void>;
  /** The hashes that are ready for exactly these values. Never throws. */
  ready(identity: RawIdentity | undefined): HashedIdentity;
};

export function createIdentityHasher(deps: {
  /** This tab's sessionStorage, or undefined where there is none. May throw. */
  storage: () => StorageLike | undefined;
  /** crypto.subtle, or undefined where there is none. May throw. */
  subtle: () => DigestLike | null | undefined;
}): IdentityHasher {
  // Memory is the copy used when the tab's storage cannot be read or written.
  let memory: Stored = {};
  let storageRefused = false;
  // What is being hashed right now, so one text is never hashed twice at once.
  const pending = new Map<string, Promise<void>>();

  function box(): StorageLike {
    const found = deps.storage();
    if (!found) throw new Error("no storage");
    return found;
  }

  function load(): Stored {
    if (storageRefused) return memory;
    let raw: string | null;
    try {
      raw = box().getItem(HASHED_IDENTITY_STORE);
    } catch {
      storageRefused = true;
      return memory;
    }
    if (!raw) return {};
    try {
      return clean(JSON.parse(raw));
    } catch {
      return {}; // unreadable entry: treated as empty, replaced by the next save
    }
  }

  function save(next: Stored): void {
    memory = next;
    if (storageRefused) return;
    try {
      box().setItem(HASHED_IDENTITY_STORE, JSON.stringify(next));
    } catch {
      storageRefused = true;
    }
  }

  function remember(key: HashedKey, entry: Entry): void {
    const stored = load();
    const others = (stored[key] ?? []).filter((kept) => kept.of !== entry.of);
    save({ ...stored, [key]: [entry, ...others].slice(0, KEPT_PER_KEY) });
  }

  function hashOne(key: HashedKey, text: string): Promise<void> {
    const job = `${key}:${text}`;
    const running = pending.get(job);
    if (running) return running;
    const work = Promise.resolve()
      .then(() => sha256Hex(text, deps.subtle()))
      .then((h) => {
        if (HEX_64.test(h)) remember(key, { of: checkNumber(text), h });
      })
      .catch(() => {
        /* no hash this time: the next prepare tries again */
      })
      .then(() => {
        pending.delete(job);
      });
    pending.set(job, work);
    return work;
  }

  return {
    prepare(identity) {
      try {
        const jobs: Promise<void>[] = [];
        const stored = load();
        for (const field of FIELDS) {
          const text = field.normalize(identity?.[field.raw]);
          if (!text) continue;
          if (find(stored[field.key], text)) continue; // ready
          jobs.push(hashOne(field.key, text));
        }
        return Promise.all(jobs).then(() => undefined, () => undefined);
      } catch {
        return Promise.resolve();
      }
    },

    ready(identity) {
      const out: HashedIdentity = {};
      try {
        const stored = load();
        for (const field of FIELDS) {
          const text = field.normalize(identity?.[field.raw]);
          const entry = text ? find(stored[field.key], text) : undefined;
          if (entry) out[field.key] = entry.h;
        }
      } catch {
        /* nothing ready */
      }
      return out;
    },
  };
}

/** The entry made from exactly this text, if there is one. */
function find(entries: Entry[] | undefined, text: string): Entry | undefined {
  const of = checkNumber(text);
  return entries?.find((entry) => entry.of === of);
}

/** Keeps only well-formed entries of whatever the storage held. */
function clean(value: unknown): Stored {
  const out: Stored = {};
  if (!value || typeof value !== "object") return out;
  const record = value as Record<string, unknown>;
  for (const key of HASHED_KEYS) {
    const list = record[key];
    if (!Array.isArray(list)) continue;
    const kept: Entry[] = [];
    for (const entry of list as Array<Partial<Entry> | null>) {
      if (entry && typeof entry.of === "string" && typeof entry.h === "string" && HEX_64.test(entry.h)) {
        kept.push({ of: entry.of, h: entry.h });
      }
    }
    if (kept.length > 0) out[key] = kept.slice(0, KEPT_PER_KEY);
  }
  return out;
}

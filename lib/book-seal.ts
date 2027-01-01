/**
 * lib/book-seal.ts: PURE. A book is kept sealed in the repository and among the
 * deployed static files, and opened only on the server.
 *
 * A sealed file: 256 bytes, its own AES-256 key under RSA-OAEP (SHA-256); 12
 * bytes, the nonce; the rest, the PDF under AES-GCM. scripts/seal-books.mjs
 * seals with the public key. The private key is the worker's secret BOOKS_KEY,
 * a JWK, and is nowhere else.
 */
const WRAPPED = 256;
const NONCE = 12;
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

/** The PDF, or null when the key or the file is not the right one. */
export async function openSealed(file: ArrayBuffer, privateJwk: string): Promise<ArrayBuffer | null> {
  try {
    const own = await crypto.subtle.importKey("jwk", JSON.parse(privateJwk) as JsonWebKey, RSA, false, ["decrypt"]);
    const raw = await crypto.subtle.decrypt(RSA, own, file.slice(0, WRAPPED));
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    return await crypto.subtle.decrypt({ name: "AES-GCM", iv: file.slice(WRAPPED, WRAPPED + NONCE) }, key, file.slice(WRAPPED + NONCE));
  } catch {
    return null;
  }
}

/** Seals one PDF with the public key. */
export async function sealBook(pdf: ArrayBuffer, publicJwk: JsonWebKey): Promise<ArrayBuffer> {
  const pub = await crypto.subtle.importKey("jwk", publicJwk, RSA, false, ["encrypt"]);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(NONCE));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  return new Blob([await crypto.subtle.encrypt(RSA, pub, raw), iv, await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pdf)]).arrayBuffer();
}

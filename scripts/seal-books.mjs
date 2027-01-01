/**
 * Seals the 4 books for the website (lib/book-seal.ts).
 *
 *   node --experimental-strip-types scripts/seal-books.mjs <folder with little.pdf, back.pdf, mondays.pdf, normal.pdf> <public key, a JWK file>
 *
 * The public key is the other half of the worker's secret BOOKS_KEY (RSA-OAEP,
 * 2048 bits, SHA-256). Without a copy of it: make a new pair, put the private
 * half in BOOKS_KEY, and seal all four books again.
 *
 * Writes the sealed files over the ones in public/. The PDFs themselves are
 * never added to this repository.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sealBook } from "../lib/book-seal.ts";

const root = join(import.meta.dirname, "..");
const folder = /const BOOKS_FOLDER = "([^"]+)"/.exec(readFileSync(join(root, "lib/books-access.ts"), "utf8"))[1];
const key = JSON.parse(readFileSync(process.argv[3], "utf8"));
for (const book of ["little", "back", "mondays", "normal"]) {
  const pdf = readFileSync(join(process.argv[2], `${book}.pdf`));
  if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error(`${book}.pdf is not a PDF`);
  const sealed = await sealBook(pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.length), key);
  writeFileSync(join(root, "public", folder, `${book}.bin`), Buffer.from(sealed));
  console.log(`${book}: ${sealed.byteLength} bytes`);
}

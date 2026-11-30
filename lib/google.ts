/**
 * lib/google.ts — the only googleapis entry point the site uses.
 *
 * `import { google } from "googleapis"` pulls in EVERY Google API client
 * (300+ of them) and they all land in the worker bundle, which sits close to
 * the Workers Free 3 MiB gzip limit. The site only ever calls google.sheets()
 * and google.auth.{GoogleAuth,JWT}, so this exports the same `google` shape
 * built from the Sheets client alone. Measured on 01c5d72: about 560 KiB
 * (gzip) off the worker.
 *
 * `auth` here is the same googleapis-common AuthPlus that `google.auth` is, so
 * GoogleAuth / JWT behave exactly as before. Every GoogleAuth must still pass
 * `clientOptions: googleClientOptions` (lib/google-fetch.ts) — see AGENTS.md.
 *
 * Need another Google API? Add its own module the same way
 * (googleapis/build/src/apis/<name>/index.js), never the "googleapis" root.
 * The full file path, /index.js included, is on purpose: the unit tests run
 * these modules under Node's ESM loader, which resolves no directory index.
 */
import { auth, sheets } from "googleapis/build/src/apis/sheets/index.js";

export const google = { auth, sheets };

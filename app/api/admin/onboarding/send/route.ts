/**
 * /api/admin/onboarding/send — email her onboarding-letter PDF from his own
 * Gmail.
 *
 *   POST { letterId, phone, fileId, to, subject, textBody, htmlBody, name, resend? }
 *        → 200 { sent: true, from, sentAt, recorded }
 *        → 409 { error: "already_sent", sentAt } | { error: "in_flight" } | { error: "wrong_client" }
 *   GET ?ids=a,b → { status: { [letterId]: { sentAt, sendCount } } }
 *
 * The PDF is already in her Drive folder (saved by the PDF route); fileId is
 * that file. The email goes through the Apps Script bridge, which runs as him
 * (scripts/drive-bridge.gs sendLetter), so it leaves from his Gmail and sits
 * in his Sent folder. The script itself refuses more than one recipient and
 * any file that is not a PDF in her folder.
 *
 * ONE PRESS, ONE EMAIL
 * Before the bridge is called the letter is claimed in D1 (lib/onboarding-send):
 * a second press while the first is sending answers in_flight, and a letter
 * already sent answers already_sent unless resend is true. A refusal from the
 * bridge releases the claim so he can press again at once. A timeout does
 * not: the email may have gone, so the claim holds for its 2 minutes and the
 * hint says to look in Sent first.
 *
 * Nothing about her is logged: errors log the bridge's code only, never her
 * address, name, phone or the script's detail (which can quote the address).
 *
 * Auth: x-admin-key, like the rest of /api/admin/*.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { BridgeError, bridgeHint, sendClientLetter } from "@/lib/drive";
import { liveBridgeConfig } from "@/lib/bridge-settings";
import { getLedgerDb } from "@/lib/ledger";
import {
  CLAIM_TTL_MS,
  checkLetterSend,
  claimLetterSend,
  markLetterSent,
  parseLetterIds,
  readLetterStatus,
  releaseLetterClaim,
} from "@/lib/onboarding-send";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const NO_DB_HINT =
  "There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so a send cannot be recorded. Send it from the live dashboard.";

/** Bridge answers after which the email may already have gone: the claim is kept. */
const MAYBE_SENT = new Set(["timeout", "no_id"]);

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return json({ error: "unauthorized" }, 401);
  const ids = parseLetterIds(req.nextUrl.searchParams.get("ids"));
  const db = await getLedgerDb();
  if (!db) return json({ status: {}, stored: false });
  try {
    return json({ status: await readLetterStatus(db, ids), stored: true });
  } catch (err) {
    console.error("[onboarding-send] status read failed:", err instanceof Error ? err.name : "error");
    return json({ error: "database_error", hint: "Could not read which letters were sent. Reload the page." }, 503);
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return json({ error: "unauthorized" }, 401);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "bad_json", hint: "Press Send again." }, 400);
  }
  const check = checkLetterSend(raw);
  if (!check.ok) return json({ error: check.error, hint: check.hint }, 400);
  const input = check.value;

  const db = await getLedgerDb();
  if (!db) return json({ error: "no_database", hint: NO_DB_HINT }, 503);

  // Set-up first: a claim taken for a bridge that is not connected would only
  // block the next press for nothing.
  const cfg = await liveBridgeConfig();
  if (cfg.missing.length) {
    const e = new BridgeError("not_configured", cfg.missing.join(", "));
    return json({ error: e.code, hint: bridgeHint(e) }, 503);
  }

  const now = Date.now();
  let claim;
  try {
    claim = await claimLetterSend(db, input.letterId, input.phone10, now, input.resend);
  } catch (err) {
    console.error("[onboarding-send] claim failed:", err instanceof Error ? err.name : "error");
    return json({ error: "database_error", hint: "Could not check whether this letter was already sent, so nothing was sent. Press Send again." }, 503);
  }
  if (!claim.ok) {
    if (claim.reason === "already_sent") {
      return json({ error: "already_sent", sentAt: claim.sentAt, hint: "This letter was already emailed to her. Use Resend to send it again." }, 409);
    }
    if (claim.reason === "in_flight") {
      return json({ error: "in_flight", hint: "This letter is being sent right now. Wait a moment, then reload." }, 409);
    }
    return json({ error: "wrong_client", hint: "This letter belongs to another client. Make her letter again, then send." }, 409);
  }

  let mail: { messageId: string; from: string };
  try {
    mail = await sendClientLetter(
      {
        to: input.to,
        subject: input.subject,
        textBody: input.textBody,
        htmlBody: input.htmlBody,
        fileId: input.fileId,
        name: input.name,
        phone: input.phone10,
      },
      cfg,
    );
  } catch (err) {
    const e = err instanceof BridgeError ? err : new BridgeError("failed", "");
    console.error("[onboarding-send] bridge failed:", e.code);
    if (MAYBE_SENT.has(e.code)) {
      return json(
        {
          error: e.code,
          hint: `Google did not confirm the email. It may have gone: check Sent in Gmail before sending again. The button unlocks in ${CLAIM_TTL_MS / 60_000} minutes.`,
        },
        502,
      );
    }
    try {
      await releaseLetterClaim(db, input.letterId);
    } catch (releaseErr) {
      console.error("[onboarding-send] release failed:", releaseErr instanceof Error ? releaseErr.name : "error");
    }
    return json({ error: e.code, hint: bridgeHint(e) }, e.code === "not_configured" ? 503 : 502);
  }

  const sentAt = Date.now();
  let recorded = true;
  try {
    await markLetterSent(db, input.letterId, { fileId: input.fileId, messageId: mail.messageId, now: sentAt });
  } catch (err) {
    // The email went; only the record of it failed. Say sent, so he does not
    // press again; the claim still blocks a second press for 2 minutes.
    recorded = false;
    console.error("[onboarding-send] sent, but the record failed:", err instanceof Error ? err.name : "error");
  }
  return json({ sent: true, from: mail.from, sentAt, recorded });
}

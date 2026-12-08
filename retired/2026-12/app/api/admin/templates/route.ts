/**
 * /api/admin/templates — list and create WhatsApp templates via the Graph API.
 *
 * WHY THIS EXISTS
 * Templates are scoped to a WhatsApp Business Account, and this business has
 * FOUR WABAs, three of them named identically ("Heal Thyroid With Swapnil").
 * WhatsApp Manager offers no way to tell them apart by name, so a template was
 * created in the wrong account and every send failed with the misleading
 * (#132001) "Template name does not exist in the translation". Creating and
 * listing by explicit WABA ID removes the guesswork — and removes a flaky
 * browser session from a job that is really two HTTPS calls.
 *
 *   GET  ?wabaId=<id>            → templates in that WABA (name, language, status)
 *   POST { wabaId, name, ... }   → create a template from the words in the request
 *
 * Which WABA: the one named in the request, else WHATSAPP_WABA_ID on the
 * worker. There is no built-in account and no built-in template: with neither
 * a wabaId nor the env var the route answers 503, and a create must bring its
 * own name and its own words (bodyText, or components to replay).
 *
 * Auth: x-admin-key. Requires WHATSAPP_TOKEN with whatsapp_business_management.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";

export const dynamic = "force-dynamic";

const GRAPH = "https://graph.facebook.com/v21.0";

/** Said when no WABA is named in the request and none is set on the worker. */
const WABA_HINT = "WHATSAPP_WABA_ID is not set on the worker.";

/** The WABA to act on: the request's own, else the worker's. "" when neither. */
function wabaOf(requested: unknown): string {
  return String(requested ?? "").trim() || String(process.env.WHATSAPP_WABA_ID ?? "").trim();
}

const noWaba = () => NextResponse.json({ error: "waba_id_missing", hint: WABA_HINT }, { status: 503 });

function token(): string | undefined {
  return process.env.WHATSAPP_TOKEN;
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const t = token();
  if (!t) return NextResponse.json({ error: "whatsapp_token_missing" }, { status: 500 });

  const url = new URL(req.url);
  const wabaId = wabaOf(url.searchParams.get("wabaId"));
  if (!wabaId) return noWaba();
  // ?full=1 also returns each template's components — the body text and any
  // buttons. Needed to answer "what does this message actually say to her",
  // e.g. whether a template hands out a booking link before payment.
  const full = url.searchParams.get("full") === "1";
  try {
    const res = await fetch(
      `${GRAPH}/${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,category,components&limit=100`,
      { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" },
    );
    const json = (await res.json()) as {
      data?: { name: string; language: string; status: string; category: string; components?: unknown }[];
      error?: { message?: string };
    };
    if (!res.ok || json.error) {
      return NextResponse.json({ error: json.error?.message ?? `HTTP ${res.status}` }, { status: 502 });
    }
    const templates = (json.data ?? []).map((d) => ({
      name: d.name,
      language: d.language,
      status: d.status,
      category: d.category,
      ...(full ? { components: d.components } : {}),
    }));
    return NextResponse.json({ wabaId, count: templates.length, templates });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const t = token();
  if (!t) return NextResponse.json({ error: "whatsapp_token_missing" }, { status: 500 });

  let body: {
    wabaId?: string;
    name?: string;
    language?: string;
    category?: string;
    bodyText?: string;
    sample?: string;
    buttonText?: string;
    buttonUrl?: string;
    /** Raw Meta components, passed through verbatim. Used to REPLAY a template
     *  exported from another WABA (GET ?full=1) during a WABA migration —
     *  templates do not migrate with a phone number, so all of them have to be
     *  recreated, and rebuilding them from bodyText/buttonText would silently
     *  drop headers, footers and multi-button layouts. */
    components?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const wabaId = wabaOf(body.wabaId);
  if (!wabaId) return noWaba();
  const name = String(body.name ?? "").trim();
  if (!/^[a-z0-9_]{3,60}$/.test(name)) {
    return NextResponse.json({ error: "bad_name", hint: "lowercase snake_case" }, { status: 400 });
  }
  // "en" — matching payment_reminder, which is what the sender uses by default.
  const language = String(body.language ?? "en");
  const category = String(body.category ?? "MARKETING").toUpperCase();
  const bodyText = String(body.bodyText ?? "").trim();
  const sample = String(body.sample ?? "Priya");
  const buttonText = String(body.buttonText ?? "").trim();
  const buttonUrl = String(body.buttonUrl ?? "").trim();

  // Replay path: exact components supplied (a migration restore). Everything
  // below is skipped so nothing is reinterpreted or lost in translation.
  const replay = Array.isArray(body.components) ? (body.components as Record<string, unknown>[]) : null;
  // No stored wording: the request carries the template's words or nothing is made.
  if (!replay && !bodyText) {
    return NextResponse.json({ error: "body_missing", hint: "send bodyText, or components to replay" }, { status: 400 });
  }

  const components: Record<string, unknown>[] = replay ?? [
    {
      type: "BODY",
      text: bodyText,
      // Meta rejects a template with placeholders and no example values.
      ...(bodyText.includes("{{1}}") ? { example: { body_text: [[sample]] } } : {}),
    },
  ];
  // Only when BUILDING, and only when the request names both halves of a
  // button. On a replay the exported components already carry their own.
  if (!replay && buttonText && buttonUrl) {
    components.push({
      type: "BUTTONS",
      buttons: [{ type: "URL", text: buttonText, url: buttonUrl }],
    });
  }

  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(wabaId)}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, language, category, components }),
    });
    const json = (await res.json()) as {
      id?: string;
      status?: string;
      category?: string;
      error?: { message?: string; error_user_msg?: string };
    };
    if (!res.ok || json.error) {
      return NextResponse.json(
        { error: json.error?.error_user_msg || json.error?.message || `HTTP ${res.status}`, wabaId, name },
        { status: 502 },
      );
    }
    console.log(`[templates] created ${name} (${language}) in WABA ${wabaId} → ${json.status}`);
    return NextResponse.json({ ok: true, wabaId, name, language, id: json.id, status: json.status });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

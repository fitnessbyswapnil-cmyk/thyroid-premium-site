/**
 * GET /api/ai-runner/jobs/{id}/report?exp=&sig=
 *   → the one report of one open job, streamed to the Claude routine.
 *
 * This is the `report.url` that GET /api/ai-runner/jobs/{id} hands out, and
 * the routine downloads it as given (docs/ai-runner.md, step 2). It sits with
 * the routine's other three addresses so that everything the routine calls is
 * under /api/ai-runner: the routine has no browser, and the desk's own
 * addresses expect one (lib/desk-session.ts DESK_SIGN_IN_PATHS, SEC-04).
 *
 * Auth: the short-lived media pass in the address (lib/media-pass.ts), the
 * same pass the report URL has always carried, AND the id must name a job that
 * is still open. The WhatsApp media id is read from the job row, never from
 * the address, so this address opens that job's report and nothing else, and
 * stops opening it once the job is done or failed. It never takes the admin
 * key.
 *
 * The two hops to WhatsApp are lib/wa-media's, exactly as /api/admin/media
 * makes them for his own browser. Nothing is stored here.
 */
import { NextRequest, NextResponse } from "next/server";
import { getLedgerDb } from "@/lib/ledger";
import { verifyMediaPass } from "@/lib/media-pass";
import { ensureAiJobs, getJob } from "@/lib/ai-jobs";
import { fetchMediaFile, isMediaId, lookupMedia, whatsappToken } from "@/lib/wa-media";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = req.nextUrl.searchParams;
  if (!verifyMediaPass(process.env.MEDIA_URL_SECRET, q.get("exp"), q.get("sig"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = await getLedgerDb();
  if (!db) return NextResponse.json({ error: "db_unavailable" }, { status: 503 });
  await ensureAiJobs(db);
  const job = await getJob(db, id);
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (job.status === "done" || job.status === "failed") {
    return NextResponse.json({ error: "job_closed", status: job.status }, { status: 409 });
  }
  if (!isMediaId(job.media_id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });

  const token = whatsappToken();
  if (!token) return NextResponse.json({ error: "whatsapp_not_configured" }, { status: 503 });

  try {
    const found = await lookupMedia(job.media_id, token);
    if (!found.ok) {
      if (found.error === "no_media_url") return NextResponse.json({ error: "no_media_url" }, { status: 502 });
      // 404 here almost always means the id aged out past ~30 days.
      return NextResponse.json(
        { error: "media_lookup_failed", status: found.status },
        { status: found.status === 404 ? 410 : 502 },
      );
    }

    const fileRes = await fetchMediaFile(found.meta.url, token);
    if (!fileRes.ok || !fileRes.body) {
      return NextResponse.json({ error: "media_download_failed", status: fileRes.status }, { status: 502 });
    }

    const mime = found.meta.mimeType || fileRes.headers.get("content-type") || job.mime || "application/octet-stream";
    return new NextResponse(fileRes.body, {
      headers: {
        "Content-Type": mime,
        // A client's medical document, for one reader, once: kept nowhere on the way.
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
      },
    });
  } catch (err) {
    console.error("[ai-runner/report] failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "media_error" }, { status: 502 });
  }
}

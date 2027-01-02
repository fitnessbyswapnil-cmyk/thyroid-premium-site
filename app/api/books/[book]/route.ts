/**
 * GET /api/books/<little | back | mondays | normal>?leadId=…
 * (orderId or order_id, her call-fee order, does as well)
 *
 * Opens one book for a woman with a call fee (lib/books-access). Anyone else
 * gets a small page with a link back to the payment. When her fee or the file
 * cannot be read she is asked to try again, and gets no file.
 *
 *   200 the PDF, 403 pay first, 404 no such book, 503 try again
 *
 * Her id is never logged here, and nothing is tracked.
 */
import { bookOf } from "../../../../lib/books.ts";
import { booksAccess, readBook } from "../../../../lib/books-access.ts";
import { feeStateDeps } from "../../../../lib/fee-state-live.ts";
import { isLeadIdShape } from "../../../../lib/lead-lookup.ts";

export const dynamic = "force-dynamic";

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** Fixed words and a checked id only: nothing from the address is written as it came. */
function page(status: number, title: string, text: string, leadId: string): Response {
  const back = isLeadIdShape(leadId) ? `/session-booked?leadId=${leadId}` : "/session-booked";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;background:#f7f4ec;color:#241f1a;font:17px/1.5 system-ui,sans-serif">
<main style="max-width:420px;margin:0 auto;padding:72px 20px;text-align:center">
<h1 style="font-size:26px;line-height:1.2;margin:0">${title}</h1>
<p style="margin:14px 0 28px">${text}</p>
<a href="${back}" style="display:block;border-radius:999px;background:#241f1a;color:#fff;text-decoration:none;font-weight:600;padding:16px">Go to my call page</a>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8", ...(status === 503 ? { "Retry-After": "60" } : {}) },
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ book: string }> }): Promise<Response> {
  const p = new URL(req.url).searchParams;
  const ids = { leadId: (p.get("leadId") ?? "").trim(), orderId: p.get("orderId") || p.get("order_id") || "" };
  const book = bookOf((await params).book);
  if (!book) return page(404, "This book was not found", "Your books are on your call page.", ids.leadId);

  const access = await booksAccess(ids, feeStateDeps());
  if (access === "pay") return page(403, "Please pay for your call first", "Your first book opens when your call time is booked.", ids.leadId);
  const pdf = access === "open" ? await readBook(book.key) : null;
  if (!pdf) {
    if (access === "open") console.error(`[books] file not read: ${book.key}`);
    return page(503, "Please try again in a minute", "Your book could not be opened just now.", ids.leadId);
  }
  // A file name holds no question mark, and does not end in a full stop.
  const name = book.title.replace(/\?/g, "").replace(/\.$/, "");
  return new Response(pdf, {
    headers: { ...PRIVATE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"` },
  });
}

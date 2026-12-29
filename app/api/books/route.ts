/**
 * GET /api/books   { on }
 *
 * Whether the pages may show the offer with the 4 books: the switch
 * books_offer is on and all four files are deployed (lib/books-access). When
 * anything cannot be read, on is false.
 */
import { booksOffered } from "../../../lib/books-access.ts";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json({ on: await booksOffered(Date.now()) }, { headers: { "Cache-Control": "no-store" } });
}

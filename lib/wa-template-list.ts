/**
 * lib/wa-template-list.ts — SERVER ONLY. Every template on the worker's
 * WhatsApp account (WHATSAPP_WABA_ID) with the status and category Meta
 * reports now. Read only.
 *
 * All pages are read, so a name that is missing here is missing at Meta. Null
 * for every doubt: not set up, a refusal, no answer in time, a page that could
 * not be read. The reason is never returned or logged.
 */
const GRAPH = "https://graph.facebook.com/v21.0";
const PAGE_SIZE = 100;
/** 1,000 templates. A longer list is answered as null, never cut. */
const MAX_PAGES = 10;
/** For all pages together. */
const TIMEOUT_MS = 5000;

export type TemplateState = { name: string; language: string; status: string; category: string };

type Page = {
  data?: Partial<TemplateState>[];
  error?: unknown;
  paging?: { next?: string; cursors?: { after?: string } };
};

export async function readTemplateList(fetcher: typeof fetch = fetch): Promise<TemplateState[] | null> {
  const token = process.env.WHATSAPP_TOKEN;
  const wabaId = String(process.env.WHATSAPP_WABA_ID ?? "").trim();
  if (!token || !wabaId) return null;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const all: TemplateState[] = [];
    let after = "";
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetcher(
        `${GRAPH}/${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,category&limit=${PAGE_SIZE}` +
          (after ? `&after=${encodeURIComponent(after)}` : ""),
        { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal },
      );
      const json = (await res.json()) as Page;
      if (!res.ok || json.error || !Array.isArray(json.data)) return null;
      for (const t of json.data) {
        all.push({ name: String(t.name ?? ""), language: String(t.language ?? ""), status: String(t.status ?? ""), category: String(t.category ?? "") });
      }
      if (!json.paging?.next) return all;
      after = json.paging.cursors?.after ?? "";
      if (!after) return null;
    }
    return null;
  } catch {
    return null;
  }
}

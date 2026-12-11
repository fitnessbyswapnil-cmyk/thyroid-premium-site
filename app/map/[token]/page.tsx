/**
 * /map/<token> — her Blocker Map: one private page to read before her call,
 * sent by the five-minute poll (lib/jobs/blocker-map).
 *
 * The token is the only key. An unknown, malformed or expired one answers
 * 404, and the link carries nothing of her: the row it opens (lib/blocker-map
 * findMap) holds her phone key and her slot, and her first name, her answers
 * and her booking are read from the Leads sheet at view time, her report
 * values from lib/report-markers (verified only). Every sentence comes from
 * lib/blocker-copy.
 *
 * A link preview (WhatsApp's card under the message), a crawler or a prefetch
 * (countsAsOpen false) gets the page's title alone: nothing of hers is read
 * past the token's row, and nothing of hers is in the answer. Her first real
 * view sets "Map opened" after the response (after()).
 *
 * Never indexed, never followed, no referrer sent. The page itself is
 * ./BlockerMap; "Download PDF" is the browser's print (./PrintButton).
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { deskFontVariables } from "@/app/fonts/desk";
import { COACH_NAME } from "@/app/lib/authority";
import { getSheetsClient } from "@/app/api/admin/_lib";
import { getLedgerDb } from "@/lib/ledger";
import { getReportMarkers, type VerifiedMarker } from "@/lib/report-markers";
import { timedCache } from "@/lib/timed-cache";
import { PAGE } from "@/lib/blocker-copy";
import {
  buildMapView,
  callAtFor,
  OPEN_IN_BROWSER,
  countsAsOpen,
  findMap,
  herLead,
  isMapToken,
  markMapOpened,
  phone10ForKey,
  type MapView,
} from "@/lib/blocker-map";
import BlockerMap from "./BlockerMap";
import styles from "./map.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${PAGE.title} · ${COACH_NAME}`,
  description: PAGE.description,
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
  // Replaces the site's card, so a link preview shows no promotional image.
  openGraph: { title: PAGE.title, description: PAGE.description, type: "website" },
  twitter: { card: "summary", title: PAGE.title, description: PAGE.description },
};

/** One read of the Leads sheet is reused for a minute inside one isolate (lib/timed-cache). */
const leadsRows = timedCache<string[][]>(60_000);

async function readLeads(): Promise<string[][]> {
  return leadsRows.get(async () => {
    const { sheets, sheetId } = await getSheetsClient();
    // A1:DZ: the sheet is wider than 78 columns.
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: "Leads!A1:DZ" });
    return (res.data.values as string[][]) ?? [];
  });
}

/**
 * The map this token opens, or null when there is none to open (the page
 * answers 404). `failed`: the map exists but the Leads sheet could not be read.
 * `preview`: the request is not her opening it, so nothing more is read.
 * Her first real view is recorded after the response.
 */
async function loadMap(token: string): Promise<MapView | "failed" | "preview" | null> {
  if (!isMapToken(token)) return null;
  const db = await getLedgerDb();
  if (!db) return null;
  const now = Date.now();
  const map = await findMap(db, token, now);
  if (!map) return null;

  const h = await headers();
  if (!countsAsOpen(h.get("user-agent"), h.get("sec-purpose") ?? h.get("purpose"))) return "preview";
  if (map.openedAt === null) {
    after(() =>
      markMapOpened(db, map.tokenHash, Date.now()).catch((err) =>
        console.error("[map] opened_at not written:", err instanceof Error ? err.message : String(err)),
      ),
    );
  }

  try {
    const [values, markers] = await Promise.all([
      readLeads(),
      getReportMarkers(map.phoneKey).catch((): VerifiedMarker[] => []),
    ]);
    const header = values[0] ?? [];
    const rows = values.slice(1);
    const phone10 = await phone10ForKey(header, rows, map.phoneKey);
    const lead = phone10 ? herLead(header, rows, phone10) : null;
    return buildMapView({
      name: lead?.name ?? "",
      answers: lead?.answers ?? {},
      markers,
      callAt: lead ? callAtFor(map.slotAt, lead.bookings, now) : map.slotAt,
    });
  } catch (err) {
    console.error("[map] sheet read failed:", err instanceof Error ? err.message : String(err));
    return "failed";
  }
}

export default async function MapPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await loadMap(token);
  if (!view) notFound();
  if (view === "preview") {
    return (
      <main className={`${deskFontVariables} ${styles.page}`}>
        <div className={styles.col}>
          <h1 className={styles.title}>{PAGE.title}</h1>
          <p>{OPEN_IN_BROWSER}</p>
        </div>
      </main>
    );
  }
  if (view === "failed") {
    return (
      <main className={`${deskFontVariables} ${styles.page}`}>
        <div className={styles.col}>
          <p className={styles.intro}>{PAGE.loadFailed}</p>
        </div>
      </main>
    );
  }
  return <BlockerMap view={view} />;
}

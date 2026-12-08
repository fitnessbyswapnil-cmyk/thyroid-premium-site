import type { Metadata } from "next";
import { deskFontVariables } from "../fonts/desk";
import DeskSignInWatch from "./DeskSignInWatch";

// Private operations dashboard — never indexed, never linked from the site.
export const metadata: Metadata = {
  title: "Practice — operations",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * Three faces, three jobs — this is a clinical case file, not a console.
 *
 *  Newsreader  a text serif for headings and prose. It slows reading down and
 *              makes the screen read as a document, which is right for a tool
 *              that shows real women's names, weights and blood reports.
 *  Plex Sans   UI labels, deliberately plain and unfashionable.
 *  Plex Mono   every rupee, percentage and timestamp, with tabular figures, so
 *              numbers stack into columns that can be compared down the page
 *              without being read.
 *
 * The files are self-hosted and shared with /crm and /inbox: app/fonts/desk.ts.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={deskFontVariables}>
      <DeskSignInWatch />
      {children}
    </div>
  );
}

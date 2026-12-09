import type { Metadata } from "next";
import { deskFontVariables } from "../fonts/desk";
import DeskSignInWatch from "./DeskSignInWatch";
import "./desk.css";

// Private operations dashboard — never indexed, never linked from the site.
export const metadata: Metadata = {
  title: "Practice — operations",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * The /decode faces: Poppins for headings, Inter for text and figures, with
 * tabular numerals on (desk.css) so rupees and percentages stack into columns.
 * The files are self-hosted and shared with /crm and /inbox: app/fonts/desk.ts.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${deskFontVariables} desk-root`}>
      <DeskSignInWatch />
      {children}
    </div>
  );
}

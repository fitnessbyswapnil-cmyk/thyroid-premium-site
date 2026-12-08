import type { Metadata } from "next";
// Same three faces as /admin — /crm renders the same component and would fall
// back to system fonts without them. Self-hosted, shared: app/fonts/desk.ts.
import { deskFontVariables } from "../fonts/desk";
import DeskSignInWatch from "../admin/DeskSignInWatch";

// Private pipeline view. Holds client health answers and call contents — it must
// never reach a search index, and the admin-key gate is not a reason to skip
// saying so.
export const metadata: Metadata = {
  title: "Pipeline",
  robots: { index: false, follow: false, nocache: true },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F6F4F0",
};

export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={deskFontVariables}>
      <DeskSignInWatch />
      {children}
    </div>
  );
}

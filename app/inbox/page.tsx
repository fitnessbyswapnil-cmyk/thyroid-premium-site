import type { Metadata, Viewport } from "next";
import { LIGHT, DARK } from "../admin/tokens";
import { deskFontVariables } from "../fonts/desk";
import InboxClient from "./InboxClient";
import DeskSignInWatch from "../admin/DeskSignInWatch";

export const metadata: Metadata = {
  title: "Inbox",
  // A private operator tool holding client health conversations. It must never
  // reach a search index, and the key gate is not a reason to skip saying so.
  robots: { index: false, follow: false, nocache: true },
  // "default", not "black-translucent". Translucent draws a WHITE clock and
  // battery over the page itself, which suited the old near-black inbox and
  // would vanish into paper. Default gives the status bar a strip of its own,
  // coloured by theme-color below, so it stays readable whatever the page is.
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Inbox" },
  // The install manifest (public/inbox.webmanifest): start_url and scope
  // /inbox, and "id": "/inbox", which is what the old app/manifest.ts's id
  // resolved to, so an inbox already on the home screen keeps its identity.
  // It is linked HERE only, and replaces the root layout's site manifest. As
  // app/manifest.ts it was linked from every page, /decode included.
  manifest: "/inbox.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The reply bar sits against the gesture area; the app should own that space.
  viewportFit: "cover",
  // The header's own surface, so status bar and header read as one strip. Per
  // scheme, because the inbox follows the phone into dark (InboxClient).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: LIGHT.card },
    { media: "(prefers-color-scheme: dark)", color: DARK.card },
  ],
};

// The desk's three faces, from the same module app/admin/layout.tsx uses
// (app/fonts/desk.ts), so the files are the same ones /admin has already
// cached. /inbox sits outside app/admin and inherits none of it: without these
// the var(--f-*) inside FONT is undefined, which voids the whole font-family
// declaration, so even FONT.mono would quietly inherit the marketing site's Inter.
export default function InboxPage() {
  return (
    <div className={deskFontVariables}>
      {/* The root layout paints the marketing site's cream body. This route
          owns the background outright, or cream shows through under short
          screens and during overscroll. By the phone's setting here, because
          the server cannot read the dashboard's switch; InboxClient repaints
          it once it has. */}
      <style>{`body{background:${LIGHT.paper};margin:0}@media (prefers-color-scheme: dark){body{background:${DARK.paper}}}`}</style>
      <DeskSignInWatch />
      <InboxClient />
    </div>
  );
}

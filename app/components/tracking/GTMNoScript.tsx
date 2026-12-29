"use client";

import { usePathname } from "next/navigation";
import { isUntrackedPath } from "@/lib/tracking-host";

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID || "GTM-P3S5BXQB";

/**
 * GTM's no-JS fallback iframe, on every page that is tracked.
 *
 * A client component only so it can read the path: usePathname resolves during
 * prerendering, so the HTML of an untracked page (lib/tracking-host
 * UNTRACKED_PATHS) never holds the iframe. An address with no page gets the
 * site's one prebuilt 404, whatever was asked for, and that one holds it.
 *
 * It cannot check the host. A <noscript> body only renders when JavaScript is
 * off, which is when an inline guard cannot run, and reading the host at render
 * time needs headers(), which would cost every page its static generation (see
 * GTMScript in GTM.tsx). On a non-production host a visitor with JavaScript
 * disabled still loads this iframe.
 *
 * lib/operator-pages-untracked.test.ts renders this file as written.
 */
export function GTMNoScript() {
  const pathname = usePathname();
  if (isUntrackedPath(pathname)) return null;
  return (
    <noscript
      dangerouslySetInnerHTML={{
        __html: `<iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}" height="0" width="0" style="display:none;visibility:hidden"></iframe>`,
      }}
    />
  );
}

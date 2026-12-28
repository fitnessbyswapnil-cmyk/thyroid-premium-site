"use client";

import { launchEndsOn } from "./plans";

const END = Date.parse(`${launchEndsOn}T23:59:59.999+05:30`);

/** Goes first inside <main>. While the page is still being read, it marks that
 *  main with data-sale="on" if the sale runs by the visitor's clock, so the
 *  first paint is already right. The main needs suppressHydrationWarning. In
 *  the browser the script is plain text: LaunchOnly does the work there. */
export default function SaleSwitch() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{
        __html: `if(Date.now()<=${END})document.currentScript.parentNode.setAttribute("data-sale","on")`,
      }}
    />
  );
}

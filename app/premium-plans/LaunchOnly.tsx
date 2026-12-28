"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { isLaunchOn } from "./plans";

/** Reads the clock again when the visitor comes back to the page. */
const onReturn = (check: () => void) => {
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", check);
  return () => {
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("pageshow", check);
  };
};

/** Shows its children until the launch price ends, then removes them, so an old
 *  offer never shows as live. The page is static, so the visitor's own clock is
 *  read: by SaleSwitch before the first paint, then here after load. Until one
 *  of them has said yes, .pp-launch is hidden (premium-plans.css). A slot has no
 *  box of its own and is allowed inside a p as well as around one. */
export default function LaunchOnly({ children }: { children: ReactNode }) {
  const on = useSyncExternalStore<boolean | null>(onReturn, () => isLaunchOn(Date.now()), () => null);
  if (on === false) return null;
  return (
    <slot className="pp-launch" data-on={on ? "" : undefined}>
      {children}
    </slot>
  );
}

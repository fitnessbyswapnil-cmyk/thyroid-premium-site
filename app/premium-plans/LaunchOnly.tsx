"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { isLaunchOn } from "./plans";

const never = () => () => {};

/** Shows its children until the launch price ends, then removes them, so an old
 *  offer never shows as live. The page is static, so the visitor's own clock is
 *  read after load. */
export default function LaunchOnly({ children }: { children: ReactNode }) {
  const on = useSyncExternalStore(never, () => isLaunchOn(Date.now()), () => true);
  return on ? <>{children}</> : null;
}

/**
 * "Start with her question:" on the desk: the question she picked in the
 * /decode quiz, as she read it, and with `say` his first sentence on the call.
 * Draws nothing for any other stored answer. Masked in Clarity.
 */
import { startWith } from "@/lib/call-snapshot";
import { FS } from "./tokens";

export function StartWithQuestion({ stored, say }: { stored?: string; say?: boolean }) {
  const q = startWith(stored);
  if (!q) return null;
  return (
    <div data-clarity-mask="true" style={{ fontSize: FS.base, lineHeight: 1.5, overflowWrap: "anywhere" }}>
      Start with her question: <strong>{q.ask}</strong>
      {say ? <div>“{q.say}”</div> : null}
    </div>
  );
}

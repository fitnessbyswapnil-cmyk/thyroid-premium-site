"use client";

/**
 * Tells him when the desk's sign-in has ended, on /admin, /crm and /inbox.
 *
 * The desk's screens each make their own calls to /api/admin, about three
 * dozen of them, and several repeat on a timer. Rather than teach every one of
 * them the same thing, this is mounted once beside the screen: while it is
 * mounted, the page's fetch looks at the answer to each desk API call
 * (lib/desk-session.ts watchDeskFetch). Calls to anything else pass through
 * untouched, and a desk call is sent exactly as the screen made it.
 *
 * When the sign-in has ended it shows one line across the top and the desk's
 * calls stop going out. Tapping the line reloads the page, which is what signs
 * him in again. The desk key in this browser is left as it is: an ended
 * sign-in is not a wrong key.
 */
import { useEffect, useState } from "react";
import { SIGN_IN_ENDED_MESSAGE, watchDeskFetch } from "@/lib/desk-session";

export default function DeskSignInWatch() {
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const original = window.fetch;
    const watched = watchDeskFetch({
      fetch: original.bind(window),
      origin: window.location.origin,
      onEnded: () => setEnded(true),
    });
    window.fetch = watched;
    return () => {
      // Only undo our own wrapper: something mounted later may have wrapped it again.
      if (window.fetch === watched) window.fetch = original;
    };
  }, []);

  if (!ended) return null;
  return (
    <div role="alert" style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 2147483647 }}>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          display: "block",
          width: "100%",
          margin: 0,
          border: 0,
          borderRadius: 0,
          padding: "calc(12px + env(safe-area-inset-top, 0px)) 16px 12px",
          background: "#191C1E",
          color: "#F6F4F0",
          fontFamily: "inherit",
          fontSize: 15,
          lineHeight: 1.4,
          textAlign: "center",
          cursor: "pointer",
        }}
      >
        {SIGN_IN_ENDED_MESSAGE}
      </button>
    </div>
  );
}

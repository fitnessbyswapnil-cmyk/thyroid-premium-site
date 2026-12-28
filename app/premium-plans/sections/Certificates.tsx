"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { DecodeCert } from "@/app/decode/certificates";

/** One tile per certificate. A tile links to its image, and with JavaScript it
 *  opens the whole certificate in a dialog instead. */
export default function Certificates({ certs }: { certs: readonly DecodeCert[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const tile = useRef<HTMLAnchorElement>(null);
  const [open, setOpen] = useState<DecodeCert | null>(null);

  // showModal() runs before the certificate is rendered, so Close takes the
  // focus once it exists.
  useEffect(() => {
    if (open) close.current?.focus();
  }, [open]);

  const show = (e: MouseEvent<HTMLAnchorElement>, cert: DecodeCert) => {
    const d = dialog.current;
    if (!d || typeof d.showModal !== "function") return;
    // A click with a key held asks for a new tab.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    tile.current = e.currentTarget;
    setOpen(cert);
    d.showModal();
  };

  return (
    <>
      <ul className="cred-row grid list-none p-0" aria-label="Certificates">
        {certs.map((cert) => (
          <li key={cert.id} className="cred-row__item">
            <a
              href={cert.src}
              onClick={(e) => show(e, cert)}
              aria-label={`View the ${cert.short} certificate`}
              className="cred-link cred-tile block"
            >
              <span className="cred-thumb relative block w-full overflow-hidden" style={{ aspectRatio: "4 / 3" }}>
                <Image src={cert.src} alt="" fill sizes="(max-width: 767px) 30vw, 150px" className="object-contain p-1" loading="lazy" />
              </span>
              <span className="cred-tile__name block">{cert.short}</span>
              <span className="cred-tile__tap block">View</span>
            </a>
          </li>
        ))}
      </ul>

      <dialog
        ref={dialog}
        aria-label={open ? `${open.short} certificate` : "Certificate"}
        onClose={() => {
          setOpen(null);
          tile.current?.focus({ preventScroll: true });
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="cred-dialog m-auto w-[min(56rem,calc(100vw-1.5rem))] overflow-hidden p-0 backdrop:bg-black/70"
      >
        {open ? (
          <>
            {/* On a phone the file is twice as wide as the screen, so it stays sharp when zoomed. */}
            <Image
              src={open.src}
              alt={`${open.award} certificate, ${open.issuer}, issued to Swapnil Umbarkar`}
              width={open.w}
              height={open.h}
              sizes="(max-width: 767px) 200vw, 896px"
              className="block h-auto max-h-[72vh] w-full object-contain"
            />
            <div className="cred-dialog__bar flex items-center justify-between gap-3">
              <p className="cred-dialog__text m-0 min-w-0">
                <span className="cred-dialog__award">{open.award}</span>
                <br />
                {open.issuer}
              </p>
              <form method="dialog" className="flex-none">
                <button ref={close} type="submit" className="cred-dialog__close px-5 py-2.5">
                  Close
                </button>
              </form>
            </div>
          </>
        ) : null}
      </dialog>
    </>
  );
}

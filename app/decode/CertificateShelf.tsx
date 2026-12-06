"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { DECODE_CERTS, type DecodeCert } from "./certificates";

/**
 * Real certificates instead of text badges (5-Dec-2026). A small picture of
 * the actual document says "this is real" faster than an acronym does, and a
 * tap opens it full size. Nothing loads at full size until she taps.
 *
 * `row`: four white tiles, each a thumbnail, its short name and "Tap to
 * view" (Meet your coach).
 * `single`: one certificate beside its title, for the section it proves
 * (AIHM's Hashimoto's course under "Do you coach Hashimoto's? Yes").
 *
 * Each thumbnail is a link to the image itself, so with no JavaScript, or an
 * old in-app browser without <dialog>, a tap still opens the certificate.
 */
export default function CertificateShelf({
  ids,
  variant = "row",
}: {
  ids: readonly DecodeCert["id"][];
  variant?: "row" | "single";
}) {
  const certs = ids
    .map((id) => DECODE_CERTS.find((c) => c.id === id))
    .filter((c): c is DecodeCert => Boolean(c));
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<DecodeCert | null>(null);

  // showModal() runs before React has rendered the contents, so focus would
  // land on an empty dialog. Move it to Close once the certificate is in.
  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  const show = (e: React.MouseEvent, cert: DecodeCert) => {
    const d = dialogRef.current;
    if (!d || typeof d.showModal !== "function") return;
    // A cmd/ctrl/shift or middle click asks for a new tab: leave it alone.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setOpen(cert);
    d.showModal();
  };

  // object-contain on a 4:3 tile: the whole certificate shows, printed dates
  // included. Never object-cover, which would crop them off the edge.
  const thumb = (cert: DecodeCert, width: string) => (
    <span className="cred-thumb relative block w-full overflow-hidden rounded-lg" style={{ aspectRatio: "4 / 3" }}>
      <Image src={cert.src} alt="" fill sizes={width} className="cred-thumb__img object-contain p-1" loading="lazy" />
    </span>
  );

  return (
    <>
      {variant === "single" ? (
        certs.map((cert) => (
          <a
            key={cert.id}
            href={cert.src}
            onClick={(e) => show(e, cert)}
            aria-label={`Open the certificate: ${cert.award}, ${cert.issuer}`}
            className="cred-card mx-auto mt-6 flex w-full max-w-[400px] items-center gap-4 rounded-2xl p-3 text-left"
          >
            <span className="w-[104px] flex-none">{thumb(cert, "104px")}</span>
            <span className="min-w-0">
              <span className="cred-card__title block text-[length:var(--fs-2xs)] font-semibold leading-[var(--lh-tight)] text-[var(--t1)]">
                {cert.award}
              </span>
              <span className="cred-card__sub mt-1 block text-[length:var(--fs-3xs)] text-[var(--t2)]">
                {cert.short} certificate &middot; tap to view
              </span>
            </span>
          </a>
        ))
      ) : (
        // 6-Dec-2026: four equal white tiles, each the certificate on a cream
        // mat, its short name and its own "Tap to view" (the one hint line
        // under the row is gone). 2x2 on phones, one row from 560px up
        // (app/decode/premium/coach.css).
        <ul className="cred-row mt-6 grid list-none grid-cols-2 gap-2.5 p-0" aria-label="Certificates">
          {certs.map((cert) => (
            <li key={cert.id} className="cred-row__item">
              <a
                href={cert.src}
                onClick={(e) => show(e, cert)}
                aria-label={`Open the ${cert.short} certificate`}
                className="cred-link cred-tile block"
              >
                {thumb(cert, "(max-width: 559px) 42vw, 130px")}
                <span className="cred-tile__name block">{cert.short}</span>
                <span className="cred-tile__tap block">Tap to view</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <dialog
        ref={dialogRef}
        aria-label={open ? `${open.short} certificate` : "Certificate"}
        onClose={() => setOpen(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        /* m-auto centres a modal <dialog>: Tailwind's preflight zeroes every
           margin, which pins it to the top-left corner. */
        className="cred-dialog m-auto w-[min(56rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl bg-white p-0 backdrop:bg-black/70"
      >
        {open ? (
          <>
            <Image
              src={open.src}
              alt={`${open.award} certificate, ${open.issuer}, issued to Swapnil Umbarkar`}
              width={open.w}
              height={open.h}
              sizes="(max-width: 896px) 100vw, 896px"
              className="block h-auto max-h-[72vh] w-full object-contain"
            />
            {/* 6-Dec-2026: the hairline above this bar became a tone step
                (cream under white) in app/decode/premium/coach.css. */}
            <div className="cred-dialog__bar flex items-center justify-between gap-3 px-4 py-3">
              <p className="cred-dialog__text m-0 min-w-0 text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t2)]">
                <span className="cred-dialog__award font-semibold text-[var(--t1)]">{open.award}</span>
                <br />
                {open.issuer}
              </p>
              <form method="dialog" className="flex-none">
                {/* A sand pill, no outline (premium look, coach.css). */}
                <button
                  ref={closeRef}
                  type="submit"
                  className="cred-dialog__close rounded-full px-5 py-2.5 text-[length:var(--fs-3xs)] font-bold text-[var(--t1)]"
                >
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

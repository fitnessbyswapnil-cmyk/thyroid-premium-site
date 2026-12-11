"use client";

/**
 * "Download PDF" on her roadmap page: opens the browser's print sheet, where
 * Save as PDF is one of the choices. The page's print styles (page.tsx) lay it
 * out on A4 and hide this button.
 */
export default function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className="rm-dl" onClick={() => window.print()}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13.25h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </button>
  );
}

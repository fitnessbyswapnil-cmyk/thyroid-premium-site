"use client";

/**
 * The Download PDF button on her Blocker Map: the browser's own print dialog,
 * where "Save as PDF" makes the file. The page's print styles lay it out on
 * one A4 sheet, so no server renders a PDF.
 */
import styles from "./map.module.css";

export default function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className={styles.print} onClick={() => window.print()}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 4v11" />
        <path d="m7 10 5 5 5-5" />
        <path d="M5 20h14" />
      </svg>
      {label}
    </button>
  );
}

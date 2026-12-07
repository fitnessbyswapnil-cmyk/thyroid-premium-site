/**
 * The coach's certificates as shown on /decode (5-Dec-2026, owner sent the
 * originals and asked for them on the page with minimal text).
 *
 * The images are the certificates exactly as issued. Nothing on them is
 * edited, and that includes the issue, expiry and renew-by dates: a visitor
 * who taps one sees the whole document. The AHA card only had the blank page
 * around it trimmed.
 *
 * ACE (valid through Dec 2023), AHA BLS (renew by Oct 2023) and INFS (expired
 * 30-05-2026) are past their printed dates. The owner was told on 5-Dec-2026,
 * with the ASCI point (qualifications must be provable and not misleading),
 * and chose to show all four as they are. When one is renewed, replace its
 * file here with the new certificate under a new file name.
 *
 * `issuer` and `award` are copied from the certificate itself. In the
 * full-size view (CertificateShelf) both show; the page keeps one short label
 * per certificate.
 *
 * 7-Dec-2026: "Your coach" on /decode stopped showing the thumbnails and
 * names the four in one text line instead ("Qualifications: ACE · INFS · AIHM ·
 * AHA BLS", app/decode/CoachIntro.tsx), with each issuer on hover. Each name
 * links to its scan, so the printed dates stay one tap away.
 */
export type DecodeCert = {
  id: "ace" | "infs" | "aihm" | "aha-bls";
  short: string;
  issuer: string;
  award: string;
  src: string;
  w: number;
  h: number;
};

export const DECODE_CERTS: readonly DecodeCert[] = [
  {
    id: "ace",
    short: "ACE",
    issuer: "American Council on Exercise",
    award: "Certified Personal Trainer",
    src: "/certifications/hd/ace-cpt.webp",
    w: 2000,
    h: 1545,
  },
  {
    id: "infs",
    short: "INFS",
    issuer: "Institute of Nutrition and Fitness Sciences",
    award: "Diploma in Nutrition and Fitness",
    src: "/certifications/hd/infs-coach.webp",
    w: 2000,
    h: 1413,
  },
  {
    id: "aihm",
    short: "AIHM",
    issuer: "Academy of Integrative Health & Medicine",
    award: "Nutrition for Hashimoto’s Thyroiditis",
    src: "/certifications/hd/aihm-hashimoto.webp",
    w: 1428,
    h: 1102,
  },
  {
    id: "aha-bls",
    short: "AHA BLS",
    issuer: "American Heart Association",
    award: "Basic Life Support (CPR and AED)",
    src: "/certifications/hd/aha-bls.webp",
    w: 1630,
    h: 1751,
  },
];

/** Which certificates "Your coach" names, in this order. */
export const COACH_CERT_IDS: readonly DecodeCert["id"][] = ["ace", "infs", "aihm", "aha-bls"];

/** The same four as records, in that order: the coach's one certificate line
 *  is built from these, so it can only name a certificate listed above. */
export const COACH_CERTS: readonly DecodeCert[] = COACH_CERT_IDS.map((id) =>
  DECODE_CERTS.find((c) => c.id === id),
).filter((c): c is DecodeCert => Boolean(c));

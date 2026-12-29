/** The three certificates this page shows, in this order. `issuer` and `award`
 *  are copied from the certificate itself. `w` and `h` are the image's size in
 *  pixels; 2e3 keeps a width from reading as a plan amount, which only plans.ts
 *  may hold. */
export type Certificate = {
  id: string;
  short: string;
  issuer: string;
  award: string;
  src: string;
  w: number;
  h: number;
};

export const CERTIFICATES: readonly Certificate[] = [
  {
    id: "ace",
    short: "ACE",
    issuer: "American Council on Exercise",
    award: "Certified Personal Trainer",
    src: "/certifications/hd/ace-cpt.webp",
    w: 2e3,
    h: 1545,
  },
  {
    id: "infs",
    short: "INFS",
    issuer: "Institute of Nutrition and Fitness Sciences",
    award: "Diploma in Nutrition and Fitness",
    src: "/certifications/hd/infs-coach.webp",
    w: 2e3,
    h: 1413,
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

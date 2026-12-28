/**
 * Client results on /premium-plans. Every figure is printed on the client's own
 * before/after picture. The kilos lost are typed, not computed, so
 * lib/premium-plans.test.ts can check them against before minus after.
 */
export type Result = {
  name: string;
  /** Only where the client's own card prints it. */
  age?: number;
  sex: "man" | "woman";
  before: number;
  after: number;
  lost: number;
  days: number;
  beforeImg: string;
  afterImg: string;
};

const img = (file: string) => `/premium-plans/results/${file}.jpg`;
const pair = (slug: string) => ({ beforeImg: img(`${slug}-before`), afterImg: img(`${slug}-after`) });

/** Men first, in this order, then women. */
export const RESULTS: readonly Result[] = [
  { name: "Nehamia", age: 28, sex: "man", before: 85, after: 71, lost: 14, days: 90, ...pair("nehamia") },
  { name: "Rozal", age: 29, sex: "man", before: 74, after: 62, lost: 12, days: 90, ...pair("rozal") },
  { name: "Ashish", age: 37, sex: "man", before: 84, after: 74, lost: 10, days: 60, ...pair("ashish") },
  { name: "Kishore", age: 41, sex: "man", before: 94, after: 69, lost: 25, days: 180, ...pair("kishore") },
  { name: "Ajay", age: 35, sex: "man", before: 74, after: 68, lost: 6, days: 30, ...pair("ajay") },
  { name: "Reena", sex: "woman", before: 87, after: 72, lost: 15, days: 90, ...pair("reena") },
  { name: "Divya", sex: "woman", before: 71, after: 56, lost: 15, days: 90, ...pair("divya") },
  { name: "Mamali", sex: "woman", before: 100, after: 85, lost: 15, days: 90, ...pair("mamali") },
];

/** The hero's before/after. */
export const HERO_RESULT = RESULTS[0];

/** WhatsApp chats. The quote is what the client typed, word for word. */
export type Chat = { name: string; quote: string; img: string; w: number; h: number };
export const CHATS: readonly Chat[] = [
  { name: "Jay", quote: "Till now 6.1 kgs bro", img: img("jay-chat"), w: 720, h: 1446 },
  { name: "Gulshan", quote: "6kg bhaiya", img: img("gulshan-chat"), w: 720, h: 1336 },
];

export const NOT_TYPICAL = "Each card is one client's own result in 1-to-1 coaching, not a typical result.";
export const HERO_NOT_TYPICAL = "His own result in 1-to-1 coaching, not a typical result.";

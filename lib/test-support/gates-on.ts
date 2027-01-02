import { GATES } from "../decode-gate.ts";

/** A test run with both answer gates on, as they were until 2-Jan-2027. They are off again after it. */
export const gatesOn = (run: () => unknown) => async () => {
  const before = { ...GATES };
  Object.assign(GATES, { money: true, timing: true });
  try {
    await run();
  } finally {
    Object.assign(GATES, before);
  }
};

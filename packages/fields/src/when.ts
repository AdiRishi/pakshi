import type { When } from "./query.js";
import type { Values } from "./types.js";

/** Whether a record meets every condition. */
export const matches = (when: When, values: Values) =>
  Object.entries(when).every(([name, wanted]) => {
    const value = values[name];
    if (!(wanted instanceof Object)) return value === wanted;
    return Object.entries(wanted).some(([option, counts]) => counts && option === value);
  });

import type { Json } from "@repo/definition";
import type { Scalar } from "@repo/fields";
import * as Predicate from "effect/Predicate";

import type { Test } from "./tests.ts";

/** What `testsToSql` asks the database, for values that aren't saved yet, such as a draft. */
export const matches = (tests: readonly Test[], read: (name: string) => Json) =>
  tests.every((test) => {
    const value = read(test.name);
    if ("is" in test) return value === test.is;
    if ("not" in test) return value !== test.not;
    if ("has" in test) return Array.isArray(value) && value.includes(test.has);
    if (!Predicate.isString(value) && !Predicate.isNumber(value)) return false;
    if ("in" in test) return test.in.includes(value);
    if ("contains" in test) return lower(String(value)).includes(lower(test.contains));
    return compare(value, test.compare, test.to);
  });

/** SQLite only knows the capitals from A to Z, and a page must show what a filter finds. */
const lower = (text: string) => text.replaceAll(/[A-Z]+/gu, (letters) => letters.toLowerCase());

function compare(value: Scalar, how: "<" | "<=" | ">" | ">=", to: Scalar) {
  switch (how) {
    case "<":
      return value < to;
    case "<=":
      return value <= to;
    case ">":
      return value > to;
    case ">=":
      return value >= to;
  }
}

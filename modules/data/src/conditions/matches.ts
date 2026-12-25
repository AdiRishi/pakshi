import type { Json } from "@repo/definition";
import * as Predicate from "effect/Predicate";

import type { Scalar } from "../values/scalars.ts";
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
    if ("contains" in test)
      return String(value).toLowerCase().includes(test.contains.toLowerCase());
    return compare(value, test.compare, test.to);
  });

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

import type { Json } from "@repo/definition";

import {
  readMoment,
  readMoney,
  readNumber,
  readObject,
  readText,
  type Values,
} from "../fields/values.ts";
import { isSame } from "../saving/merge.ts";

/** Something that has an order: a number, an amount, a time, or a day as text. */
const orderOf = (value: Json | undefined) =>
  readNumber(value) ?? readMoney(value)?.[0] ?? readMoment(value) ?? readText(value) ?? "";
const lower = (value: Json | undefined) => (readText(value) ?? "").toLowerCase();

/** Undefined for something that isn't an operator, but a part of the value itself. */
function test(operator: string, value: Json | undefined, wanted: Json | undefined) {
  switch (operator) {
    case "not":
      return !isSame(value, wanted);
    case "in":
      return Array.isArray(wanted) && wanted.some((one) => isSame(value, one));
    case "gt":
      return orderOf(value) > orderOf(wanted);
    case "gte":
      return orderOf(value) >= orderOf(wanted);
    case "lt":
      return orderOf(value) < orderOf(wanted);
    case "lte":
      return orderOf(value) <= orderOf(wanted);
    case "contains":
      return lower(value).includes(lower(wanted));
    case "has":
      return Array.isArray(value) && value.some((one) => isSame(one, wanted));
    default:
      return undefined;
  }
}

/** Whether an entry fits a condition of the site, as `showIf` has them. The Runtime decides alike. */
export const fits = (condition: Values, values: Values) =>
  Object.entries(condition).every(([name, wanted]) => {
    const results = Object.entries(readObject(wanted) ?? {}).map(([operator, bound]) =>
      test(operator, values[name], bound),
    );
    return results.length > 0 && !results.includes(undefined)
      ? results.every(Boolean)
      : isSame(values[name], wanted);
  });

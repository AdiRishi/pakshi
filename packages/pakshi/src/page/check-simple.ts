import {
  type FieldDefinition,
  type Fields,
  isBlankText,
  isMinorUnits,
  readFileType,
  readPlain,
  usualMostMb,
  wrongInNumber,
  wrongInText,
} from "@repo/definition";
import { type Currency, fromMinor, type Value, type ValueObject } from "@repo/module/site";

import { isObject } from "./loosen.ts";

/** What a field holds that was left out, or `undefined` if somebody has to fill it in. */
function leftOut(field: FieldDefinition): Value {
  if (field.kind === "boolean") return field.default ?? false;
  if ("optional" in field && field.optional) return field.kind === "list" ? [] : null;
  switch (field.kind) {
    case "number":
    case "date":
    case "time":
    case "select":
      return field.default;
    case "text":
      return typeof field.default === "string" ? field.default : undefined;
    default:
      return undefined;
  }
}

/**
 * The value if it is certainly right, by the same rules as the Runtime's. `undefined` means that only the
 * Runtime can say.
 */
function checkOne(field: FieldDefinition, value: Value): Value {
  if (value === null) return "optional" in field && field.optional ? null : undefined;
  switch (field.kind) {
    case "text": {
      const text = typeof value === "string" ? readPlain(field, value) : undefined;
      if (typeof text !== "string" || isBlankText(text)) return undefined;
      return wrongInText(field, text).length ? undefined : text;
    }
    case "number": {
      const number = typeof value === "number" ? readPlain(field, value) : undefined;
      if (typeof number !== "number" || wrongInNumber(field, number).length) return undefined;
      // A number below zero that was rounded.
      return number === 0 ? 0 : number;
    }
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "date":
    case "time":
      return typeof value === "string" ? readPlain(field, value) : undefined;
    case "datetime":
      return value instanceof Date && !Number.isNaN(value.getTime()) ? value : undefined;
    case "select":
      return !field.many && typeof value === "string" && field.options.includes(value)
        ? value
        : undefined;
    case "reference":
      return !field.many && typeof value === "string" && !isBlankText(value) ? value : undefined;
    case "money": {
      if (!isObject(value) || value["currency"] !== field.currency) return undefined;
      const { minorUnits } = value;
      // A new amount, so that nothing else of what came is left in it.
      return typeof minorUnits === "number" && isMinorUnits(minorUnits)
        ? // SAFETY: The definition of the site only takes these currencies.
          fromMinor(minorUnits || 0, field.currency as Currency)
        : undefined;
    }
    case "image":
    case "file": {
      if (!(value instanceof File)) return undefined;
      const { maxMb = usualMostMb, ...accepts } =
        field.kind === "file" ? field : { maxMb: usualMostMb };
      const read = readFileType(value, accepts, maxMb);
      return "type" in read ? value : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Checks the kinds whose rules need nothing but the value, so that most pages ask the Runtime only
 * once. It gives back all values, or `undefined` if one is wrong or is of another kind. Then the
 * Runtime checks them, and it alone says no.
 */
export function checkSimple(fields: Fields, values: ValueObject): ValueObject | undefined {
  const known = Object.keys(values).every((name) => Object.hasOwn(fields, name));
  const checked = Object.entries(fields).map(([name, field]): [string, Value] => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    return [name, value === undefined ? leftOut(field) : checkOne(field, value)];
  });
  const isRight = known && checked.every(([, value]) => value !== undefined);
  return isRight ? Object.fromEntries(checked) : undefined;
}

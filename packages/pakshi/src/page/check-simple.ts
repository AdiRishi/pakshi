import type { FieldDefinition, Fields } from "@repo/definition";
import { fitsFormat, isDay, isTimeOfDay } from "@repo/definition/values";
import type { Value, ValueObject } from "@repo/module/site";

import { isObject } from "./loosen.ts";

const isText = (value: Value): value is string => typeof value === "string";
const isNumber = (value: Value): value is number => Number.isFinite(value);

const between = (
  number: number,
  { min = -Infinity, max = Infinity }: { min?: number; max?: number },
) => number >= min && number <= max;

const megabyte = 1024 * 1024;
/** Cloudflare Images reads no larger one. */
const mostImageMb = 20;
const fitsIn = ({ size }: File, most: number) => size > 0 && size <= most * megabyte;

/** What a field holds that was left out, or `undefined` if somebody has to fill it in. */
function leftOut(field: FieldDefinition): Value {
  if (field.kind === "boolean") return field.default ?? false;
  if ("optional" in field && field.optional) return field.kind === "list" ? [] : null;
  const canStart = field.kind === "number" || field.kind === "date" || field.kind === "time";
  if (canStart) return field.default;
  if (field.kind === "text" && isText(field.default)) return field.default;
  return field.kind === "select" ? field.default : undefined;
}

/** The value if it is certainly right. `undefined` means that only the Runtime can say. */
function checkOne(field: FieldDefinition, value: Value): Value {
  if (value === null) return "optional" in field && field.optional ? null : undefined;
  switch (field.kind) {
    case "text": {
      if (!isText(value) || !value.trim() || value.length > (field.maxLength ?? Infinity))
        return undefined;
      if (field.format && !fitsFormat[field.format](value)) return undefined;
      return field.format === "email" ? value.toLowerCase() : value;
    }
    case "number": {
      const isRight =
        isNumber(value) &&
        Number(value.toFixed(field.decimals ?? 0)) === value &&
        between(value, field);
      return isRight ? value : undefined;
    }
    case "boolean":
      return value === true || value === false ? value : undefined;
    case "date":
      return isText(value) && isDay(value) ? value : undefined;
    case "time":
      return isText(value) && isTimeOfDay(value) ? value : undefined;
    case "datetime":
      return value instanceof Date && !Number.isNaN(value.getTime()) ? value : undefined;
    case "select":
      return !field.many && isText(value) && field.options.includes(value) ? value : undefined;
    case "reference":
      return !field.many && isText(value) && value ? value : undefined;
    case "money":
      return isObject(value) && value["currency"] === field.currency ? value : undefined;
    case "image":
      return value instanceof File && fitsIn(value, mostImageMb) ? value : undefined;
    case "file": {
      if (!(value instanceof File) || !fitsIn(value, field.maxMb ?? Infinity)) return undefined;
      return !field.types || field.types.includes(value.type) ? value : undefined;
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
    const value = values[name];
    return [name, value === undefined ? leftOut(field) : checkOne(field, value)];
  });
  const isRight = known && checked.every(([, value]) => value !== undefined);
  return isRight ? Object.fromEntries(checked) : undefined;
}

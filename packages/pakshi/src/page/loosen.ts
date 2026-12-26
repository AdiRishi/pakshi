import { type FieldDefinition, type Fields, isMinorUnits } from "@repo/definition";
import { decimalsOf, readDecimal } from "@repo/definition/values";
import { fromMinor, type Currency, type Value, type ValueObject } from "@repo/module/site";

import { isRefusal } from "../refusal.ts";
import { at } from "../time.ts";

/** One with too many decimals goes on, so that the visitor hears how many there can be. */
const tooExact = /^-?\d+\.\d*[1-9]$/u;

function momentOf(text: string, timeZone: string) {
  const [, day, time] = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/u.exec(text) ?? [];
  if (day === undefined || time === undefined) return text;
  try {
    return at(timeZone, day, time);
  } catch (error) {
    if (isRefusal(error)) return text;
    throw error;
  }
}

const isText = (value: Value): value is string => typeof value === "string";
/** Also one without a prototype, as the router's own `params` are. */
export const isObject = (value: Value): value is ValueObject =>
  typeof value === "object" &&
  value !== null &&
  !(Array.isArray(value) || value instanceof Date || value instanceof File);

function loosenOne(field: FieldDefinition, value: Value, timeZone: string): Value {
  if (field.kind === "group" && isObject(value)) return loosen(field.fields, value, timeZone);
  if (field.kind === "list" && Array.isArray(value))
    return value.map((item: Value) =>
      isObject(item) ? loosen(field.fields, item, timeZone) : item,
    );
  // The router makes a number of `?code=2027`, and `true` of a word.
  if (field.kind === "text" && (typeof value === "number" || typeof value === "boolean"))
    return String(value);
  if (!isText(value)) return value;
  const text = value.trim();
  switch (field.kind) {
    case "text":
    case "date":
    case "time":
      return text || null;
    case "select":
    case "reference":
      if (field.many) return text ? [text] : [];
      return text || null;
    case "boolean":
      return text !== "" && text !== "false";
    case "number":
      if (!text) return null;
      return (
        readDecimal(text, field.decimals ?? 0)?.value ?? (tooExact.test(text) ? Number(text) : text)
      );
    case "money": {
      if (!text) return null;
      const units = readDecimal(text, decimalsOf(field.currency))?.units;
      return units !== undefined && isMinorUnits(units)
        ? // SAFETY: The definition of the site only takes these currencies.
          fromMinor(units, field.currency as Currency)
        : text;
    }
    case "datetime":
      return text ? momentOf(text, timeZone) : null;
    default:
      return value;
  }
}

/**
 * Reads values as their fields mean them. An address and a form only have texts, and a text that can't
 * be read goes on as it is, so that the check says what is wrong with it.
 */
export const loosen = (fields: Fields, values: ValueObject, timeZone: string): ValueObject =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      return [name, field ? loosenOne(field, value, timeZone) : value];
    }),
  );

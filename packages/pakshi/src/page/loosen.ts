import { type FieldDefinition, type Fields, readTyped } from "@repo/definition";
import type { Source } from "@repo/definition/numbers";
import { momentOf } from "@repo/definition/time";
import { fromMinor, type Currency, type Value, type ValueObject } from "@repo/module/site";

const isText = (value: Value): value is string => typeof value === "string";
/** Also one without a prototype, as the router's own `params` are. */
export const isObject = (value: Value): value is ValueObject =>
  typeof value === "object" &&
  value !== null &&
  !(Array.isArray(value) || value instanceof Date || value instanceof File);

/** How somebody writes, and where the business is. */
export interface Writer {
  readonly source: Source;
  readonly timeZone: string;
}

function loosenOne(field: FieldDefinition, value: Value, writer: Writer): Value {
  if (field.kind === "group" && isObject(value)) return loosen(field.fields, value, writer);
  if (field.kind === "list" && Array.isArray(value))
    return value.map((item: Value) => (isObject(item) ? loosen(field.fields, item, writer) : item));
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
    case "money": {
      const typed = readTyped(field, text, writer.source);
      if (!(typed instanceof Object)) return typed;
      const [units, currency] = typed.$money;
      // SAFETY: The definition of the site only takes these currencies.
      return fromMinor(units, currency as Currency);
    }
    case "datetime": {
      if (!text) return null;
      const time = momentOf(text, writer.timeZone);
      return time === undefined ? text : new Date(time);
    }
    default:
      return value;
  }
}

/**
 * Reads values as their fields mean them. An address and a form only have texts, and a text that can't
 * be read goes on as it is, so that the check says what is wrong with it.
 */
export const loosen = (fields: Fields, values: ValueObject, writer: Writer): ValueObject =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      return [name, field ? loosenOne(field, value, writer) : value];
    }),
  );

import { snakeCase } from "@repo/collections";
import { storageKey, type Field, type Fields, type Value, type Values } from "@repo/fields";
import * as Effect from "effect/Effect";

import type { Live } from "./tables.js";

const storedName = (name: string, field: Field) => snakeCase(storageKey(name, field));

/** Stores values under each field's permanent key. A field without a value is left out. */
export function toStored(fields: Fields, values: Values): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      return value == null ? [] : [[storedName(name, field), value]];
    }),
  );
}

/** Reads stored values under the names these fields have now, and leaves out any other. */
export function fromStored(fields: Fields, stored: Values): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const key = storedName(name, field);
      const value = Object.hasOwn(stored, key) ? stored[key] : undefined;
      return value == null ? [] : [[name, value]];
    }),
  );
}

export const storedNames = (fields: Fields) =>
  Object.entries(fields).map(([name, field]) => storedName(name, field));

/** Replaces the values of these fields and keeps those of any field they do not include. */
export function replaceStored(fields: Fields, previous: Values, next: Values): Values {
  const known = new Set(storedNames(fields));
  return {
    ...Object.fromEntries(Object.entries(previous).filter(([key]) => !known.has(key))),
    ...next,
  };
}

export const onlyLocalized = (fields: Fields, localized: boolean): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, field]) => (field.localized === true) === localized),
  );

/** Reads a published row. `links` holds the entries behind each reference to many. */
export function liveValues(
  { columns, links }: Pick<Live, "columns" | "links">,
  row: Readonly<Record<string, Value>>,
  linked: ReadonlyMap<string, readonly string[]> = new Map(),
): Values {
  const values: Record<string, Value> = {};
  for (const name of columns.keys()) {
    const value = row[name] ?? null;
    if (value !== null) values[name] = value;
  }
  for (const name of links.keys()) {
    const ids = linked.get(name);
    if (ids?.length) values[name] = ids;
  }
  return values;
}

export function digest(text: string) {
  return Effect.promise(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return new Uint8Array(hash).toHex();
  });
}

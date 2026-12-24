import {
  blocksIn,
  defaultOf,
  isGroup,
  snakeCase,
  storageKey,
  type Block,
  type Field,
  type Fields,
  type Value,
  type Values,
} from "@repo/fields";
import * as Effect from "effect/Effect";

import type { Live } from "./tables.js";

/** The name of a field in the tables and in the JSON of a draft or a revision. */
export const storedName = (name: string, field: Field) => snakeCase(storageKey(name, field));

/** The field as its JSON is stored, with the permanent key of every part in place of its name. */
export function storedForm(field: Field): Field {
  if (field.type === "group") return { ...field, fields: storedParts(field.fields) };
  if (field.type !== "blocks") return field;
  const blocks = Object.entries(field.blocks).map(([type, parts]) => [type, storedParts(parts)]);
  return { ...field, blocks: Object.fromEntries(blocks) };
}

function storedParts(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      const { key = name, ...stored } = storedForm(field);
      return [snakeCase(key), stored];
    }),
  );
}

type Convert = (fields: Fields, values: Values) => Values;

/** Applies a conversion to the parts of a group or of each block. */
function convertParts(field: Field, value: Value, convert: Convert): Value {
  if (field.type === "group" && isGroup(value)) return convert(field.fields, value);
  if (field.type !== "blocks") return value;
  return blocksIn(value).map((block) => {
    const parts = partsOf(field, block);
    return parts ? { ...block, data: convert(parts, block.data) } : block;
  });
}

/** The fields of this kind of block, or nothing if the site no longer has that kind. */
function partsOf({ blocks }: Extract<Field, { type: "blocks" }>, { type }: Block) {
  return Object.hasOwn(blocks, type) ? blocks[type] : undefined;
}

/** Every block has an ID of its own, so an edit can tell which stored block it replaces. */
function identify(blocks: readonly Block[]) {
  const seen = new Set<string>();
  return blocks.map(({ id, ...block }): Block => {
    const own = id === undefined || seen.has(id) ? crypto.randomUUID() : id;
    seen.add(own);
    return { id: own, ...block };
  });
}

/** Stores values under each field's permanent key. A field without a value is left out. */
export function toStored(fields: Fields, values: Values): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (value == null) return [];
      const identified = field.type === "blocks" ? identify(blocksIn(value)) : value;
      return [[storedName(name, field), convertParts(field, identified, toStored)]];
    }),
  );
}

/** Reads stored values under the names these fields have now, and leaves out any other. */
export function fromStored(fields: Fields, stored: Values): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const key = storedName(name, field);
      const value = Object.hasOwn(stored, key) ? stored[key] : undefined;
      const shown = fromStoredValue(field, value);
      return shown === undefined ? [] : [[name, shown]];
    }),
  );
}

/** The same for a published row, whose columns are already read by name. */
export const fromLive = (fields: Fields, row: Values): Values =>
  Object.fromEntries(
    Object.entries(row).flatMap(([name, stored]) => {
      const field = fields[name];
      const value = field && fromStoredValue(field, stored);
      return value === undefined ? [] : [[name, value]];
    }),
  );

function fromStoredValue(field: Field, value: Value | undefined): Value | undefined {
  if (value == null) return undefined;
  const shown = convertParts(field, value, fromStored);
  // A group can hold nothing but parts that this release hides.
  const onlyHidden =
    isGroup(value) && isGroup(shown) && Object.keys(value).length && !Object.keys(shown).length;
  return onlyHidden ? undefined : shown;
}

/** Leaves out these images, also inside a group or a block. */
export const withoutImages = (
  fields: Fields,
  values: Values,
  gone: ReadonlySet<Value | undefined>,
): Values =>
  Object.fromEntries(
    Object.entries(values).flatMap(([name, value]) => {
      const field = fields[name];
      if (!field) return [[name, value]];
      if (field.type === "media" && gone.has(value)) return [];
      const convert: Convert = (parts, inner) => withoutImages(parts, inner, gone);
      return [[name, convertParts(field, value, convert)]];
    }),
  );

export const storedNames = (fields: Fields) =>
  Object.entries(fields).map(([name, field]) => storedName(name, field));

export type Replace = (fields: Fields, previous: Values, next: Values) => Values;

const others = (fields: Fields, values: Values) => {
  const known = new Set(storedNames(fields));
  return Object.fromEntries(Object.entries(values).filter(([key]) => !known.has(key)));
};

/** Replaces the values of these fields and keeps those of any field they do not include. */
export const replaceWhole: Replace = (fields, previous, next) => ({
  ...others(fields, previous),
  ...next,
});

/** The same, but also keeps the parts of a group or a block that these fields do not include. */
export function replaceStored(...[fields, previous, next]: Parameters<Replace>): Values {
  const replaced = Object.entries(fields).flatMap(([name, field]) => {
    const key = storedName(name, field);
    const value = keepHidden(field, previous[key], next[key]);
    return value === undefined ? [] : [[key, value]];
  });
  return replaceWhole(fields, previous, Object.fromEntries(replaced));
}

function keepHidden(field: Field, previous: Value | undefined, next: Value | undefined) {
  if (field.type === "group" && isGroup(previous)) {
    const kept = replaceStored(field.fields, previous, isGroup(next) ? next : {});
    return next === undefined && !Object.keys(kept).length ? undefined : kept;
  }
  if (field.type !== "blocks" || previous === undefined || next === undefined) return next;
  const before = new Map(blocksIn(previous).map((block) => [block.id, block]));
  return blocksIn(next).map((block) => {
    const parts = partsOf(field, block);
    const old = before.get(block.id);
    return parts && old?.type === block.type
      ? { ...block, data: replaceStored(parts, old.data, block.data) }
      : block;
  });
}

export const onlyLocalized = (fields: Fields, localized: boolean): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, field]) => (field.localized === true) === localized),
  );

/** What a missing value means in the fields that every live entry must have. */
export function requiredDefaults(fields: Fields): Values {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = field.required ? defaultOf(field) : undefined;
      return value === undefined ? [] : [[name, value]];
    }),
  );
}

/** Whatever decides which value a name shows. It changes when staff would see another form. */
function outline(fields: Fields): Value {
  const parts = Object.entries(fields).map(([name, field]): Value => {
    const { type } = field;
    const preset = field.required ? (defaultOf(field) ?? null) : null;
    const inside =
      field.type === "group"
        ? outline(field.fields)
        : field.type === "blocks"
          ? Object.entries(field.blocks)
              .map(([kind, members]) => [kind, outline(members)] as const)
              .toSorted(([a], [b]) => (a < b ? -1 : 1))
          : null;
    return [name, storedName(name, field), type, preset, inside];
  });
  return parts.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}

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

export const fieldsVersion = (fields: Fields) => digest(JSON.stringify(outline(fields)));

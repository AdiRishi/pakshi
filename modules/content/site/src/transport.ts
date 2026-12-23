import type { Entry, Fields, Query, Value, Values } from "@repo/content-contract/site";

import type { Options } from "./types.js";

type Bound = Date | string | number;
type Filters = Readonly<
  Record<string, Bound | boolean | { readonly gte?: Bound; readonly lte?: Bound }>
>;
export type Request = Omit<Query, "where"> & { readonly where?: Filters };

function encodeBound(value: Bound) {
  if (value === undefined) throw new Error("Content filter bounds cannot be undefined.");
  return value instanceof Date ? value.toISOString() : value;
}

export function encodeQuery({ where, ...query }: Request): Query {
  if (!where) return query;
  const filters = Object.entries(where).map(([key, value]) => {
    if (value === undefined) throw new Error(`Content filter "${key}" cannot be undefined.`);
    if (value instanceof Date) return [key, value.toISOString()] as const;
    if (!(value instanceof Object)) return [key, value] as const;
    const range = Object.fromEntries(
      Object.entries(value).map(([bound, limit]) => [bound, encodeBound(limit)]),
    );
    return [key, range] as const;
  });
  return { ...query, where: Object.fromEntries(filters) };
}

type Decoded = Value | Date | readonly Decoded[] | Data;
interface Data {
  [key: string]: Decoded;
}

function record(value: Value | undefined): value is Values {
  return value instanceof Object && !Array.isArray(value);
}

function decodeData(fields: Fields, data: Values, collections: Options["collections"]): Data {
  const result: Data = { ...data };
  for (const [name, field] of Object.entries(fields)) {
    if (!Object.hasOwn(data, name)) continue;
    const value = data[name];
    if (value == null) {
      if (field.type !== "reference") delete result[name];
      continue;
    }
    switch (field.type) {
      case "datetime":
        if (value instanceof Object) throw new Error("Invalid datetime.");
        result[name] = new Date(String(value));
        break;
      case "group":
        if (record(value)) result[name] = decodeData(field.fields, value, collections);
        break;
      case "blocks":
        if (Array.isArray(value)) {
          result[name] = value.map((block: Value) => {
            if (!record(block) || !record(block.data) || block.type instanceof Object)
              throw new Error("Invalid content block.");
            const members = field.blocks[String(block.type)];
            if (!members) throw new Error("Unknown content block.");
            return { ...block, data: decodeData(members, block.data, collections) };
          });
        }
        break;
      case "reference": {
        const target = collections[field.collection];
        if (!target) throw new Error("Unknown reference collection.");
        const expand = (entry: Value) => {
          if (!record(entry) || !record(entry.data)) throw new Error("Invalid referenced entry.");
          return { ...entry, data: decodeData(target.fields, entry.data, collections) };
        };
        result[name] = Array.isArray(value) ? value.map(expand) : expand(value);
        break;
      }
    }
  }
  return result;
}

export function decodeEntry(collections: Options["collections"], entry: Entry) {
  const collection = collections[entry.collection];
  if (!collection) throw new Error("Unknown content collection.");
  return { ...entry, data: decodeData(collection.fields, entry.data, collections) };
}

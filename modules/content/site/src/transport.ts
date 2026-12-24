import type { ContentOptions, Draft, Entry, Query, Value } from "@repo/content-contract/site";
import { decodeValues, type DecodedValues } from "@repo/fields/site";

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

type Collections = ContentOptions["collections"];

function isEntry(value: Value): value is Entry {
  return value instanceof Object && "data" in value && "collection" in value;
}

export type DecodedEntry = Omit<Entry, "data"> & { readonly data: DecodedValues };

export function decodeEntry(collections: Collections, entry: Entry): DecodedEntry {
  const collection = collections[entry.collection];
  if (!collection) throw new Error("Unknown content collection.");
  const data = decodeValues(collection.fields, entry.data);
  for (const [name, field] of Object.entries(collection.fields)) {
    if (field.type !== "reference") continue;
    const value = entry.data[name];
    const expand = (item: Value) => (isEntry(item) ? decodeEntry(collections, item) : item);
    if (Array.isArray(value)) data[name] = value.map(expand);
    else if (value) data[name] = expand(value);
  }
  return { ...entry, data };
}

/** Names the entries behind a draft's references as a published entry does. */
export function decodeDraft(
  collections: Collections,
  { id, collection, locale, version, updatedAt, live, data }: Draft,
) {
  const fields = collections[collection]?.fields ?? {};
  const decoded = decodeValues(fields, data);
  for (const [name, field] of Object.entries(fields)) {
    if (field.type !== "reference") continue;
    delete decoded[name];
    decoded[name + (field.many ? "Ids" : "Id")] = data[name] ?? (field.many ? [] : null);
  }
  return {
    id,
    collection,
    locale,
    version,
    updatedAt: new Date(updatedAt),
    published: live !== null,
    data: decoded,
  };
}

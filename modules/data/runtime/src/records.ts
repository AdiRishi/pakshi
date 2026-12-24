import type { StoredRecord } from "@repo/data-contract";
import type { Value } from "@repo/fields";

import type { CollectionTable } from "./tables.js";

/** Drizzle knows the columns every record has. The rest follow the collection's fields. */
export type Row = CollectionTable["table"]["$inferSelect"] & Readonly<Record<string, Value>>;

/** Stored IDs of each reference to many records, in the order they were given. */
export type Links = ReadonlyMap<string, readonly string[]>;

export function toRecord(target: CollectionTable, row: Row, links: Links): StoredRecord {
  const values: Record<string, Value> = {};
  for (const [name, { field, fallback }] of target.columns) {
    const value: Value = row[name] ?? fallback ?? null;
    if (field.type === "reference") values[name + "Id"] = value;
    else if (value !== null) values[name] = value;
  }
  for (const name of target.links.keys()) values[name + "Ids"] = links.get(name) ?? [];
  const { id, version, createdAt, updatedAt } = row;
  return { ...values, id, version, createdAt, updatedAt };
}

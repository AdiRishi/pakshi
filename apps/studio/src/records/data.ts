import type { Filters, StaffCollection, StoredRecord, Values } from "@pakshi/staff";
import { z } from "zod/mini";

import { titleOf } from "../content/entries.ts";
import { decode, encode, type Input, type Inputs } from "../content/inputs.ts";

const Plain = z.union([z.string(), z.number(), z.boolean()]);

export type Collections = readonly StaffCollection[];

export const findCollection = (collections: Collections, name: string) =>
  collections.find((collection) => collection.name === name);

/** Names one of a record's references. The list includes the records they point at. */
export function privateReferences({ fields }: StaffCollection, collections: Collections) {
  return Object.entries(fields).flatMap(([name, field]) =>
    field.type === "reference" && !field.many && findCollection(collections, field.collection)
      ? [name]
      : [],
  );
}

export function recordTitle({ fields }: StaffCollection, record: Values) {
  return titleOf(fields, record);
}

/** A record carries the IDs of its references under their own names. */
export function recordInputs({ fields }: StaffCollection, record: StoredRecord): Inputs {
  const values = Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      const key = field.type === "reference" ? name + (field.many ? "Ids" : "Id") : name;
      return [name, record[key] ?? null];
    }),
  );
  return decode(fields, values);
}

/** Only what staff changed. A cleared field is sent as `null`. */
export function changesBetween(before: Inputs, after: Inputs): Values {
  const old = encode(before);
  const next = encode(after);
  return Object.fromEntries(
    Object.keys(after).flatMap((name) => {
      const value = next[name] ?? null;
      return JSON.stringify(value) === JSON.stringify(old[name] ?? null) ? [] : [[name, value]];
    }),
  );
}

/** Leaving out a field would bring back its default, so a cleared one is sent as `null`. */
export function newValues(inputs: Inputs): Values {
  const cleared = Object.entries(inputs).flatMap(([name, { field }]) =>
    "default" in field ? [[name, null]] : [],
  );
  return { ...Object.fromEntries(cleared), ...encode(inputs) };
}

/** A date finds that day and everything after it. Anything else must match exactly. */
export function filterBy(name: string, input: Input): Filters | undefined {
  const { data: value } = Plain.safeParse(encode({ [name]: input })[name]);
  if (value === undefined) return undefined;
  return { [name]: input.type === "date" || input.type === "datetime" ? { gte: value } : value };
}

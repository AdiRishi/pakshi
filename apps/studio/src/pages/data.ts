import type { StaffCollection, StoredRecord, Values } from "@pakshi/staff";
import { z } from "zod/mini";

import { titleOf } from "../content/entries.ts";
import { decode, encode, type Inputs } from "../content/inputs.ts";

export type Collections = readonly StaffCollection[];

export const findCollection = (collections: Collections, name: string) =>
  collections.find((collection) => collection.name === name);

export function recordTitle({ fields }: StaffCollection, record: Values) {
  return titleOf(fields, record);
}

const Ids = z.catch(z.array(z.string()), []);

/** A record has one ID, a list of them, or `null` for each reference. */
export function referenceIds(record: StoredRecord, name: string) {
  return Ids.parse(record[name + "Ids"] ?? [record[name + "Id"]]);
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

import type { CapacityRule } from "@repo/definition";
import type { Refusal } from "@repo/module/runtime";
import * as Predicate from "effect/Predicate";

import { conditionOf, valueOf } from "../conditions/sql.ts";
import { visible } from "../reading/rows.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { placeFields } from "../schema/indexes.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { allOf, identifier } from "../schema/text.ts";

/*
 * How much room there is. A rule compares what all records at one place take with the most that
 * fits there. With `during` that is so at every moment. What is taken only goes up when a record
 * starts, so the highest point is at the start of one, and those are the only moments to look at.
 *
 * Every write counts again, in the same batch, as its last step. The database runs one batch
 * at a time, so nobody else can take the place in between.
 */

/** The exact rule that stopped a write. It stays out of the JSON of the refusal. */
export const fullPlace = Symbol("fullPlace");
export type WriteRefusal = Refusal & { readonly [fullPlace]?: Capacity };

/** One rule as SQL. Each function takes the alias of a row of the collection. */
export interface Capacity {
  /** Such as "bookings:0". */
  readonly name: string;
  readonly table: string;
  readonly rule: CapacityRule;
  /** The fields that say which places are meant, without those of `during`. */
  readonly place: readonly string[];
  readonly value: (field: string, alias: string) => string;
  /** Whether the record takes a place at all. Held ones do. */
  readonly takes: (alias: string) => string;
  readonly amount: (alias: string) => string;
  /** What fits at the place that this record has. */
  readonly most: (alias: string) => string;
}

export const capacitiesOf = (
  collections: SiteCollections,
  collection: Collection,
): readonly Capacity[] =>
  (collection.definition.capacity ?? []).map((rule, index) => {
    const { name, table, definition } = collection;
    const { per = [], where = {}, counts } = rule;
    const value = (field: string, alias: string) => valueOf(collection, field, alias);
    return {
      name: `${name}:${index}`,
      table: identifier(table),
      rule,
      place: placeFields(rule),
      value,
      takes: (alias) =>
        allOf([
          isContent(definition) ? isFirstLanguage(table, alias) : `${alias}.deleted_at IS NULL`,
          // Without a value here, as for a lesson without a room, the rule has nothing to count.
          ...per.map((field) => `${value(field, alias)} IS NOT NULL`),
          conditionOf(collection, where, alias),
        ]),
      amount: (alias) => (counts === undefined ? "1" : value(counts, alias)),
      most: (alias) => mostAt(collections, collection, rule, (field) => value(field, alias)),
    };
  });

/**
 * Whether a record is there at `moments.at`. "Started before" is true for the whole past, and few
 * records have an end that is still to come. So the `+` keeps SQLite away from an index on the
 * start, and leaves it the one on the end.
 */
export function isDuring({ rule, value }: Capacity, alias: string) {
  const [starts = "", ends = ""] = rule.during ?? [];
  return `+${value(starts, alias)} <= moments.at AND ${value(ends, alias)} > moments.at`;
}

/** An entry has a row for each language, and takes its place once. */
const isFirstLanguage = (table: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM ${identifier(table)} l
    WHERE l.id = ${alias}.id AND l.language < ${alias}.language)`;

/** What fits, which is a number in the definition or in the entry that `read` gives the ID of. */
export function mostAt(
  collections: SiteCollections,
  { fields }: Collection,
  { max }: CapacityRule,
  read: (reference: string) => string,
) {
  if (Predicate.isNumber(max)) return String(max);
  const [reference = "", number = ""] = Object.entries(max)[0] ?? [];
  const field = fields.get(reference)?.field;
  const target = field?.kind === "reference" ? collections.get(field.to) : undefined;
  if (!target) throw new Error(`The capacity names ${reference}, which points nowhere.`);
  // Nothing fits into an entry that isn't published.
  return `coalesce((SELECT ${valueOf(target, number, "m")} FROM ${identifier(target.table)} m
    WHERE m.id = ${read(reference)} AND ${visible(target, "m")} LIMIT 1), 0)`;
}

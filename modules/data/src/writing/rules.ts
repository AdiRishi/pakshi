import type { Fields } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { Refusal } from "@repo/runtime";
import * as Predicate from "effect/Predicate";

import { overfull, takesNothing } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { valueOf } from "../conditions/sql.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { cascade } from "./deleting.ts";
import { usedInside } from "./deleting.ts";

/** A query that must find nothing at the end of a batch, and what to say if it does. */
export interface Rule {
  readonly refusal: Refusal;
  readonly broken: string;
}

/** Joins what the batch saved in a collection with its rows, if one of these fields changed. */
const saved = ({ name, table, definition }: Collection, fields: readonly string[]) =>
  `pakshi_touched t CROSS JOIN ${identifier(table)} me ON me.id = t.id
    AND ${isContent(definition) ? "1" : "me.deleted_at IS NULL"}
    AND t.collection = ${literal(name)} AND t.change = 'saved'
    AND EXISTS (SELECT 1 FROM json_each(t.fields) WHERE value IN (${fields.map(literal).join(", ")}))`;

const names = (fields: readonly string[]) => fields.join(" and ");

/** What must be true of the records that a batch saved. `added` are numbers changed by `add`. */
export const savingRules = (
  collections: SiteCollections,
  collection: Collection,
  added: ReadonlySet<string>,
): readonly Rule[] => [
  ...rangeRules(collection, added),
  ...uniqueRules(collection),
  ...capacityRules(collections, collection),
  ...referenceRules(collections, collection),
];

function rangeRules(collection: Collection, added: ReadonlySet<string>): Rule[] {
  const { name, fields } = collection;
  return [...fields.values()].flatMap(({ name: field, field: options }) => {
    if (options.kind !== "number" || !added.has(field)) return [];
    const value = valueOf(collection, field, "me");
    const { min, max } = options;
    const limits = [
      ...(min === undefined ? [] : [{ test: `${value} < ${min}`, what: `below ${min}` }]),
      ...(max === undefined ? [] : [{ test: `${value} > ${max}`, what: `above ${max}` }]),
    ];
    return limits.map(({ test, what }) => ({
      refusal: new Refusal({
        code: "out_of_range",
        message: `${name}.${field} would go ${what}.`,
        fix: `Add less, or change the limit of ${field}.`,
        collection: name,
        fields: [field],
      }),
      broken: `SELECT 1 FROM ${saved(collection, [field])} WHERE ${test}`,
    }));
  });
}

function uniqueRules(collection: Collection): Rule[] {
  const { name, table, definition, fields } = collection;
  if (isContent(definition)) return [];
  const slugs = [...fields.values()].filter(({ field }) => field.kind === "slug");
  return [...(definition.unique ?? []), ...slugs.map((slug) => [slug.name])].map((rule) => {
    const same = rule
      .map(
        (field) => `${valueOf(collection, field, "other")} = ${valueOf(collection, field, "me")}`,
      )
      .join(" AND ");
    return {
      refusal: new Refusal({
        code: "duplicate",
        message: `${name} already has a record with this ${names(rule)}, or somebody is paying for it.`,
        fix: `Change the one that is there with upsert, or use another ${names(rule)}.`,
        collection: name,
        fields: rule,
      }),
      broken: `SELECT 1 FROM ${saved(collection, rule)}
        CROSS JOIN ${identifier(table)} other
        ON ${same} AND other.id <> me.id AND other.deleted_at IS NULL`,
    };
  });
}

export const capacityRules = (collections: SiteCollections, collection: Collection): Rule[] =>
  capacitiesOf(collections, collection).flatMap((capacity) => {
    const { name } = collection;
    const { max, during = [], counts } = capacity.rule;
    const fields = [...capacity.place, ...during];
    const nothing = takesNothing(capacity, name);
    const [reference = "", number = ""] = Object.entries(max)[0] ?? [];
    const field = collection.fields.get(reference)?.field;
    const most = Predicate.isNumber(max)
      ? `${max}, in the capacity of ${name}`
      : `${field?.kind === "reference" ? field.to : name}.${number}`;
    return [
      ...(nothing === undefined
        ? []
        : [
            {
              refusal: new Refusal({
                code: "invalid",
                message: `Every record in ${name} takes a place, so ${[
                  ...(during.length ? [`${during[1]} must be after ${during[0]}`] : []),
                  ...(counts === undefined ? [] : [`${counts} must be 1 or more`]),
                ].join(", and ")}.`,
                collection: name,
                fields: [...during, ...(counts === undefined ? [] : [counts])],
              }),
              broken: nothing,
            },
          ]),
      {
        refusal: new Refusal({
          code: "full",
          message: `There is no room left in ${name}${fields.length ? ` for this ${names(fields)}` : ""}.`,
          fix: `Ask left first, and offer what is free. The limit is ${most}.`,
          collection: name,
          fields,
        }),
        broken: overfull(capacity, name),
      },
    ];
  });

function referenceRules(collections: SiteCollections, collection: Collection): Rule[] {
  const { name } = collection;
  return [...collection.fields.values()].flatMap(({ name: field, field: options }) => {
    const target = options.kind === "reference" ? collections.get(options.to) : undefined;
    if (!target) return [];
    const value = valueOf(collection, field, "me");
    const missing = (id: string) =>
      `NOT EXISTS (SELECT 1 FROM ${pointable(collection, target)} AND o.id = ${id})`;
    return [
      {
        refusal: new Refusal({
          code: "invalid",
          message: `${name}.${field} has an ID that isn't in ${target.name}${isContent(target.definition) ? ", or isn't published" : ""}.`,
          fix: `Use the id of ${includedName(field, options) ?? "an entry"} as you read it from ${target.name}.`,
          collection: name,
          fields: [field],
        }),
        broken: holdsMany(options)
          ? `SELECT 1 FROM ${saved(collection, [field])}, json_each(${value}) one
              WHERE ${missing("one.value")}`
          : `SELECT 1 FROM ${saved(collection, [field])}
              WHERE ${value} IS NOT NULL AND ${missing(value)}`,
      },
    ];
  });
}

/** What a reference may point at. Staff can point at an entry that isn't published yet. */
function pointable(from: Collection, target: Collection) {
  const table = identifier(target.table);
  if (isContent(target.definition))
    return isContent(from.definition)
      ? `pakshi_entries o WHERE o.collection = ${literal(target.name)} AND o.deleted_at IS NULL`
      : `${table} o WHERE 1`;
  // Records that one payment holds can point at each other.
  const isMine = isContent(from.definition) ? "" : " OR me.held_until IS NOT NULL";
  return `${table} o WHERE o.deleted_at IS NULL AND (o.held_until IS NULL${isMine})`;
}

/** What must be true of the entries that a batch deleted: nothing needs them any more. */
export function deletingRules(
  collections: SiteCollections,
  { stillUsed, names: deleted }: ReturnType<typeof cascade>,
): readonly Rule[] {
  const inUse = (from: string, field: string, to: string) =>
    new Refusal({
      code: "in_use",
      message: `${from}.${field} still points at what you delete from ${to}.`,
      fix: `Delete those of ${from} first, or set whenDeleted on ${from}.${field}.`,
      collection: from,
      fields: [field],
    });
  const inLists = [...collections.values()].flatMap((from) =>
    [...from.fields.values()].flatMap(({ name, field }) => {
      const inside =
        field.kind === "list"
          ? [field.fields]
          : field.kind === "blocks"
            ? Object.values(field.types)
            : [];
      return deleted
        .filter((to) => inside.some((fields) => pointsInto(fields, to)))
        .map((to) => ({ refusal: inUse(from.name, name, to), broken: usedInside(from, to) }));
    }),
  );
  return [
    ...stillUsed.map(({ pointer: { from, field, to }, broken }) => ({
      refusal: inUse(from.name, field.name, to),
      broken,
    })),
    ...inLists,
  ];
}

const pointsInto = (fields: Fields, to: string): boolean =>
  Object.values(fields).some(
    (field) =>
      (field.kind === "reference" && field.to === to) ||
      (field.kind === "list" && pointsInto(field.fields, to)) ||
      (field.kind === "blocks" &&
        Object.values(field.types).some((inside) => pointsInto(inside, to))),
  );

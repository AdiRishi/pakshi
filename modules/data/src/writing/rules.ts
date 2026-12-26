import { type FieldDefinition, labelOf } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { inEnglish, type Said } from "@repo/definition/texts";
import { fieldsWithin, holdsMany, keyOf } from "@repo/fields";
import { Refusal } from "@repo/module/runtime";
import * as Predicate from "effect/Predicate";

import { overfull, takesNothing } from "../capacity/guards.ts";
import { capacitiesOf, fullPlace, type Capacity } from "../capacity/rules.ts";
import { valueOf } from "../conditions/sql.ts";
import { readersOf } from "../reading/scope.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { contentsIn, type Objects } from "../schema/contents.ts";
import { isContent, type Collection, type StoredField } from "../schema/layout.ts";
import { allOf, identifier, literal } from "../schema/text.ts";
import { forVisitors } from "../texts/index.ts";
import { pointsInto } from "../titles/references.ts";
import { usedInside, type cascade } from "./deleting.ts";
import { targeted, type Step } from "./steps.ts";

/** Joins what the batch saved in a collection with its rows, if one of these fields changed. */
const saved = ({ name, table, definition }: Collection, fields: readonly string[]) =>
  `pakshi_touched t CROSS JOIN ${identifier(table)} me ON me.id = t.id
    AND ${isContent(definition) ? "1" : "me.deleted_at IS NULL"}
    AND t.collection = ${literal(name)} AND t.change = 'saved'
    AND EXISTS (SELECT 1 FROM json_each(t.fields) WHERE value IN (${fields.map(literal).join(", ")}))`;

const names = (fields: readonly string[]) => fields.join(" and ");
const labelIn = ({ fields }: Collection, name: string) =>
  labelOf(name, fields.get(name)?.field ?? {});
const labelsIn = (collection: Collection, fields: readonly string[]) =>
  fields.map((name) => labelIn(collection, name)).join(" + ");
const called = ({ name, definition }: Collection) => labelOf(name, definition);

const saying = (says: Said) => ({ message: inEnglish(says), says });

/** What must be true of the records that a batch saved. `added` are the numbers changed by `add`. */
export const savingRules = (
  collections: SiteCollections,
  collection: Collection,
  added: ReadonlySet<string>,
): readonly Step[] => [
  ...rangeRules(collection, added),
  ...uniqueRules(collection),
  ...capacityRules(collections, collection),
  ...referenceRules(collections, collection),
];

function rangeRules(collection: Collection, added: ReadonlySet<string>): Step[] {
  const { name, fields } = collection;
  return [...fields.values()].flatMap(({ name: field, field: options }) => {
    if (options.kind !== "number" || !added.has(field)) return [];
    const value = valueOf(collection, field, "me");
    const label = labelIn(collection, field);
    const { min, max } = options;
    const limits = [
      ...(min === undefined
        ? []
        : [
            {
              test: `${value} < ${min}`,
              says: forVisitors.said("range.below", { field: label, limit: min }),
            },
          ]),
      ...(max === undefined
        ? []
        : [
            {
              test: `${value} > ${max}`,
              says: forVisitors.said("range.above", { field: label, limit: max }),
            },
          ]),
    ];
    return limits.map(({ test, says }) => ({
      refusal: new Refusal({
        code: "out_of_range",
        ...saying(says),
        fix: `Add less, or change the limit of ${name}.${field}.`,
        collection: name,
        fields: [field],
      }),
      text: `SELECT 1 FROM ${saved(collection, [field])} WHERE ${test}`,
    }));
  });
}

function uniqueRules(collection: Collection): Step[] {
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
        ...saying(forVisitors.said("duplicate", { fields: labelsIn(collection, rule) })),
        fix: `Change the record in ${name} that is there with upsert, or use another ${names(rule)}.`,
        collection: name,
        fields: rule,
      }),
      text: `SELECT 1 FROM ${saved(collection, rule)}
        CROSS JOIN ${identifier(table)} other
        ON ${same} AND other.id <> me.id AND other.deleted_at IS NULL`,
    };
  });
}

function noPlace(collection: Collection, { place, rule }: Capacity) {
  const name = called(collection);
  if (place.length) {
    const values = { collection: name, field: labelsIn(collection, place) };
    return forVisitors.said(rule.during ? "full.choiceThen" : "full.choice", values);
  }
  if (rule.name === undefined)
    return forVisitors.said(rule.during ? "full.anyThen" : "full.any", { collection: name });
  // Without a place, only its name tells one rule from another.
  const values = { collection: name, rule: labelOf(rule.name, {}) };
  return forVisitors.said(rule.during ? "full.ruleThen" : "full.rule", values);
}

const capacityRules = (collections: SiteCollections, collection: Collection): Step[] =>
  capacitiesOf(collections, collection).flatMap((capacity) => {
    const { name } = collection;
    const { name: rule, max, during = [], counts } = capacity.rule;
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
                ...saying(
                  during.length
                    ? forVisitors.said("mustBeAfter", {
                        later: labelIn(collection, during[1]),
                        earlier: labelIn(collection, during[0]),
                      })
                    : forVisitors.said("atLeastOne", { field: labelIn(collection, counts ?? "") }),
                ),
                fix: `Every record in ${name} takes a place, so ${[
                  ...(during.length ? [`${during[1]} must be after ${during[0]}`] : []),
                  ...(counts === undefined ? [] : [`${counts} must be 1 or more`]),
                ].join(", and ")}.`,
                collection: name,
                fields: [...during, ...(counts === undefined ? [] : [counts])],
              }),
              text: nothing,
            },
          ]),
      {
        refusal: Object.assign(
          new Refusal({
            code: "full",
            ...saying(noPlace(collection, capacity)),
            fix: `Ask left first, and offer what is free. The limit${rule === undefined ? "" : ` "${rule}"`} is ${most}${fields.length ? `, for each ${names(fields)}` : ""}.`,
            collection: name,
            ...(rule !== undefined && { rule }),
            fields,
          }),
          { [fullPlace]: capacity },
        ),
        text: overfull(capacity, name),
      },
    ];
  });

type ReferenceField = Extract<FieldDefinition, { kind: "reference" }>;
interface Place {
  /** The field of the collection that a reference is, or that it is somewhere inside. */
  readonly field: string;
  readonly reference: ReferenceField;
  readonly label: string;
  /** What the site calls the entry, such as "course" for `courseId`. */
  readonly entry: string;
  /** Its value, as SQL. */
  readonly value: string;
  readonly from: string;
  readonly tests: readonly string[];
}

const entryOf = (name: string, field: FieldDefinition) => includedName(name, field) ?? "an entry";

/** The references of a field, also those in its groups, lists and texts. */
function referencesOf(collection: Collection, { name: field, key, field: options }: StoredField) {
  const from = saved(collection, [field]);
  if (options.kind === "reference") {
    const value = valueOf(collection, field, "me");
    const label = labelIn(collection, field);
    return [
      { field, reference: options, label, entry: entryOf(field, options), value, from, tests: [] },
    ];
  }
  const inside = (one: FieldDefinition, objects: Objects, under: string): readonly Place[] =>
    contentsIn(one, objects, under).flatMap(({ fields, objects: inner }) =>
      Object.entries(fields).flatMap(([name, reference]): readonly Place[] => {
        const own = keyOf(name, reference);
        if (reference.kind !== "reference") return inside(reference, inner, own);
        const value = `(${inner.item} ${holdsMany(reference) ? "->" : "->>"} ${literal(`$."${own}"`)})`;
        const { source, tests } = inner;
        return [
          {
            field,
            reference,
            label: labelOf(name, reference),
            entry: entryOf(name, reference),
            value,
            from: source,
            tests,
          },
        ];
      }),
    );
  return inside(options, { source: from, item: "me.more", tests: [], depth: 0 }, key);
}

const referenceRules = (collections: SiteCollections, collection: Collection): Step[] =>
  [...collection.fields.values()]
    .flatMap((stored) => referencesOf(collection, stored))
    .flatMap(({ field, reference, label, entry, value, from, tests }) => {
      const { name } = collection;
      const target = collections.get(reference.to);
      if (!target) return [];
      // A visitor may only name what they may read. It sounds as if the other one didn't exist, so
      // that nobody learns that it does.
      const people = [
        ...readersOf(target, "o").map((one) => `${one} = t.mine`),
        ...(target.approved
          ? [`EXISTS (SELECT 1 FROM ${target.approved.source} a WHERE a.id = o.id)`]
          : []),
      ];
      const own = people.length ? ` AND (${["t.mine IS NULL", ...people].join(" OR ")})` : "";
      const [source, id] = holdsMany(reference)
        ? [`${from}, json_each(${value}) one`, "one.value"]
        : [from, value];
      const missing = `NOT EXISTS (SELECT 1 FROM ${pointable(collection, target)} AND o.id = ${id}${own})`;
      return [
        {
          refusal: new Refusal({
            code: "invalid",
            fix: `${name}.${field} has an ID that isn't in ${target.name}${isContent(target.definition) ? ", or isn't published" : ""}. Use the id of ${entry} as you read it from ${target.name}.`,
            ...saying(forVisitors.said("choiceGone", { field: label })),
            collection: name,
            fields: [field],
          }),
          text: `SELECT 1 FROM ${source} WHERE ${allOf([...tests, `${id} IS NOT NULL`, missing])}`,
        },
      ];
    });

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

/** What must be true before an account and all that it owns can go. */
export const accountRules = (owned: readonly Collection[], accountId: string): readonly Step[] => {
  const { text, values } = targeted({ where: { text: "1", values: [] }, account: accountId });
  return owned
    .filter(({ definition }) => definition.whenAccountDeleted === "refuse")
    .map((collection) => ({
      refusal: new Refusal({
        code: "in_use",
        fix: `Delete the account's records in ${collection.name} first, or remove whenAccountDeleted there.`,
        ...saying(forVisitors.said("account.has", { collection: called(collection) })),
        collection: collection.name,
      }),
      text: `SELECT 1 FROM ${identifier(collection.table)} e WHERE ${text}`,
      values,
    }));
};

/** What must be true of the entries that a batch deleted: nothing needs them any more. */
export function deletingRules(
  collections: SiteCollections,
  { stillUsed, names: deleted }: ReturnType<typeof cascade>,
  goes: "record" | "account",
): readonly Step[] {
  const inUse = (source: Collection, field: string, to: string) => {
    const from = source.name;
    return new Refusal({
      code: "in_use",
      fix: `${from}.${field} points at what you delete from ${to}. Delete those of ${from} first, or set whenDeleted on ${from}.${field}.`,
      ...saying(
        goes === "account"
          ? forVisitors.said("account.needed", { collection: called(source) })
          : forVisitors.said("stillNeeded", { collection: called(source) }),
      ),
      collection: from,
      fields: [field],
    });
  };
  const inLists = [...collections.values()].flatMap((from) =>
    [...from.fields.values()].flatMap(({ name, field }) =>
      deleted
        .filter((to) => fieldsWithin(field).some((fields) => pointsInto(fields, to)))
        .map((to) => ({ refusal: inUse(from, name, to), text: usedInside(from, to) })),
    ),
  );
  return [
    ...stillUsed.map(({ pointer: { from, field, to }, text }) => ({
      refusal: inUse(from, field.name, to),
      text,
    })),
    ...inLists,
  ];
}

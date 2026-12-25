import { labelOf } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { holdsMany } from "@repo/fields";
import { Refusal, type Words } from "@repo/module/runtime";
import * as Predicate from "effect/Predicate";

import { overfull, takesNothing } from "../capacity/guards.ts";
import { capacitiesOf, type Capacity } from "../capacity/rules.ts";
import { valueOf } from "../conditions/sql.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { fieldsInside, pointsInto } from "../titles/references.ts";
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

/** Staff read them in their language, and so does a site that shows them the message. */
const inWords = (words: Words) => ({ message: words.en, words });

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
    const { min, max } = options;
    const limits = [
      ...(min === undefined
        ? []
        : [{ test: `${value} < ${min}`, what: { en: `below ${min}`, fr: `sous ${min}` } }]),
      ...(max === undefined
        ? []
        : [{ test: `${value} > ${max}`, what: { en: `above ${max}`, fr: `au-dessus de ${max}` } }]),
    ];
    return limits.map(({ test, what }) => ({
      refusal: new Refusal({
        code: "out_of_range",
        ...inWords({
          en: `"${labelIn(collection, field)}" can't go ${what.en}.`,
          fr: `« ${labelIn(collection, field)} » ne peut pas passer ${what.fr}.`,
        }),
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
        ...inWords({
          en: `There is one with the same "${labelsIn(collection, rule)}" already, or somebody is paying for it.`,
          fr: `Il y en a déjà un avec le même « ${labelsIn(collection, rule)} », ou quelqu'un est en train de le payer.`,
        }),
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

function noPlace(collection: Collection, { place, rule }: Capacity): Words {
  const name = called(collection);
  // Without a place, only its name tells one rule from another.
  const [en, fr] = place.length
    ? [
        ` for this "${labelsIn(collection, place)}"`,
        ` pour ce choix de « ${labelsIn(collection, place)} »`,
      ]
    : rule.name === undefined
      ? ["", ""]
      : [` for "${labelOf(rule.name, {})}"`, ` pour « ${labelOf(rule.name, {})} »`];
  return {
    en: `There isn't enough room in ${name}${en}${rule.during ? " at this time" : ""}.`,
    fr: `Il n'y a pas assez de place dans ${name}${fr}${rule.during ? " à ce moment-là" : ""}.`,
  };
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
                ...inWords(
                  during.length
                    ? {
                        en: `"${labelIn(collection, during[1])}" must be after "${labelIn(collection, during[0])}".`,
                        fr: `« ${labelIn(collection, during[1])} » doit venir après « ${labelIn(collection, during[0])} ».`,
                      }
                    : {
                        en: `"${labelIn(collection, counts ?? "")}" must be 1 or more.`,
                        fr: `« ${labelIn(collection, counts ?? "")} » doit être 1 ou plus.`,
                      },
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
        refusal: new Refusal({
          code: "full",
          ...inWords(noPlace(collection, capacity)),
          fix: `Ask left first, and offer what is free. The limit${rule === undefined ? "" : ` "${rule}"`} is ${most}${fields.length ? `, for each ${names(fields)}` : ""}.`,
          collection: name,
          ...(rule !== undefined && { rule }),
          fields,
        }),
        text: overfull(capacity, name),
      },
    ];
  });

function referenceRules(collections: SiteCollections, collection: Collection): Step[] {
  const { name } = collection;
  return [...collection.fields.values()].flatMap(({ name: field, field: options }) => {
    const target = options.kind === "reference" ? collections.get(options.to) : undefined;
    if (!target) return [];
    const value = valueOf(collection, field, "me");
    // A visitor may only name what is their own. It sounds as if the other one didn't exist, so
    // that nobody learns that it does.
    const own = target.definition.owned ? " AND (t.mine IS NULL OR o.account_id = t.mine)" : "";
    const missing = (id: string) =>
      `NOT EXISTS (SELECT 1 FROM ${pointable(collection, target)} AND o.id = ${id}${own})`;
    return [
      {
        refusal: new Refusal({
          code: "invalid",
          fix: `${name}.${field} has an ID that isn't in ${target.name}${isContent(target.definition) ? ", or isn't published" : ""}. Use the id of ${includedName(field, options) ?? "an entry"} as you read it from ${target.name}.`,
          ...inWords({
            en: `"${labelIn(collection, field)}" is something that isn't there any more, or isn't published. Choose again.`,
            fr: `« ${labelIn(collection, field)} » n'est plus là, ou n'est pas publié. Choisissez à nouveau.`,
          }),
          collection: name,
          fields: [field],
        }),
        text: holdsMany(options)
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

/** What must be true before an account and all that it owns can go. */
export const accountRules = (owned: readonly Collection[], accountId: string): readonly Step[] => {
  const { text, values } = targeted({ where: { text: "1", values: [] }, account: accountId });
  return owned
    .filter(({ definition }) => definition.whenAccountDeleted === "refuse")
    .map((collection) => ({
      refusal: new Refusal({
        code: "in_use",
        fix: `Delete the account's records in ${collection.name} first, or remove whenAccountDeleted there.`,
        ...inWords({
          en: `This account can't be deleted while it has something in "${called(collection)}".`,
          fr: `Ce compte ne peut pas être supprimé tant qu'il a quelque chose dans « ${called(collection)} ».`,
        }),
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
      ...inWords(
        goes === "account"
          ? {
              en: `This account can't be deleted while "${called(source)}" still needs something of it.`,
              fr: `Ce compte ne peut pas être supprimé tant que « ${called(source)} » en a encore besoin.`,
            }
          : {
              en: `${called(source)} still needs this. Delete it there first.`,
              fr: `${called(source)} en a encore besoin. Supprimez-le d'abord là-bas.`,
            },
      ),
      collection: from,
      fields: [field],
    });
  };
  const inLists = [...collections.values()].flatMap((from) =>
    [...from.fields.values()].flatMap(({ name, field }) =>
      deleted
        .filter((to) => fieldsInside(field).some((fields) => pointsInto(fields, to)))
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

import { foldText } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { foldedValues, type Stored } from "@repo/fields";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import type { Condition } from "../reading/scope.ts";
import { ambiguousKey } from "../refusals.ts";
import {
  assignment,
  type Collection,
  type StoredField,
  withoutDroppedIn,
} from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { ChangeOf, Edit, NewRecord, Target } from "./changes.ts";
import { useFiles } from "./files.ts";
import { refuseLostPrivate } from "./lost-private.ts";
import { carryOut, toPart } from "./parts.ts";
import { deleted, mustExist, targeted, type Bound, type Step } from "./steps.ts";

const toColumn = (value: Json | undefined): Bound =>
  value === undefined || value === null
    ? null
    : Predicate.isString(value) || Predicate.isNumber(value)
      ? value
      : JSON.stringify(value);

/** Splits values into those with a column and those in `more`. */
export function divide(fields: Iterable<StoredField>, values: Stored) {
  const columns: (readonly [key: string, value: Bound])[] = [];
  const more: [string, Json][] = [];
  const stored = [...fields];
  for (const { key, place } of stored) {
    const value = values[key];
    if (value === undefined) continue;
    if (place === "column") columns.push([key, toColumn(value)]);
    else more.push([key, value]);
  }
  const folded = foldedValues(Object.fromEntries([...columns, ...more]), stored);
  return {
    columns,
    folded: JSON.stringify(folded),
    more: more.length ? JSON.stringify(Object.fromEntries(more)) : null,
  };
}

/** The same as a row would have them. */
export function savedAs({ fields }: Collection, values: Stored) {
  const { columns, more, folded } = divide(fields.values(), values);
  return { ...Object.fromEntries(columns), folded, more: more ?? "{}" };
}

/** Lists what was saved, for the rules that look at it when the batch is done. */
const touch = (
  { name, table }: Collection,
  { text, values }: Condition,
  fields: readonly string[],
  mine: string | null = null,
): Step => ({
  text: `INSERT INTO pakshi_touched (collection, id, change, fields, mine)
    SELECT ${literal(name)}, e.id, 'saved', ?, ? FROM ${identifier(table)} e WHERE ${text}`,
  values: [JSON.stringify(fields), mine, ...values],
});

function update(collection: Collection, target: Target, edit: Edit, now: number): readonly Step[] {
  if (!edit.fields.length) return [];
  const { text, values } = targeted(target);
  const { columns, more, folded } = divide(collection.fields.values(), edit.values);
  const place = identifier(collection.table);
  const set = [
    "version = ?",
    "updated_at = ?",
    "folded = json_patch(folded, ?)",
    ...(edit.accountId === undefined ? [] : ["account_id = ?"]),
    ...columns.map(([key]) => `${identifier(key)} = ?`),
    ...(more === null ? [] : ["more = json_patch(more, ?)"]),
  ];
  const bound = [
    edit.version,
    now,
    folded,
    ...(edit.accountId === undefined ? [] : [edit.accountId]),
    ...columns.map(([, value]) => value),
    ...(more === null ? [] : [more]),
  ];
  return [
    {
      text: `UPDATE ${place} AS e SET ${set.join(", ")} WHERE ${text}`,
      values: [...bound, ...values],
    },
    // Whoever saves a record sees every price that it has, and none in a currency that is gone.
    ...[...collection.fields.values()].flatMap((field) => {
      const dropped = withoutDroppedIn(field, "e");
      return dropped
        ? [
            {
              text: `UPDATE ${place} AS e SET ${dropped.set} WHERE ${text} AND ${dropped.when}`,
              values,
            },
          ]
        : [];
    }),
    ...[...edit.add].flatMap(([name, amount]) => {
      const field = collection.fields.get(name);
      if (field?.field.kind !== "number") return [];
      const sum = `round(coalesce(${valueOf(collection, name, "e")}, 0) + ?, ${field.field.decimals ?? 0})`;
      return [
        {
          text: `UPDATE ${place} AS e SET ${assignment(field, sum)} WHERE ${text}`,
          values: [amount, ...values],
        },
      ];
    }),
    touch(collection, { text, values }, edit.fields, target.account),
  ];
}

/** Everything about it is checked again, because its place may be taken by now. */
export function bringBackRecord(
  { collection, target, version }: ChangeOf<"bringBack">,
  now: number,
): readonly Step[] {
  const { text, values } = deleted(target);
  return [
    touch(collection, { text, values }, ["accountId", ...collection.fields.keys()]),
    {
      text: `UPDATE ${identifier(collection.table)} AS e
        SET deleted_at = NULL, version = ?, updated_at = ? WHERE ${text}`,
      values: [version, now, ...values],
    },
    ...mustExist(collection, targeted(target), null),
  ];
}

function insert(
  collection: Collection,
  record: NewRecord,
  mine: string | null,
  now: number,
): readonly Step[] {
  const { columns, more, folded } = divide(collection.fields.values(), record.values);
  const all: readonly (readonly [string, Bound])[] = [
    ["id", record.id],
    ["version", record.version],
    ["created_at", now],
    ["updated_at", now],
    ["account_id", record.accountId],
    ["payment_id", record.paymentId],
    ["held_until", record.hold?.until ?? null],
    ["held_by", record.hold?.by ?? null],
    ["more", more ?? "{}"],
    ["folded", folded],
    ...columns,
  ];
  const place = identifier(collection.table);
  const slugs = [...collection.fields.values()].filter(({ field }) => field.kind === "slug");
  return [
    // It was held under the same ID while somebody paid for it.
    ...(record.hold || record.paymentId !== null
      ? [
          {
            text: `DELETE FROM ${place} WHERE id = ? AND held_until IS NOT NULL`,
            values: [record.id],
          },
        ]
      : []),
    {
      text: `INSERT INTO ${place} (${all.map(([column]) => identifier(column)).join(", ")})
        VALUES (${all.map(() => "?").join(", ")})`,
      values: all.map(([, value]) => value),
    },
    ...slugs.flatMap((slug) => numberSlug(collection, slug, record)),
    touch(
      collection,
      { text: "e.id = ?", values: [record.id] },
      ["accountId", ...collection.fields.keys()],
      mine,
    ),
  ];
}

/** Makes a record out of its hold, or keeps the hold, and checks its place again. */
export function keepRecord(
  { collection, id, hold }: ChangeOf<"keep">,
  now: number,
): readonly Step[] {
  const { name, table, fields } = collection;
  const there: Condition = { text: "e.id = ? AND e.deleted_at IS NULL", values: [id] };
  return [
    {
      text: `UPDATE ${identifier(table)}
        SET deleted_at = NULL, held_until = ?, held_by = ?, created_at = ?, updated_at = ?
        WHERE id = ? AND held_until IS NOT NULL`,
      values: [hold?.until ?? null, hold?.by ?? null, now, now, id],
    },
    {
      refusal: new Refusal({
        code: "not_found",
        message: `${name} no longer has a place for this record.`,
        collection: name,
      }),
      text: `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${identifier(table)} e WHERE ${there.text})`,
      values: there.values,
    },
    touch(collection, there, ["accountId", ...fields.keys()]),
  ];
}

/** Adds -2, -3 and so on to a slug that Pakshi made, if another record has it. */
function numberSlug(collection: Collection, slug: StoredField, record: NewRecord): readonly Step[] {
  const wanted = record.generatedSlugs.get(slug.name);
  if (wanted === undefined) return [];
  const place = identifier(collection.table);
  const free = `(WITH RECURSIVE tries (n, slug) AS (SELECT 1, ?1
      UNION ALL SELECT n + 1, ?1 || '-' || (n + 1) FROM tries WHERE EXISTS
        (SELECT 1 FROM ${place} o WHERE ${valueOf(collection, slug.name, "o")} = tries.slug
          AND o.id <> ?2 AND o.deleted_at IS NULL))
    SELECT slug FROM tries ORDER BY n DESC LIMIT 1)`;
  return [
    {
      text: `UPDATE ${place} SET ${assignment(slug, free)} WHERE id = ?2`,
      values: [wanted, record.id],
    },
    {
      text: `UPDATE ${place} AS e SET folded = json_set(folded, ${literal(`$."${slug.key}"`)}, ? || substr(${valueOf(collection, slug.name, "e")}, length(?) + 1)) WHERE id = ?`,
      values: [foldText(wanted), wanted, record.id],
    },
  ];
}

export const createRecord = ({ collection, record, mine }: ChangeOf<"create">, now: number) =>
  insert(collection, record, mine, now);

export const updateRecord = (
  { collection, target, condition, edit }: ChangeOf<"update">,
  now: number,
): readonly Step[] => [
  ...mustExist(collection, targeted(target), condition),
  ...update(collection, target, edit, now),
];

const readId = rowsOf(Schema.Struct({ id: Schema.String }));

export const upsertRecord = Effect.fnUntraced(function* (
  { collection, target, keyFields, record, edit, given }: ChangeOf<"upsert">,
  now: number,
) {
  const { sql } = yield* Database;
  const { text, values } = targeted(target);
  const [found, other] = yield* readId(
    sql.unsafe(`SELECT e.id FROM ${identifier(collection.table)} e WHERE ${text} LIMIT 2`, values),
  );
  if (other) return yield* ambiguousKey(collection.name, keyFields);
  const run = yield* toPart;
  if (!found) {
    const steps = insert(collection, record, target.account, now);
    const files = yield* useFiles(collection, record.id, record.values);
    return yield* carryOut([...steps.map(run), ...files]);
  }
  const existing = { where: { text: "e.id = ?", values: [found.id] }, account: target.account };
  yield* refuseLostPrivate(collection, existing, given);
  const steps = update(collection, existing, edit, now);
  const files = yield* useFiles(collection, found.id, edit.values);
  yield* carryOut([...steps.map(run), ...files]);
});

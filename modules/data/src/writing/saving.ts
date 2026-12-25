import type { Json } from "@repo/definition";
import * as Predicate from "effect/Predicate";

import { valueOf } from "../conditions/sql.ts";
import type { Condition } from "../reading/scope.ts";
import { assignment, type Collection, type StoredField } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { Stored } from "../values/encode.ts";
import type { Edit, NewRecord, Target } from "./changes.ts";

export type Bound = string | number | null;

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
  for (const { key, place } of fields) {
    const value = values[key];
    if (value === undefined) continue;
    if (place === "column") columns.push([key, toColumn(value)]);
    else more.push([key, value]);
  }
  return { columns, more: more.length ? JSON.stringify(Object.fromEntries(more)) : null };
}

/** One statement of a batch. `values` belong to the question marks in `text`. */
export interface Step {
  readonly text: string;
  readonly values: readonly Bound[];
}

/** The records that a target means, as rows of `e`. Held ones are nobody's yet. */
export function targeted({ where, account }: Target): Condition {
  const own = account === null ? "" : " AND e.account_id = ?";
  return {
    text: `${where.text} AND e.deleted_at IS NULL AND e.held_until IS NULL${own}`,
    values: account === null ? where.values : [...where.values, account],
  };
}
/** Those that somebody is still paying for. */
export const held = ({ where }: Target): Condition => ({
  text: `${where.text} AND e.deleted_at IS NULL AND e.held_until IS NOT NULL`,
  values: where.values,
});

/** Those that were deleted. A hold that ran out looks the same, and was never a record. */
const deleted = ({ where }: Target): Condition => ({
  text: `${where.text} AND e.deleted_at IS NOT NULL AND e.held_until IS NULL`,
  values: where.values,
});

/** Lists what was saved, for the rules that look at it when the batch is done. */
const touch = (
  { name, table }: Collection,
  { text, values }: Condition,
  fields: readonly string[],
): Step => ({
  text: `INSERT INTO pakshi_touched (collection, id, change, fields)
    SELECT ${literal(name)}, e.id, 'saved', ? FROM ${identifier(table)} e WHERE ${text}`,
  values: [JSON.stringify(fields), ...values],
});

export function updateRecord(
  collection: Collection,
  target: Target,
  edit: Edit,
  now: number,
): readonly Step[] {
  if (!edit.fields.length) return [];
  const { text, values } = targeted(target);
  const { columns, more } = divide(collection.fields.values(), edit.values);
  const place = identifier(collection.table);
  const set = [
    "version = ?",
    "updated_at = ?",
    ...columns.map(([key]) => `${identifier(key)} = ?`),
    ...(more === null ? [] : ["more = json_patch(more, ?)"]),
  ];
  const bound = [
    edit.version,
    now,
    ...columns.map(([, value]) => value),
    ...(more === null ? [] : [more]),
  ];
  return [
    {
      text: `UPDATE ${place} AS e SET ${set.join(", ")} WHERE ${text}`,
      values: [...bound, ...values],
    },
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
    touch(collection, { text, values }, edit.fields),
  ];
}

/** Everything about it is checked again, because its place may be taken by now. */
export function bringBackRecord(
  collection: Collection,
  target: Target,
  version: string,
  now: number,
): readonly Step[] {
  const { text, values } = deleted(target);
  return [
    touch(collection, { text, values }, [...collection.fields.keys(), "accountId"]),
    {
      text: `UPDATE ${identifier(collection.table)} AS e
        SET deleted_at = NULL, version = ?, updated_at = ? WHERE ${text}`,
      values: [version, now, ...values],
    },
  ];
}

/** With `unless`, it only saves the record if there is no such record yet. */
export function insertRecord(
  collection: Collection,
  record: NewRecord,
  unless: Target | null,
  now: number,
): readonly Step[] {
  const { columns, more } = divide(collection.fields.values(), record.values);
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
    ...columns,
  ];
  const place = identifier(collection.table);
  const there = unless && targeted(unless);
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
        SELECT ${all.map(() => "?").join(", ")}
        ${there ? `WHERE NOT EXISTS (SELECT 1 FROM ${place} e WHERE ${there.text})` : ""}`,
      values: [...all.map(([, value]) => value), ...(there?.values ?? [])],
    },
    ...slugs.flatMap((slug) => numberSlug(collection, slug, record)),
    touch(collection, { text: "e.id = ?", values: [record.id] }, [
      ...collection.fields.keys(),
      "accountId",
    ]),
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
  ];
}

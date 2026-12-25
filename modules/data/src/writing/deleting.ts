import { holdsMany } from "@repo/fields";

import type { SiteCollections } from "../schema/collections.ts";
import {
  assignment,
  isContent,
  storedValue,
  type Collection,
  type StoredField,
} from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { ChangeOf } from "./changes.ts";
import { held, mustExist, targeted, type Step } from "./steps.ts";

/** A field that points at entries of a collection, and what happens to its entry when they go. */
export interface Pointer {
  readonly from: Collection;
  readonly field: StoredField;
  readonly to: string;
  readonly whenDeleted: "refuse" | "delete" | "clear";
}

export const pointersOf = (collections: SiteCollections): readonly Pointer[] =>
  [...collections.values()].flatMap((from) =>
    [...from.fields.values()].flatMap((field) =>
      field.field.kind === "reference"
        ? [{ from, field, to: field.field.to, whenDeleted: field.field.whenDeleted ?? "refuse" }]
        : [],
    ),
  );

const deletedOf = (name: string) =>
  `(SELECT id FROM pakshi_touched WHERE collection = ${literal(name)} AND change = 'deleted')`;

const isThere = ({ definition }: Collection, alias: string) =>
  isContent(definition) ? "1" : `${alias}.deleted_at IS NULL`;

/** Finds the entries of `from` that point at a deleted one. */
function pointing({ from, field, to }: Pointer) {
  const value = storedValue(field, "e");
  const found = holdsMany(field.field)
    ? `EXISTS (SELECT 1 FROM json_each(${value}) WHERE value IN ${deletedOf(to)})`
    : `${value} IN ${deletedOf(to)}`;
  return `${found} AND ${isThere(from, "e")}`;
}

/** Takes away what `pakshi_touched` lists as deleted in this collection. */
function remove({ name, table, definition }: Collection, now: number): readonly Step[] {
  const ids = deletedOf(name);
  if (!isContent(definition))
    return [
      {
        text: `UPDATE ${identifier(table)} SET deleted_at = ${now}
          WHERE id IN ${ids} AND deleted_at IS NULL`,
      },
    ];
  return [
    { text: `DELETE FROM ${identifier(table)} WHERE id IN ${ids}` },
    {
      text: `UPDATE pakshi_entries SET deleted_at = ${now}, publish_at = NULL
        WHERE collection = ${literal(name)} AND id IN ${ids} AND deleted_at IS NULL`,
    },
  ];
}

/** The entries of `from` that would go with those of `to` whose IDs are the JSON list in `?`. */
export function goesWith({ from, field }: Pointer) {
  const value = storedValue(field, "e");
  const ids = "(SELECT value FROM json_each(?))";
  const found = holdsMany(field.field)
    ? `EXISTS (SELECT 1 FROM json_each(${value}) one WHERE one.value IN ${ids})`
    : `${value} IN ${ids}`;
  return `SELECT e.id FROM ${identifier(from.table)} e WHERE ${found} AND ${isThere(from, "e")}`;
}

export function deleteRecords(
  { collection, target, condition, anyway }: ChangeOf<"delete">,
  now: number,
): readonly Step[] {
  const { name, table } = collection;
  const { text, values } = targeted(target);
  return [
    ...(anyway ? [] : mustExist(collection, target, condition)),
    {
      text: `INSERT INTO pakshi_touched (collection, id, change)
        SELECT ${literal(name)}, e.id, 'deleted' FROM ${identifier(table)} e WHERE ${text}`,
      values,
    },
    ...remove(collection, now),
  ];
}

/** Gives a held place back. */
export function releaseHold(
  { collection, target }: ChangeOf<"release">,
  now: number,
): readonly Step[] {
  const { text, values } = held(target);
  return [
    {
      text: `UPDATE ${identifier(collection.table)} AS e SET deleted_at = ? WHERE ${text}`,
      values: [now, ...values],
    },
  ];
}

/** Takes away the holds that ran out. No read has ever found them. */
export const expireHolds = ({ table }: Collection, now: number): Step => ({
  text: `UPDATE ${identifier(table)} SET deleted_at = held_until
    WHERE held_until <= ? AND deleted_at IS NULL`,
  values: [now],
});

/** Lists what goes with the deleted ones of the same collection, such as replies to a reply. */
function followOwn({ from, field, to }: Pointer): Step {
  const value = storedValue(field, "e");
  const isNext = holdsMany(field.field)
    ? `EXISTS (SELECT 1 FROM json_each(${value}) WHERE value = gone.id)`
    : `${value} = gone.id`;
  return {
    text: `INSERT INTO pakshi_touched (collection, id, change)
      WITH RECURSIVE gone (id) AS (
        SELECT id FROM ${deletedOf(to)}
        UNION SELECT e.id FROM gone CROSS JOIN ${identifier(from.table)} e
          WHERE ${isNext} AND ${isThere(from, "e")})
      SELECT ${literal(to)}, id, 'deleted' FROM gone WHERE id NOT IN ${deletedOf(to)}`,
  };
}

function clear(pointer: Pointer, now: number): Step {
  const { from, field, to } = pointer;
  const value = holdsMany(field.field)
    ? `(SELECT json_group_array(value) FROM json_each(${storedValue(field, "e")})
        WHERE value NOT IN ${deletedOf(to)})`
    : "NULL";
  const saved = isContent(from.definition)
    ? ""
    : `, version = lower(hex(randomblob(16))), updated_at = ${now}`;
  return {
    text: `UPDATE ${identifier(from.table)} AS e SET ${assignment(field, value)}${saved}
      WHERE ${pointing(pointer)}`,
  };
}

/**
 * Follows `whenDeleted` from the entries that a batch deletes. The definition's own check makes
 * sure that no two collections delete each other, so each one is visited once, after all that it
 * depends on.
 */
export function cascade(collections: SiteCollections, deleted: Iterable<string>, now: number) {
  const pointers = pointersOf(collections);
  const deleting = pointers.filter(({ whenDeleted }) => whenDeleted === "delete");
  const order: string[] = [];
  const visit = (name: string) => {
    if (order.includes(name)) return;
    for (const { from, to } of deleting) if (to === name && from.name !== name) visit(from.name);
    order.unshift(name);
  };
  for (const name of deleted) visit(name);

  const steps = order.flatMap((name): readonly Step[] => {
    const collection = collections.get(name);
    if (!collection) return [];
    const [own, others] = [true, false].map((isOwn) =>
      deleting.filter(({ from, to }) => from.name === name && (to === name) === isOwn),
    );
    return [
      ...(others ?? []).map((pointer): Step => ({
        text: `INSERT INTO pakshi_touched (collection, id, change)
            SELECT DISTINCT ${literal(name)}, e.id, 'deleted' FROM ${identifier(collection.table)} e
            WHERE ${pointing(pointer)}`,
      })),
      ...(own ?? []).map(followOwn),
      ...remove(collection, now),
      ...pointers
        .filter(({ whenDeleted, to }) => whenDeleted === "clear" && to === name)
        .map((pointer) => clear(pointer, now)),
    ];
  });
  const refusing = pointers.filter(
    ({ whenDeleted, to }) => whenDeleted === "refuse" && order.includes(to),
  );
  return {
    steps,
    /** What must not find anything, once the whole batch is done. */
    stillUsed: refusing.map((pointer) => ({
      pointer,
      text: `SELECT 1 FROM ${identifier(pointer.from.table)} e WHERE ${pointing(pointer)}`,
    })),
    names: order,
  };
}

/** Finds an entry that names a deleted one inside a list, where only "refuse" is allowed. */
export const usedInside = (from: Collection, to: string) =>
  `SELECT 1 FROM ${identifier(from.table)} e, json_tree(e.more) inside
    WHERE inside.atom IN ${deletedOf(to)} AND ${isThere(from, "e")}`;

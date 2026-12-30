import { isOptional } from "@repo/definition";
import { holdsMany } from "@repo/fields";
import { staffRefusal } from "@repo/module/runtime";

import type { LeftApproved, SiteCollections } from "../schema/collections.ts";
import {
  assignment,
  isContent,
  storedValue,
  type Collection,
  type StoredField,
} from "../schema/layout.ts";
import { withoutPlan } from "../schema/tables.ts";
import { identifier, literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { ChangeOf } from "./changes.ts";
import { isModerated, type Moderated, withdraw, withdrawApproved } from "./moderation.ts";
import { deletedOf, everSaved, held, isThere, mustExist, targeted, type Step } from "./steps.ts";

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

/** What the batch takes out for good. */
export const erasedOf = (name: string) =>
  `(SELECT id FROM pakshi_erased WHERE collection = ${literal(name)})`;

/** Finds the entries of `from` that point at one of these. */
function pointingAt({ field }: Pointer, ids: string) {
  const value = storedValue(field, "e");
  return holdsMany(field.field)
    ? `EXISTS (SELECT 1 FROM json_each(${value}) WHERE value IN ${ids})`
    : `${value} IN ${ids}`;
}
const pointing = (pointer: Pointer) =>
  `${pointingAt(pointer, deletedOf(pointer.to))} AND ${isThere(pointer.from, "e")}`;

/** A staff deletion authorizes one record. It cannot also authorize a change to a scoped dependent. */
function refuseCascade(pointer: Pointer, forever: boolean): Step {
  const where = forever ? pointingAt(pointer, erasedOf(pointer.to)) : pointing(pointer);
  return {
    refusal: staffRefusal("not_allowed", forStaff.said("onlySite"), { fields: ["id"] }),
    text: `SELECT 1 FROM ${identifier(pointer.from.table)} e WHERE ${where} LIMIT 1`,
  };
}

/** Takes away what `pakshi_touched` lists as deleted in this collection. */
function remove(collection: Collection, now: number, left: LeftApproved): readonly Step[] {
  const { name, table, definition } = collection;
  const approved = collection.approved?.table ?? left.get(name);
  const ids = deletedOf(name);
  if (!isContent(definition))
    return [
      {
        text: `UPDATE ${identifier(table)} SET deleted_at = ${now}
          WHERE id IN ${ids} AND deleted_at IS NULL`,
      },
      ...(approved === undefined ? [] : withdraw(name, approved, ids)),
    ];
  return [
    { text: `DELETE FROM ${identifier(table)} WHERE id IN ${ids}` },
    {
      text: `UPDATE pakshi_entries SET deleted_at = ${now}, ${withoutPlan}, review = NULL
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
  { collection, target, condition, mayBeGone, forever }: ChangeOf<"delete">,
  now: number,
  left: LeftApproved,
): readonly Step[] {
  const { name, table } = collection;
  const { text, values } = targeted(target);
  const found = forever ? everSaved(target) : { text, values };
  return [
    ...(mayBeGone ? [] : mustExist(collection, found, condition)),
    ...(forever
      ? [
          {
            text: `INSERT INTO pakshi_erased (collection, id)
              SELECT ${literal(name)}, e.id FROM ${identifier(table)} e WHERE ${found.text}
              ON CONFLICT DO NOTHING`,
            values: found.values,
          },
        ]
      : []),
    {
      text: `INSERT INTO pakshi_touched (collection, id, change)
        SELECT ${literal(name)}, e.id, 'deleted' FROM ${identifier(table)} e WHERE ${text}`,
      values,
    },
    ...remove(collection, now, left),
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

function clear(pointer: Pointer, now: number): readonly Step[] {
  const { from, field, to } = pointer;
  const remaining = isOptional(field.field)
    ? "nullif(json_group_array(value), '[]')"
    : "json_group_array(value)";
  const value = holdsMany(field.field)
    ? `(SELECT ${remaining} FROM json_each(${storedValue(field, "e")})
        WHERE value NOT IN ${deletedOf(to)})`
    : "NULL";
  const saved = isContent(from.definition)
    ? ""
    : `, version = lower(hex(randomblob(16))), updated_at = ${now}`;
  const table = identifier(from.table);
  const name = literal(from.name);
  return [
    {
      text: `INSERT INTO pakshi_touched (collection, id, change)
        SELECT ${name}, e.id, 'saved' FROM ${table} e WHERE ${pointing(pointer)}`,
    },
    {
      text: `UPDATE ${table} AS e SET ${assignment(field, value)}${saved}
        WHERE e.id IN (SELECT id FROM pakshi_touched WHERE collection = ${name} AND change = 'saved')
          AND ${pointing(pointer)}`,
    },
  ];
}

/** Without what it points at, nobody reads the approved version any more, and the latest one waits. */
const lose = ({ latest, ...pointer }: Pointer & { readonly latest: Moderated }, now: number) =>
  withdrawApproved(
    latest,
    `(SELECT e.id FROM ${identifier(pointer.from.table)} e WHERE ${pointing(pointer)})`,
    now,
  );

/**
 * Follows `whenDeleted` from the entries that a batch deletes. The definition's own check makes
 * sure that no two collections delete each other, so each one is visited once, after all that it
 * depends on.
 */
export function cascade(
  collections: SiteCollections,
  deleted: Iterable<string>,
  now: number,
  left: LeftApproved,
  forMember: boolean,
) {
  const all = pointersOf(collections);
  const blocked = (pointer: Pointer) =>
    forMember && pointer.from.staffScope && pointer.whenDeleted !== "refuse";
  const pointers = all.filter((pointer) => !blocked(pointer));
  const deleting = pointers.filter(({ whenDeleted }) => whenDeleted === "delete");
  const order: string[] = [];
  const visit = (name: string) => {
    if (order.includes(name)) return;
    for (const { from, to } of deleting) if (to === name && from.name !== name) visit(from.name);
    order.unshift(name);
  };
  for (const name of deleted) visit(name);

  // What is approved can still point at something else than the latest version does.
  const approved = pointers.flatMap(({ from, ...pointer }) =>
    isModerated(from) ? [{ ...pointer, from: from.approved, latest: from }] : [],
  );
  const clearing = pointers.filter(
    ({ whenDeleted, to }) => whenDeleted === "clear" && order.includes(to),
  );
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
      ...remove(collection, now, left),
      ...all
        .filter((pointer) => pointer.to === name && blocked(pointer))
        .map((pointer) => refuseCascade(pointer, false)),
      ...clearing.filter(({ to }) => to === name).flatMap((pointer) => clear(pointer, now)),
      ...approved
        .filter(({ to }) => to === name)
        .flatMap((pointer) =>
          pointer.whenDeleted === "clear" ? clear(pointer, now) : lose(pointer, now),
        ),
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
    cleared: new Set(clearing.map(({ from }) => from)),
    /** The collections in which something may say less now. `afterLosing` looks at them. */
    changed: new Set(approved.flatMap(({ to, latest }) => (order.includes(to) ? [latest] : []))),
  };
}

/**
 * Takes records out of the database, and with each one what `whenDeleted: "delete"` deletes with it
 * or deleted before. `names` is the order of `cascade`. What staff write stays for its 30 days.
 */
export function eraseRecords(
  collections: SiteCollections,
  names: readonly string[],
  forMember: boolean,
): readonly {
  readonly collection: Collection;
  readonly steps: readonly Step[];
  readonly last: Step;
}[] {
  const deleting = pointersOf(collections).filter(({ whenDeleted }) => whenDeleted === "delete");
  const pointers = deleting.filter(({ from }) => !forMember || !from.staffScope);
  return names.flatMap((name) => {
    const collection = collections.get(name);
    if (!collection || isContent(collection.definition)) return [];
    const table = identifier(collection.table);
    const own = pointers.filter(({ from, to }) => from.name === name && to === name);
    const others = pointers.filter(({ from, to }) => from.name === name && to !== name);
    const steps = [
      ...others.map((pointer): Step => ({
        text: `INSERT INTO pakshi_erased (collection, id)
            SELECT ${literal(name)}, e.id FROM ${table} e
            WHERE ${pointingAt(pointer, erasedOf(pointer.to))} ON CONFLICT DO NOTHING`,
      })),
      ...own.map((pointer): Step => ({
        text: `INSERT INTO pakshi_erased (collection, id)
            WITH RECURSIVE gone (id) AS (SELECT id FROM ${erasedOf(name)}
              UNION SELECT e.id FROM gone CROSS JOIN ${table} e
                WHERE ${pointingAt(pointer, "(gone.id)")})
            SELECT ${literal(name)}, id FROM gone WHERE true ON CONFLICT DO NOTHING`,
      })),
      ...deleting
        .filter(({ from, to }) => forMember && from.staffScope && to === name)
        .map((pointer) => refuseCascade(pointer, true)),
    ];
    return [
      { collection, steps, last: { text: `DELETE FROM ${table} WHERE id IN ${erasedOf(name)}` } },
    ];
  });
}

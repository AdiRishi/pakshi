import type { Json } from "@repo/definition/wire";
import type { Selection } from "@repo/module/contract";
import { type Many, inOrder, type ManyDone, mostChosen } from "@repo/module/host";
import { type Chosen, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";

/*
 * What somebody does to many at once, as a piece of work. It keeps what they chose when they began,
 * so nothing that comes later is touched, and what is done is marked together with the change
 * itself, so nothing is done twice.
 */

const Work = Schema.Struct({
  operation: Schema.String,
  /** What is done to each, without its ID. */
  input: Schema.fromJsonString(Schema.JsonObject),
});

/** A piece of work that this person has begun in the last day. */
export const findWork = Effect.fnUntraced(function* (id: string, staffId: string) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Work,
    execute: () =>
      sql`SELECT operation, input FROM staff_work WHERE id = ${id} AND staff_id = ${staffId}`,
  });
  return (yield* read())[0];
});

interface Beginning {
  readonly id: string;
  readonly staffId: string;
  readonly operation: string;
  readonly input: Json;
  readonly selection: Selection;
  readonly chosen: Chosen;
}

const isOther = (before: number, now: number) =>
  staffRefusal(
    "condition",
    now > before
      ? forStaff.said("many.more", { count: now - before })
      : forStaff.said("many.fewer", { count: before - now }),
  );

/** Writes down what somebody chose, with the version that each has now. */
export const beginWork = Effect.fnUntraced(function* (beginning: Beginning) {
  const { id, staffId, operation, input, selection, chosen } = beginning;
  const { sql, batch } = yield* Database;
  const { from, where, order, version = "NULL" } = chosen;
  const found = sql.unsafe<object>(
    `SELECT ${chosen.id} AS id, ${version} AS version FROM ${from} WHERE ${where.text}`,
    where.values,
  );
  const now = yield* Clock.currentTimeMillis;
  const text = JSON.stringify(input);

  if ("ids" in selection) {
    const ids = [...new Set(selection.ids)];
    if (ids.length > mostChosen) return yield* tooMany();
    const theirs = JSON.stringify(ids);
    yield* batch([
      sql`INSERT INTO staff_work (id, staff_id, operation, input, began_at)
        VALUES (${id}, ${staffId}, ${operation}, ${text}, ${now})`,
      sql`INSERT INTO staff_work_items (work_id, thing_id, version, is_listed)
        SELECT ${id}, one.value, listed.version, listed.id IS NOT NULL
        FROM json_each(${theirs}) one LEFT JOIN (${found}
          AND ${sql.literal(chosen.id)} IN (SELECT value FROM json_each(${theirs}))) listed
          ON listed.id = one.value
        ORDER BY one.key`,
    ]);
    return;
  }

  const { total, except } = selection;
  if (total - except.length > mostChosen) return yield* tooMany();
  const [[counted]] = yield* batch([
    sql<{ readonly now: number }>`SELECT count(*) AS now FROM (${found})`,
    sql`INSERT INTO staff_work (id, staff_id, operation, input, began_at)
      SELECT ${id}, ${staffId}, ${operation}, ${text}, ${now}
      WHERE (SELECT count(*) FROM (${found})) = ${total}`,
    sql`INSERT INTO staff_work_items (work_id, thing_id, version, is_listed)
      SELECT ${id}, listed.id, listed.version, 1
      FROM (${found} ORDER BY ${sql.literal(inOrder(order))}) listed
      WHERE listed.id NOT IN (SELECT value FROM json_each(${JSON.stringify(except)}))
        AND EXISTS (SELECT 1 FROM staff_work WHERE id = ${id})`,
  ]);
  const there = counted?.now ?? 0;
  if (there !== total) return yield* isOther(total, there);
});

const tooMany = () => staffRefusal("too_many", forStaff.said("many.tooMany", { most: mostChosen }));

const Item = Schema.Struct({
  number: Schema.Int,
  thing_id: Schema.String,
  version: Schema.NullOr(Schema.String),
  is_listed: Schema.BooleanFromBit,
});
export type Item = typeof Item.Type;

/** The next few that nothing was done to yet. */
export const nextItems = Effect.fnUntraced(function* (id: string, most: number) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Item,
    execute: () => sql`SELECT number, thing_id, version, is_listed FROM staff_work_items
      WHERE work_id = ${id} AND state = 'waiting' ORDER BY number LIMIT ${most}`,
  });
  return yield* read();
});

/** What the operation gets for one of them. */
export const inputFor = (
  { thing_id, version }: Item,
  input: { readonly [name: string]: Json },
  many: Many,
) => ({
  ...input,
  [many.takes ?? "id"]: thing_id,
  ...(many.version && { [many.version]: version }),
});

/**
 * The statements that mark one as done, for the batch of the change itself. If another request was
 * faster, they undo it. `by` is this request.
 */
export const markDone = Effect.fnUntraced(function* ({ number }: Item, by: string) {
  const { sql, guard } = yield* Database;
  return [
    guard(
      "staff_work.once",
      sql`SELECT 1 FROM staff_work_items WHERE number = ${number} AND state <> 'waiting'`,
    ),
    sql<object>`UPDATE staff_work_items SET state = 'done', done_by = ${by} WHERE number = ${number}`,
  ];
});

/** Marks one that stayed as it was, or that failed halfway in this request. */
export const markRefused = Effect.fnUntraced(function* (
  { number }: Item,
  { by, name, message }: { by: string; name: string | null; message: string },
) {
  const { sql } = yield* Database;
  yield* sql`UPDATE staff_work_items SET state = 'refused', name = ${name}, message = ${message}
    WHERE number = ${number} AND (state = 'waiting' OR done_by = ${by})`;
});

const Count = Schema.Struct({ done: Schema.Int, left: Schema.Int });
const Refused = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  message: Schema.String,
});

export const progressOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const count = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Count,
    execute: () => sql`SELECT count(*) FILTER (WHERE state = 'done') AS done,
      count(*) FILTER (WHERE state = 'waiting') AS left FROM staff_work_items WHERE work_id = ${id}`,
  });
  const readRefused = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Refused,
    execute: () => sql`SELECT thing_id AS id, name, message FROM staff_work_items
      WHERE work_id = ${id} AND state = 'refused' ORDER BY number`,
  });
  const { done, left } = yield* Effect.orDie(count());
  return { done, left, refused: left ? [] : yield* readRefused() } satisfies ManyDone;
});

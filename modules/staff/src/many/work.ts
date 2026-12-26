import type { Json } from "@repo/definition/wire";
import type { Selection } from "@repo/module/contract";
import { type Many, doneOnce, inOrder, type ManyDone, mostChosen } from "@repo/module/host";
import { type Chosen, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { Member } from "../team/member.ts";
import { forStaff } from "../texts/staff/index.ts";

/*
 * What somebody does to many at once, as a piece of work. It keeps what they chose when they began,
 * so nothing that comes later is touched, and what is done is marked together with the change
 * itself, so nothing is done twice.
 */

/** 5,000 are 250 requests. */
const codeLasts = 10 * 60_000;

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

/**
 * Writes down what somebody chose, with the version that each has now. If another request with the
 * same ID was faster, that one has done it.
 */
export const beginWork = (beginning: Beginning) =>
  Effect.catchTag(inOneGo(write(beginning)), "RuleBroken", (broken) =>
    broken.kind === "unique" ? Effect.void : Effect.die(broken),
  );

const inOneGo = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Database, ({ transaction }) => transaction(work));

const write = Effect.fnUntraced(function* (beginning: Beginning) {
  const { id, staffId, operation, input, selection, chosen } = beginning;
  const { sql, batch } = yield* Database;
  const { from, where, order, version = "NULL", addedAt, changedAt = "0" } = chosen;
  const found = sql.unsafe<object>(
    `SELECT ${chosen.id} AS id, ${version} AS version, ${addedAt} AS added_at,
      ${changedAt} AS changed_at FROM ${from} WHERE ${where.text}`,
    where.values,
  );
  const now = yield* Clock.currentTimeMillis;
  const begin = sql`INSERT INTO staff_work (id, staff_id, operation, input, began_at)
    VALUES (${id}, ${staffId}, ${operation}, ${JSON.stringify(input)}, ${now})`;

  if ("ids" in selection) {
    const ids = [...new Set(selection.ids)];
    if (ids.length > mostChosen) return yield* tooMany();
    const theirs = JSON.stringify(ids);
    yield* batch([
      begin,
      sql`INSERT INTO staff_work_items (work_id, thing_id, version, is_listed)
        SELECT ${id}, one.value, listed.version, listed.id IS NOT NULL
        FROM json_each(${theirs}) one LEFT JOIN (${found}
          AND ${sql.literal(chosen.id)} IN (SELECT value FROM json_each(${theirs}))) listed
          ON listed.id = one.value
        ORDER BY one.key`,
    ]);
    return;
  }

  if ("doneBy" in selection) {
    yield* batch([
      begin,
      sql`INSERT INTO staff_work_items (work_id, thing_id, version, is_listed)
        SELECT ${id}, i.thing_id, listed.version, listed.id IS NOT NULL
        FROM staff_work w JOIN staff_work_items i ON i.work_id = w.id AND i.state = 'done'
          LEFT JOIN (${found}) listed ON listed.id = i.thing_id
        WHERE w.id = ${selection.doneBy} AND w.staff_id = ${staffId} ORDER BY i.number`,
    ]);
    return;
  }

  const { total, readAt, except } = selection;
  // Whoever leaves out something that the list doesn't have leaves out nothing.
  const isLeftOut = isOneOf(sql, "id", except);
  yield* batch([begin]);
  const isNew = sql`added_at > ${readAt}`;
  const [counted] = yield* readCounts(sql`SELECT count(*) FILTER (WHERE NOT ${isNew}) AS now,
    count(*) FILTER (WHERE ${isNew}) AS added,
    count(*) FILTER (WHERE NOT ${isNew} AND ${isLeftOut}) AS left_out FROM (${found})`);
  const { now: there, added, left_out } = counted ?? { now: 0, added: 0, left_out: 0 };
  if (there !== total) return yield* isOther(total, there);
  if (there - left_out > mostChosen) return yield* tooMany();
  // The version of one that somebody has changed since fits nothing, so the operation refuses it.
  yield* sql`INSERT INTO staff_work_items (work_id, thing_id, version, is_listed)
    SELECT ${id}, id, iif(changed_at > ${readAt}, '', version), 1
    FROM (${found} ORDER BY ${sql.literal(inOrder(order))})
    WHERE NOT ${isNew} AND NOT ${isLeftOut}`;
  if (added) yield* sql`UPDATE staff_work SET added = ${added} WHERE id = ${id}`;
});

const readCounts = rowsOf(
  Schema.Struct({ now: Schema.Int, added: Schema.Int, left_out: Schema.Int }),
);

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
      doneOnce,
      sql`SELECT 1 FROM staff_work_items WHERE number = ${number} AND state <> 'waiting'`,
    ),
    sql<object>`UPDATE staff_work_items SET state = 'done', done_by = ${by} WHERE number = ${number}`,
  ];
});

/**
 * Marks one that stayed as it was, or that failed halfway in this request. It says whether it was for
 * this request to say so, and not for a faster one.
 */
export const markRefused = Effect.fnUntraced(function* (
  { number }: Item,
  {
    by,
    message,
    isHalfway = false,
  }: { readonly by: string; readonly message: string; readonly isHalfway?: boolean },
) {
  const { sql } = yield* Database;
  const marked = yield* sql`UPDATE staff_work_items SET state = 'refused', message = ${message},
      is_halfway = ${Number(isHalfway)}
    WHERE number = ${number} AND (state = 'waiting' OR done_by = ${by}) RETURNING number`;
  return marked.length > 0;
});
export const nameRefused = Effect.fnUntraced(function* ({ number }: Item, name: string) {
  const { sql } = yield* Database;
  yield* sql`UPDATE staff_work_items SET name = ${name} WHERE number = ${number}`;
});

/** Remembers that a code was right, for the rest of this work, on this browser, for a while. */
export const rememberCode = Effect.fnUntraced(function* (
  id: string,
  { id: staffId, session }: Member["Service"],
) {
  const { sql } = yield* Database;
  yield* sql`UPDATE staff_work
    SET code_session = ${session}, code_until = ${(yield* Clock.currentTimeMillis) + codeLasts}
    WHERE id = ${id} AND staff_id = ${staffId}`;
});
export const hadCode = Effect.fnUntraced(function* (
  id: string,
  { id: staffId, session }: Member["Service"],
) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM staff_work WHERE id = ${id} AND staff_id = ${staffId}
    AND code_session = ${session} AND code_until > ${yield* Clock.currentTimeMillis}`;
  return found.length > 0;
});

const Count = Schema.Struct({ done: Schema.Int, left: Schema.Int, added: Schema.Int });
const Refused = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  message: Schema.String,
  is_halfway: Schema.BooleanFromBit,
});

export const progressOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const count = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Count,
    execute: () => sql`SELECT count(*) FILTER (WHERE state = 'done') AS done,
      count(*) FILTER (WHERE state = 'waiting') AS left,
      (SELECT coalesce(max(added), 0) FROM staff_work WHERE id = ${id}) AS added
      FROM staff_work_items WHERE work_id = ${id}`,
  });
  const readRefused = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Refused,
    execute: () => sql`SELECT thing_id AS id, name, message, is_halfway FROM staff_work_items
      WHERE work_id = ${id} AND state = 'refused' ORDER BY number`,
  });
  const { left, ...counted } = yield* Effect.orDie(count());
  const refused = left ? [] : yield* readRefused();
  return {
    ...counted,
    left,
    refused: refused.map(({ is_halfway: isHalfway, ...one }) => ({ ...one, isHalfway })),
  } satisfies ManyDone;
});

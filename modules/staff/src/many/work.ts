import type { Json } from "@repo/definition/wire";
import type { Selection } from "@repo/module/contract";
import {
  type Many,
  digestOf,
  doneOnce,
  inOrder,
  type ManyDone,
  mostChosen,
  readSeen,
  rowKey,
} from "@repo/module/host";
import {
  type Chosen,
  Database,
  isOneOf,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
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
      sql`SELECT operation, input FROM pakshi_work WHERE id = ${id} AND staff_id = ${staffId}`,
  });
  return (yield* read())[0];
});

interface Beginning {
  readonly id: string;
  readonly staffId: string;
  readonly operation: string;
  readonly input: Schema.JsonObject;
  readonly selection: Selection;
  readonly chosen: Chosen;
  readonly many: Many;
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
export const beginWork = Effect.fnUntraced(function* (beginning: Beginning) {
  const { id, staffId, operation, input, selection, chosen, many } = beginning;
  const { sql } = yield* Database;
  const { from, where, order, addedAt } = chosen;
  const eligible = chosen.eligible?.(operation, input);
  const { version = "NULL", changedAt = "0" } = (many.reads && chosen.reads) || chosen;
  const found = sql.unsafe<object>(
    `SELECT ${chosen.id} AS id, ${rowKey(order)} AS key, ${version} AS version, ${addedAt} AS added_at,
      ${changedAt} AS changed_at, ${eligible?.text ?? "1"} AS eligible FROM ${from} WHERE ${where.text}`,
    [...(eligible?.values ?? []), ...where.values],
  );
  const now = yield* Clock.currentTimeMillis;
  const [begun] = yield* sql`INSERT INTO pakshi_work (id, staff_id, operation, input, began_at)
    VALUES (${id}, ${staffId}, ${operation}, ${JSON.stringify(input)}, ${now})
    ON CONFLICT DO NOTHING RETURNING id`;
  if (!begun) return;

  if ("ids" in selection) {
    const ids = [...new Set(selection.ids)];
    if (ids.length > mostChosen) return yield* tooMany();
    const theirs = JSON.stringify(ids);
    // Nobody has read what was written since, so its version fits nothing.
    const readAt = selection.seen === undefined ? 0 : readSeen(selection.seen).readAt;
    const isUnread = many.reads ? sql`listed.changed_at > ${readAt}` : sql`0`;
    yield* sql`INSERT INTO pakshi_work_items (work_id, thing_id, version, is_listed)
      SELECT ${id}, one.value, iif(${isUnread}, '', listed.version), coalesce(listed.eligible, 0)
      FROM json_each(${theirs}) one LEFT JOIN (${found}
        AND ${sql.literal(chosen.id)} IN (SELECT value FROM json_each(${theirs}))) listed
        ON listed.id = one.value
      ORDER BY one.key`;
    return;
  }

  if ("doneBy" in selection) {
    // Nobody has read these in a list, so an operation that needs that refuses them.
    const theirs = many.reads ? sql`''` : sql`listed.version`;
    yield* sql`INSERT INTO pakshi_work_items (work_id, thing_id, version, is_listed)
      SELECT ${id}, i.thing_id, ${theirs}, coalesce(listed.eligible, 0)
      FROM pakshi_work w JOIN pakshi_work_items i ON i.work_id = w.id AND i.state = 'done'
        LEFT JOIN (${found}) listed ON listed.id = i.thing_id
      WHERE w.id = ${selection.doneBy} AND w.staff_id = ${staffId}
        AND (w.input ->> 'collection') IS (${JSON.stringify(input)} ->> 'collection') ORDER BY i.number`;
    return;
  }

  const { total, except } = selection;
  const { readAt, digest } = readSeen(selection.seen);
  // Whoever leaves out something that the list doesn't have leaves out nothing.
  const isLeftOut = isOneOf(sql, "id", except);
  const isNew = sql`added_at > ${readAt}`;
  const [counted] = yield* readCounts(sql`SELECT count(*) FILTER (WHERE NOT ${isNew}) AS now,
    count(*) FILTER (WHERE ${isNew}) AS added FROM (${found})`);
  const { now: there, added } = counted ?? { now: 0, added: 0 };
  if (there !== total) return yield* isOther(total, there);
  if (there > mostChosen) return yield* tooMany();
  const keys = yield* readKeys(sql`SELECT key FROM (${found}) WHERE NOT ${isNew}`);
  if ((yield* digestOf(keys.map(({ key }) => key))) !== digest)
    return yield* staffRefusal("condition", forStaff.said("many.other"));
  // The version of one that somebody has changed since fits nothing, so the operation refuses it.
  yield* sql`INSERT INTO pakshi_work_items (work_id, thing_id, version, is_listed)
    SELECT ${id}, id, iif(changed_at > ${readAt}, '', version), eligible
    FROM (${found} ORDER BY ${sql.literal(inOrder(order))})
    WHERE NOT ${isNew} AND NOT ${isLeftOut}`;
  if (added) yield* sql`UPDATE pakshi_work SET added = ${added} WHERE id = ${id}`;
}, transaction);

const readCounts = rowsOf(Schema.Struct({ now: Schema.Int, added: Schema.Int }));

const readKeys = rowsOf(Schema.Struct({ key: Schema.String }));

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
    execute: () => sql`SELECT number, thing_id, version, is_listed FROM pakshi_work_items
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
      sql`SELECT 1 FROM pakshi_work_items WHERE number = ${number} AND state <> 'waiting'`,
    ),
    sql<object>`UPDATE pakshi_work_items SET state = 'done', done_by = ${by} WHERE number = ${number}`,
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
  const marked = yield* sql`UPDATE pakshi_work_items SET state = 'refused', message = ${message},
      is_halfway = ${Number(isHalfway)}
    WHERE number = ${number} AND (state = 'waiting' OR done_by = ${by}) RETURNING number`;
  return marked.length > 0;
});
export const nameRefused = Effect.fnUntraced(function* ({ number }: Item, name: string) {
  const { sql } = yield* Database;
  yield* sql`UPDATE pakshi_work_items SET name = ${name} WHERE number = ${number}`;
});

/** Remembers that a code was right, for the rest of this work, on this browser, for a while. */
export const rememberCode = Effect.fnUntraced(function* (
  id: string,
  { id: staffId, session }: Member["Service"],
) {
  const { sql } = yield* Database;
  yield* sql`UPDATE pakshi_work
    SET code_session = ${session}, code_until = ${(yield* Clock.currentTimeMillis) + codeLasts}
    WHERE id = ${id} AND staff_id = ${staffId}`;
});
export const hadCode = Effect.fnUntraced(function* (
  id: string,
  { id: staffId, session }: Member["Service"],
) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM pakshi_work WHERE id = ${id} AND staff_id = ${staffId}
    AND code_session = ${session} AND code_until > ${yield* Clock.currentTimeMillis}`;
  return found.length > 0;
});

const Count = Schema.Struct({ done: Schema.Int, left: Schema.Int, added: Schema.Int });
const Refused = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  /** `null` if somebody erased it since. */
  message: Schema.NullOr(Schema.String),
  is_halfway: Schema.BooleanFromBit,
});

export const progressOf = Effect.fnUntraced(function* (id: string, forgotten: string) {
  const { sql } = yield* Database;
  const count = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Count,
    execute: () => sql`SELECT count(*) FILTER (WHERE state = 'done') AS done,
      count(*) FILTER (WHERE state = 'waiting') AS left,
      (SELECT coalesce(max(added), 0) FROM pakshi_work WHERE id = ${id}) AS added
      FROM pakshi_work_items WHERE work_id = ${id}`,
  });
  const readRefused = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Refused,
    execute: () => sql`SELECT thing_id AS id, name, message, is_halfway FROM pakshi_work_items
      WHERE work_id = ${id} AND state = 'refused' ORDER BY number`,
  });
  const { left, ...counted } = yield* Effect.orDie(count());
  const refused = left ? [] : yield* readRefused();
  return {
    ...counted,
    left,
    refused: refused.map(({ is_halfway: isHalfway, message, ...one }) => ({
      ...one,
      message: message ?? forgotten,
      isHalfway,
    })),
  } satisfies ManyDone;
});

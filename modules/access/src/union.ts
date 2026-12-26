import { Accounts } from "@repo/accounts";
import { ownerOf } from "@repo/definition/wire";
import { job } from "@repo/module/contract";
import { Database, Events, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { Ending } from "./access.ts";
import { all, type Item } from "./opens.ts";
import { everyGrant } from "./shared.ts";

/** Compares what the site has heard about an account with what the account may open now. */
export const compareJob = job("access.compare", { accountId: Schema.String });
/** The same for each account for which something ran out. */
export const compareExpiredJob = job("access.compare_expired", {});

/** A grant that is open at a time. It belongs into every query, so it is here once. */
export const openAt = (sql: Database["Service"]["sql"], now: number) =>
  sql`(access_grants.closes_at IS NULL OR access_grants.closes_at > ${now})`;

const Row = Schema.Struct({
  collection: Schema.String,
  entry: Schema.String,
  is_open: Schema.BooleanFromBit,
  is_told: Schema.BooleanFromBit,
  closes_at: Schema.NullOr(Schema.Int),
  holds_until: Schema.NullOr(Schema.Int),
});

/** Why it closed: the reason that was the last to end. */
const Closed = Schema.Struct({
  closes_because: Schema.Literals([
    "refunded",
    "not_renewed",
    "payment_failed",
    "removed",
    "expired",
  ]),
});

const atATime = 500;
const aMinute = 60_000;
const readHeld = rowsOf(Schema.Struct({ collection: Schema.String, entry: Schema.String }));
const readMoment = rowsOf(Schema.Struct({ at: Schema.NullOr(Schema.Int) }));

/** Looks at the same account again at the moment when the next thing ends. */
const planNext = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const [next] = yield* readMoment(sql`SELECT min(holds_until) AS at FROM access_told
    WHERE account_id = ${accountId}`);
  if (next?.at == null) return;
  const timing = { key: `${accountId}:next`, at: new Date(next.at) };
  yield* yield* (yield* Jobs).save(compareJob, { accountId }, timing);
});

/**
 * Sends `access.started` and `access.ended` for one account. Each event is saved together
 * with what remembers it, and nobody gives or ends anything in between. So the site hears of every
 * change once, whether a payment, a colleague or the clock made it, and hears nothing if one reason
 * takes over from another, or if a family opens the same.
 */
export const compare = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const events = yield* Events;
  const now = yield* Clock.currentTimeMillis;
  const isOpen = openAt(sql, now);

  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT collection, entry, max(is_open) AS is_open, max(is_told) AS is_told,
        CASE WHEN max(is_open AND closes_at IS NULL) THEN NULL
          ELSE max(iif(is_open, closes_at, NULL)) END AS closes_at,
        max(holds_until) AS holds_until
      FROM (
        SELECT collection, entry, 1 AS is_open, 0 AS is_told, closes_at, NULL AS holds_until
        FROM access_grants WHERE account_id = ${accountId} AND ${isOpen}
        UNION ALL
        SELECT collection, entry, 0, 1, NULL, holds_until
        FROM access_told WHERE account_id = ${accountId})
      GROUP BY collection, entry`,
  });
  const rows = yield* read();
  const held = yield* readHeld(sql`SELECT collection, entry FROM ${yield* everyGrant}
    WHERE account_id = ${accountId} AND through IS NOT NULL AND ${isOpen}`);
  /** A record that they belong to opens it as well, so for them nothing changes. */
  const isHeld = (row: Item) =>
    held.some(
      ({ collection, entry }) =>
        collection === row.collection && (entry === row.entry || entry === all),
    );
  const covers = (row: typeof Row.Type, which: "is_open" | "is_told") =>
    row.entry !== all &&
    rows.some(
      (other) => other.collection === row.collection && other.entry === all && other[which],
    );
  if (rows.every((row) => row.is_open && row.is_told && row.closes_at === row.holds_until)) return;

  const [account] = (yield* (yield* Accounts).describe([accountId])).values();
  if (!account) return;

  const itemOf = ({ collection, entry }: Item) =>
    sql`account_id = ${accountId} AND collection = ${collection} AND entry = ${entry}`;
  const payload = (row: Item) => ({
    account,
    collection: row.collection,
    entryId: row.entry,
  });

  const start = Effect.fnUntraced(function* (row: typeof Row.Type) {
    yield* sql`INSERT INTO access_told (account_id, collection, entry, holds_until)
      VALUES (${accountId}, ${row.collection}, ${row.entry}, ${row.closes_at})`;
    if (covers(row, "is_told") || isHeld(row)) return;
    yield* Effect.all(
      yield* events.save("access.started", payload(row), ownerOf(row.collection).extension),
    );
  });

  const findEnding = SqlSchema.findOneOption({
    Request: Schema.Struct({ collection: Schema.String, entry: Schema.String }),
    Result: Closed,
    execute: (item) => sql`SELECT closes_because FROM access_grants
      WHERE ${itemOf(item)} AND closes_at <= ${now} ORDER BY closes_at DESC LIMIT 1`,
  });
  const end = Effect.fnUntraced(function* (row: typeof Row.Type) {
    yield* sql`DELETE FROM access_told WHERE ${itemOf(row)}`;
    if (covers(row, "is_open") || isHeld(row)) return;
    const reason: Ending = Option.match(yield* findEnding(row), {
      onNone: () => "removed",
      onSome: ({ closes_because }) => closes_because,
    });
    yield* Effect.all(
      yield* events.save(
        "access.ended",
        { ...payload(row), reason },
        ownerOf(row.collection).extension,
      ),
    );
  });

  for (const row of rows) {
    if (row.is_open && row.is_told)
      yield* sql`UPDATE access_told SET holds_until = ${row.closes_at} WHERE ${itemOf(row)}`;
    else yield* row.is_open ? start(row) : end(row);
  }
  yield* planNext(accountId);
}, transaction);

const readDue = rowsOf(Schema.Struct({ account_id: Schema.String }));

/** Starts a comparison for each account for which something ran out since the site last heard. */
export const compareExpired = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { save, send } = yield* Jobs;
  const now = yield* Clock.currentTimeMillis;
  const due = yield* readDue(sql`SELECT DISTINCT account_id FROM access_told
    WHERE holds_until <= ${now} LIMIT ${atATime}`);
  yield* Effect.forEach(due, ({ account_id }) => send(compareJob, { accountId: account_id }), {
    discard: true,
    concurrency: 6,
  });
  if (due.length === atATime)
    yield* yield* save(compareExpiredJob, {}, { key: "next", at: new Date(now + aMinute) });
});

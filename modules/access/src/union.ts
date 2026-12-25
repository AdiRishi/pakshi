import { Accounts } from "@repo/accounts";
import { ownerOf } from "@repo/definition/wire";
import { job } from "@repo/module/contract";
import { Database, Events, Jobs, type RuleBroken } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { Ending } from "./access.ts";
import { all, type Item } from "./opens.ts";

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

/** The rest waits for the next time, a few minutes later. */
const atATime = 500;

const changedMeanwhile = "access changed";
/** Another run has told the site already, or a new grant makes this out of date. */
const wasFaster = (broken: RuleBroken) =>
  broken.rule === changedMeanwhile || broken.rule.startsWith("access_told.")
    ? Effect.void
    : Effect.die(broken);

/**
 * Sends `access.started` and `access.ended` for one account. Each event is saved in the batch that
 * remembers it, and that batch only goes through while it is still true. So the site hears of every
 * change once, whether a payment, a colleague or the clock made it, and hears nothing if one reason
 * takes over from another.
 */
export const compare = Effect.fnUntraced(function* (accountId: string) {
  const { sql, batch, guard } = yield* Database;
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
  const openGrant = (item: Item) =>
    sql`SELECT 1 FROM access_grants WHERE ${itemOf(item)} AND ${isOpen}`;
  const payload = (row: Item) => ({
    account,
    collection: row.collection,
    entryId: row.entry,
  });

  const start = Effect.fnUntraced(function* (row: typeof Row.Type) {
    const known = covers(row, "is_told");
    yield* batch([
      guard(changedMeanwhile, sql`SELECT 1 WHERE NOT EXISTS (${openGrant(row)})`),
      sql`INSERT INTO access_told (account_id, collection, entry, holds_until)
        VALUES (${accountId}, ${row.collection}, ${row.entry}, ${row.closes_at})`,
      ...(known
        ? []
        : yield* events.save("access.started", payload(row), ownerOf(row.collection).extension)),
    ]);
  });

  const findEnding = SqlSchema.findOneOption({
    Request: Schema.Struct({ collection: Schema.String, entry: Schema.String }),
    Result: Closed,
    execute: (item) => sql`SELECT closes_because FROM access_grants
      WHERE ${itemOf(item)} AND closes_at <= ${now} ORDER BY closes_at DESC LIMIT 1`,
  });
  const end = Effect.fnUntraced(function* (row: typeof Row.Type) {
    const known = covers(row, "is_open");
    const reason: Ending = Option.match(yield* findEnding(row), {
      onNone: () => "removed",
      onSome: ({ closes_because }) => closes_because,
    });
    yield* batch([
      guard(
        changedMeanwhile,
        sql`SELECT 1 WHERE EXISTS (${openGrant(row)})
          OR NOT EXISTS (SELECT 1 FROM access_told WHERE ${itemOf(row)})`,
      ),
      sql`DELETE FROM access_told WHERE ${itemOf(row)}`,
      ...(known
        ? []
        : yield* events.save(
            "access.ended",
            { ...payload(row), reason },
            ownerOf(row.collection).extension,
          )),
    ]);
  });

  for (const row of rows) {
    if (row.is_open && row.is_told)
      yield* sql`UPDATE access_told SET holds_until = ${row.closes_at} WHERE ${itemOf(row)}`;
    else
      yield* (row.is_open ? start(row) : end(row)).pipe(Effect.catchTag("RuleBroken", wasFaster));
  }
});

/** Starts a comparison for each account for which something ran out since the site last heard. */
export const compareExpired = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { send } = yield* Jobs;
  const now = yield* Clock.currentTimeMillis;
  const due = yield* sql<{ account_id: string }>`SELECT DISTINCT account_id FROM access_told
    WHERE holds_until <= ${now} LIMIT ${atATime}`;
  yield* Effect.forEach(due, ({ account_id }) => send(compareJob, { accountId: account_id }), {
    discard: true,
    concurrency: 6,
  });
});

import { Accounts } from "@repo/accounts";
import { ownerOf } from "@repo/definition/wire";
import { job } from "@repo/module/contract";
import { Database, Events, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Ending } from "./access.ts";
import { compareJob, indexMemberships } from "./members.ts";
import { all, type Item } from "./opens.ts";
import { everyGrant } from "./shared.ts";

export const compareExpiredJob = job("access.compare_expired", {});

/** A grant that is open at a time. It belongs into every query, so it is here once. */
export const openAt = (sql: Database["Service"]["sql"], now: number) =>
  sql`(access_grants.closes_at IS NULL OR access_grants.closes_at > ${now})`;

const readChanges = rowsOf(
  Schema.Struct({
    collection: Schema.String,
    entry: Schema.String,
    is_open: Schema.BooleanFromBit,
    is_told: Schema.BooleanFromBit,
    closes_at: Schema.NullOr(Schema.Int),
    holds_until: Schema.NullOr(Schema.Int),
    has_direct: Schema.BooleanFromBit,
    had_direct: Schema.BooleanFromBit,
  }),
);

const readEnding = rowsOf(
  Schema.Struct({
    closes_because: Schema.Literals([
      "refunded",
      "not_renewed",
      "payment_failed",
      "removed",
      "expired",
    ]),
  }),
);

const atATime = 500;
const aMinute = 60_000;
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

export const compare = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const events = yield* Events;
  const now = yield* Clock.currentTimeMillis;
  yield* indexMemberships(accountId);
  const grants = yield* everyGrant;
  const rows = yield* readChanges(sql`WITH current AS (
      SELECT collection, entry, max(through IS NULL) AS has_direct,
        CASE WHEN count(closes_at) = count(*) THEN max(closes_at) END AS closes_at
      FROM ${grants}
      WHERE account_id = ${accountId} AND ${openAt(sql, now)}
      GROUP BY collection, entry
    ), told AS (
      SELECT collection, entry, has_direct, holds_until FROM access_told WHERE account_id = ${accountId}
    )
    SELECT collection, entry, current.collection IS NOT NULL AS is_open,
      told.collection IS NOT NULL AS is_told, closes_at, holds_until,
      coalesce(current.has_direct, 0) AS has_direct, coalesce(told.has_direct, 0) AS had_direct
    FROM current FULL JOIN told USING (collection, entry)`);
  const changes = rows.filter(
    (row) =>
      !row.is_open ||
      !row.is_told ||
      row.closes_at !== row.holds_until ||
      row.has_direct !== row.had_direct,
  );
  if (!changes.length) return;

  const [account] = (yield* (yield* Accounts).describe([accountId])).values();
  if (!account) return;

  const itemOf = ({ collection, entry }: Item) =>
    sql`account_id = ${accountId} AND collection = ${collection} AND entry = ${entry}`;
  const whole = new Map(
    rows.filter((row) => row.entry === all).map((row) => [row.collection, row]),
  );
  for (const row of changes) {
    const { collection, entry } = row;
    const payload = { account, collection, entryId: entry };
    const extension = ownerOf(collection).extension;
    const covers = entry !== all ? whole.get(collection) : undefined;
    if (row.is_open) {
      yield* sql`INSERT INTO access_told (account_id, collection, entry, holds_until, has_direct)
        VALUES (${accountId}, ${collection}, ${entry}, ${row.closes_at}, ${Number(row.has_direct)})
        ON CONFLICT DO UPDATE SET holds_until = excluded.holds_until, has_direct = excluded.has_direct`;
      if (!row.is_told && !covers?.is_told)
        yield* Effect.all(yield* events.save("access.started", payload, extension));
      continue;
    }

    yield* sql`DELETE FROM access_told WHERE ${itemOf(row)}`;
    if (covers?.is_open) continue;
    const [last] = yield* readEnding(sql`SELECT closes_because FROM ${grants}
      WHERE ${itemOf(row)} AND closes_at <= ${now}
        AND ((through IS NULL AND ${Number(row.had_direct)})
          OR (through IS NOT NULL AND closes_at = ${row.holds_until}))
      ORDER BY closes_at DESC LIMIT 1`);
    const reason: Ending = last?.closes_because ?? "removed";
    yield* Effect.all(yield* events.save("access.ended", { ...payload, reason }, extension));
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

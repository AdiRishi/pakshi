import { Accounts } from "@repo/accounts";
import { wireDate } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { checkLimit, Database, readPage } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { access } from "./contract/index.ts";
import { checkCollection } from "./opens.ts";
import { openAt } from "./union.ts";

const Row = Schema.Struct({
  account_id: Schema.String,
  entry: Schema.String,
  since: Schema.Int,
  until: Schema.NullOr(Schema.Int),
});

/** One page of the people who may open something in a collection now, in the order of their IDs. */
export const listHolders = Effect.fnUntraced(function* ({
  collection,
  limit,
  cursor,
  total: counts,
}: InputOf<typeof access, "holders">) {
  yield* checkCollection(collection);
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  // 9e15 stands for ever.
  const { rows, nextCursor, total } = yield* readPage<{ readonly account_id: string }>({
    columns: "account_id",
    from: `(SELECT account_id, collection, max(coalesce(closes_at, 9e15)) AS open_until
      FROM access_grants GROUP BY collection, account_id)`,
    where: { text: "collection = ? AND open_until > ?", values: [collection, now] },
    order: [{ value: "account_id", is: "text", direction: "asc" }],
    limit: yield* checkLimit(limit),
    cursor,
    total: counts,
    list: ["access.holders", collection],
  });
  const ids = rows.map(({ account_id }) => account_id);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT account_id, entry, since, until FROM access_grants
      WHERE collection = ${collection} AND ${openAt(sql, now)}
        AND account_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
      ORDER BY account_id, since, entry`,
  });
  const grants = Map.groupBy(yield* read(), ({ account_id }) => account_id);
  const accounts = yield* (yield* Accounts).describe(ids);
  const items = [...grants].flatMap(([id, reasons]) => {
    const account = accounts.get(id);
    const [first, ...others] = reasons.map(({ entry, since, until }) => ({
      opens: entry,
      since: wireDate(new Date(since)),
      until: until === null ? null : wireDate(new Date(until)),
    }));
    return account && first ? { account, grants: [first, ...others] as const } : [];
  });
  return { items, nextCursor, total };
});

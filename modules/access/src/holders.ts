import { Accounts } from "@repo/accounts";
import { wireDate } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { access } from "./contract/index.ts";
import { checkCollection } from "./opens.ts";
import { openAt } from "./union.ts";

const pageSize = 100;

const Row = Schema.Struct({
  account_id: Schema.String,
  entry: Schema.String,
  since: Schema.Int,
  until: Schema.NullOr(Schema.Int),
});

/** One page of the people who may open something in a collection now, in the order of their IDs. */
export const listHolders = Effect.fnUntraced(function* ({
  collection,
  cursor,
}: InputOf<typeof access, "holders">) {
  yield* checkCollection(collection);
  const { sql } = yield* Database;
  const isOpen = openAt(sql, yield* Clock.currentTimeMillis);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT account_id, entry, since, until FROM access_grants
      WHERE collection = ${collection} AND ${isOpen} AND account_id IN (
        SELECT DISTINCT account_id FROM access_grants
        WHERE collection = ${collection} AND account_id > ${cursor ?? ""} AND ${isOpen}
        ORDER BY account_id LIMIT ${pageSize})
      ORDER BY account_id, since, entry`,
  });
  const rows = Map.groupBy(yield* read(), ({ account_id }) => account_id);
  const ids = [...rows.keys()];
  const accounts = yield* (yield* Accounts).describe(ids);
  const items = [...rows].flatMap(([id, grants]) => {
    const account = accounts.get(id);
    const [first, ...others] = grants.map(({ entry, since, until }) => ({
      opens: entry,
      since: wireDate(new Date(since)),
      until: until === null ? null : wireDate(new Date(until)),
    }));
    return account && first ? { account, grants: [first, ...others] as const } : [];
  });
  return { items, nextCursor: ids.length < pageSize ? null : (ids.at(-1) ?? null) };
});

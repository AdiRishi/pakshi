import { Accounts, personThing } from "@repo/accounts";
import { labelOf } from "@repo/definition";
import { Call, Database, type ReadThing } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { all } from "./opens.ts";
import { forStaff } from "./texts/staff/index.ts";
import { openAt } from "./union.ts";

const readInput = Schema.decodeUnknownOption(Schema.Struct({ accountId: Schema.String }));
const Row = Schema.Struct({
  collection: Schema.String,
  entry: Schema.String,
  until: Schema.NullOr(Schema.Int),
});

/** A person with what they may open, for the activity log. */
export const accessThing: ReadThing<Accounts | Database> = Effect.fnUntraced(function* (input) {
  const { accountId } = Option.getOrElse(readInput(input), () => ({ accountId: "" }));
  const account = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  if (!account) return null;
  const { sql } = yield* Database;
  const { collections } = (yield* Call).release.definition;
  const now = yield* Clock.currentTimeMillis;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT collection, entry, until FROM access_grants
      WHERE account_id = ${accountId} AND kind = 'gift' AND ${openAt(sql, now)}
      ORDER BY collection, entry`,
  });
  return {
    ...personThing(account),
    fields: Object.fromEntries(
      (yield* read()).map(({ collection, entry, until }) => {
        const label = labelOf(collection, collections[collection] ?? {});
        return [
          `${collection}/${entry}`,
          {
            label: entry === all ? forStaff.said("log.everything", { label }) : label,
            ...(entry !== all && { entry: { collection, id: entry } }),
            value: until === null ? true : { $date: new Date(until).toISOString() },
          },
        ];
      }),
    ),
  };
});

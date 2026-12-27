import { everyPointing, pointingOf } from "@repo/accounts";
import { labelOf, permissionToSee } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, isOneOf, Refusal, rowsOf, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { access } from "./contract/index.ts";
import { compareMembersLater } from "./members.ts";
import { all, itemsOf } from "./opens.ts";
import { checkTime } from "./time.ts";

type Input<Name extends "share" | "unshare"> = InputOf<typeof access, Name>;

/**
 * Every reason that somebody has now, their own and those of the records that they belong to, as a table
 * for a query. `through` and `holder` name such a record.
 */
const own = `SELECT account_id, collection, entry, kind, since, until, closes_at, closes_because,
  NULL AS through, NULL AS holder FROM access_grants`;
export const everyGrantText = Effect.map(Call, ({ release }) => {
  const pointing = everyPointing(release.definition);
  if (pointing === null) return `(${own}) access_grants`;
  // Two fields can point at the same family. The order of the joins keeps SQLite from going through
  // all accounts for each family.
  return `(${own} UNION ALL
    SELECT DISTINCT account_id, collection, entry, 'gift', since, until, until, closes_because, through, holder
    FROM (${pointing}) CROSS JOIN access_shared USING (through, holder)) access_grants`;
});
export const everyGrant = Effect.gen(function* () {
  return (yield* Database).sql.literal(yield* everyGrantText);
});

const checkHolder = Effect.fnUntraced(function* (collection: string) {
  const holders = new Set(pointingOf((yield* Call).release.definition).map(({ to }) => to));
  if (holders.has(collection)) return;
  return yield* new Refusal({
    code: "invalid",
    message: `No account points at ${collection}, so nobody would get what you give to one of them.`,
    fix: holders.size
      ? `Accounts point at ${[...holders].join(" and ")}.`
      : `Add a field to accounts first, as in familyId: field.reference({ to: "${collection}", visitor: "read", optional: true }).`,
    collection,
  });
});

/** Gives something to a record. The same again replaces when it ends. */
export const share = Effect.fnUntraced(function* ({
  collection,
  id,
  opens,
  until: ends,
}: Input<"share">) {
  yield* checkHolder(collection);
  yield* tell(access, "shares", { collection, id });
  const items = yield* itemsOf(opens);
  const until = yield* checkTime(ends);
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO access_shared (through, holder, collection, entry, since, until)
    SELECT ${collection}, ${id}, value ->> 'collection', value ->> 'entry', ${now},
      ${until?.getTime() ?? null}
    FROM json_each(${JSON.stringify(items)}) WHERE true
    ON CONFLICT DO UPDATE SET until = excluded.until, closes_because = excluded.closes_because,
      since = CASE WHEN until <= ${now} THEN excluded.since ELSE since END`;
  yield* compareMembersLater({ collection, id });
});

export const unshare = Effect.fnUntraced(function* ({ collection, id, opens }: Input<"unshare">) {
  yield* checkHolder(collection);
  const items = yield* itemsOf(opens);
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE access_shared SET until = ${now}, closes_because = 'removed'
    WHERE through = ${collection} AND holder = ${id} AND (until IS NULL OR until > ${now})
    AND EXISTS (SELECT 1 FROM json_each(${JSON.stringify(items)})
      WHERE value ->> 'collection' = collection AND value ->> 'entry' IN (entry, ${all}))`;
  yield* compareMembersLater({ collection, id });
});

const readOpen = rowsOf(Schema.Struct({ collection: Schema.String }));

/** The collections that these records open something in, for whoever lets somebody join them. */
export const whatJoiningOpens = Effect.fnUntraced(function* ({
  collection,
  ids,
}: {
  readonly collection: string;
  readonly ids: readonly string[];
}) {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const now = yield* Clock.currentTimeMillis;
  const open = yield* readOpen(sql`SELECT DISTINCT collection FROM access_shared
    WHERE through = ${collection} AND ${isOneOf(sql, "holder", ids)}
      AND (until IS NULL OR until > ${now})`);
  return open.map((one) => ({
    needs: permissionToSee(definition, one.collection),
    label: labelOf(one.collection, definition.collections[one.collection] ?? {}),
  }));
});

const readRemoved = rowsOf(Schema.Struct({ holder: Schema.String }));

/** Forgets what some records held, once they are gone for good. */
export const forgetShared = Effect.fnUntraced(function* ({
  collection,
  ids,
}: InputOf<typeof access, "forget">) {
  const { sql } = yield* Database;
  const removed = yield* readRemoved(sql`DELETE FROM access_shared WHERE through = ${collection}
    AND ${isOneOf(sql, "holder", ids)} RETURNING holder`);
  for (const id of new Set(removed.map(({ holder }) => holder)))
    yield* compareMembersLater({ collection, id });
});

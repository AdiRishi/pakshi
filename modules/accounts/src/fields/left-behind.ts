import type { SiteDefinition } from "@repo/definition";
import { keyOf } from "@repo/fields";
import { Files } from "@repo/files";
import { Database, rowsOf, storedDefinitions } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { accountFields } from "./kinds.ts";

/** What the values of these releases are kept under, with the names of the fields. */
const keysIn = (...sites: readonly SiteDefinition[]) =>
  new Map(
    sites.flatMap((site) =>
      Object.entries(accountFields(site)).map(([name, field]) => [keyOf(name, field), name]),
    ),
  );

const readUnknown = rowsOf(Schema.Struct({ key: Schema.String, entries: Schema.Int }));

/** How many people have a value that none of these releases knows, by what it is kept under. */
const findUnknown = Effect.fnUntraced(function* (...sites: readonly SiteDefinition[]) {
  const { sql } = yield* Database;
  const known = JSON.stringify([...keysIn(...sites).keys()]);
  return yield* readUnknown(sql`SELECT one.key, count(*) AS entries FROM accounts, json_each(accounts.fields) one
    WHERE one.key NOT IN (SELECT value FROM json_each(${known})) AND one.type <> 'null'
      AND one.value <> '[]'
    GROUP BY one.key`);
});

/**
 * The fields of the live release that another one doesn't use, and how many accounts have a value.
 * What an earlier release left behind was named then, and goes without another question.
 */
export const leavesBehind = Effect.fn("accounts.leavesBehind")(
  function* (live: SiteDefinition, next: SiteDefinition) {
    const names = keysIn(live);
    return (yield* findUnknown(next)).flatMap(({ key, entries }) => {
      const name = names.get(key);
      return name === undefined ? [] : [{ place: `accounts.${name}`, entries, isInside: false }];
    });
  },
  Effect.catchTag("SqlError", Effect.die),
);

/** Removes the values that no stored release knows, and lets go of their files. */
export const dropUnused = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const unknown = yield* findUnknown(...(yield* storedDefinitions));
  if (!unknown.length) return;
  const without = JSON.stringify(Object.fromEntries(unknown.map(({ key }) => [key, null])));
  yield* batch([
    sql`UPDATE accounts SET fields = json_patch(fields, ${without}),folded = json_patch(folded,${without})`,
    files.forgetUnnamed("accounts", sql`SELECT id AS owner, fields AS names FROM accounts`),
  ]);
});

import { SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { keptSince } from "@repo/definition/values";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refusalOf } from "./refusals.ts";
import { Collections } from "./schema/collections.ts";
import type { Collection } from "./schema/layout.ts";
import { identifier } from "./schema/text.ts";
import type { Change } from "./writing/changes.ts";
import { statementsFor } from "./writing/statements.ts";

const atOnce = 100;

/** Why a record is still there after the time that its collection keeps it. Nobody knows yet who will read it. */
const Why = Schema.fromJsonString(SaidSchema);
const writeWhy = Schema.encodeSync(Why);
const readWhy = Schema.decodeUnknownOption(Why);

/**
 * Deletes for good what is older than the site promised to keep it, as its own code would. So what
 * goes with a record goes here too. A record that something still needs stays, and the others go
 * all the same: one of them must not keep everybody else's data. Studio's first page says how many
 * stayed, and why the first one did.
 */
export const forgetPastRetain = Effect.fnUntraced(function* (collection: Collection, now: number) {
  const { sql, batch } = yield* Database;
  const { name, definition, table } = collection;
  const since = keptSince(definition.retain ?? "", now);
  if (since === undefined) return;
  const collections = yield* (yield* Collections).all;

  /** `null` once they are gone, or the refusal that stopped all of them. */
  const forget = Effect.fnUntraced(function* (ids: readonly string[]) {
    const change: Change = {
      change: "delete",
      collection,
      target: {
        where: { text: "e.id IN (SELECT value FROM json_each(?))", values: [JSON.stringify(ids)] },
        account: null,
      },
      condition: null,
      mayBeGone: true,
      evenIfUsed: false,
      forever: true,
    };
    return yield* batch(yield* statementsFor(collections, [change], now)).pipe(
      Effect.as(null),
      Effect.catchTag("RuleBroken", (broken) => {
        const refusal = refusalOf(broken);
        return refusal ? Effect.succeed(refusal) : Effect.die(broken);
      }),
    );
  });

  const stayed: string[] = [];
  let why: Said | undefined;
  // The ones that stay are the oldest every night, so a night looks at this many of them and no more.
  while (stayed.length < atOnce) {
    const old = yield* sql.unsafe<{ id: string }>(
      `SELECT id FROM ${identifier(table)} WHERE created_at < ?
        AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY created_at LIMIT ${atOnce}`,
      [since, JSON.stringify(stayed)],
    );
    const ids = old.map(({ id }) => id);
    if (ids.length && (yield* forget(ids)))
      for (const id of ids) {
        const refusal = yield* forget([id]);
        if (!refusal) continue;
        stayed.push(id);
        why ??= refusal.says ?? refusal.message;
      }
    if (ids.length < atOnce) break;
  }

  if (why === undefined)
    return yield* sql`DELETE FROM pakshi_kept_longer WHERE collection = ${name}`;
  yield* sql.unsafe(
    `INSERT INTO pakshi_kept_longer (collection, count, why)
      SELECT ?1, count(*), ?2 FROM ${identifier(table)} WHERE created_at < ?3
      ON CONFLICT (collection) DO UPDATE SET count = excluded.count, why = excluded.why`,
    [name, writeWhy(why), since],
  );
});

/** Forgets what was noted for a collection that keeps its records for good now, or is gone. */
export const forgetOldNotes = Effect.fnUntraced(function* (collections: Iterable<Collection>) {
  const { sql } = yield* Database;
  const keeping = [...collections].flatMap(({ name, definition }) =>
    definition.retain === undefined ? [] : [name],
  );
  yield* sql`DELETE FROM pakshi_kept_longer
    WHERE collection NOT IN (SELECT value FROM json_each(${JSON.stringify(keeping)}))`;
});

/** The collections that keep some records longer than they said, with how many and why. */
export const keptLonger = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* sql<{ collection: string; count: number; why: string }>`
    SELECT collection, count, why FROM pakshi_kept_longer ORDER BY collection`;
  return rows.flatMap(({ collection, count, why }) => {
    const read = readWhy(why);
    return read._tag === "Some" ? [{ collection, count, why: read.value }] : [];
  });
});

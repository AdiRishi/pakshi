import { SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import { dayOf, firstDayKept } from "@repo/definition/values";
import { momentOf } from "@repo/fields";
import { call } from "@repo/module/contract";
import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refusalOf, wasPaidFor } from "./refusals.ts";
import { Collections } from "./schema/collections.ts";
import type { Collection } from "./schema/layout.ts";
import { identifier, literal } from "./schema/text.ts";
import { forStaff } from "./texts/staff/index.ts";
import { NeededUntil, stillGoing } from "./writing/after-deleting.ts";
import type { Change } from "./writing/changes.ts";
import { statementsFor } from "./writing/statements.ts";

const atOnce = 100;
/**
 * One run looks at this many records of a collection, and the next one goes on behind them. A site
 * that begins to keep its records for a shorter time can have a hundred thousand to delete at once.
 */
const inOneRun = 20 * atOnce;

/** Deletes a part of what a collection keeps no longer, and asks for the next part. */
export const forgetJob = call("data.forget", {
  input: {
    collection: Schema.String,
    /** When the last record that a run before looked at was made, and its ID. */
    after: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.String])),
    /** How many had to stay so far, and why the first one did. Nobody knows yet who will read it. */
    stayed: Schema.Int,
    why: Schema.NullOr(SaidSchema),
  },
  output: Schema.Void,
});

const paidFor = forStaff.said("paidFor");
const Why = Schema.fromJsonString(SaidSchema);
const writeWhy = Schema.encodeSync(Why);
const readWhy = Schema.decodeUnknownOption(Why);

/**
 * The moment before which a record is too old for this collection: the start of the first day that
 * it still keeps, on the calendar of the site.
 */
function keptSince({ definition: { retain } }: Collection, now: number, timeZone: string) {
  const day = retain === undefined ? undefined : firstDayKept(retain, dayOf(now, timeZone));
  if (day === undefined) return undefined;
  // Some clocks skip midnight when summer time begins.
  return momentOf(`${day}T00:00`, timeZone) ?? momentOf(`${day}T01:00`, timeZone);
}

/** Starts the night's deleting for every collection that says how long it keeps its records. */
export const forgetPastRetain = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { send } = yield* Jobs;
  const collections = [...(yield* (yield* Collections).all).values()];
  const keeping = collections
    .filter(({ definition }) => definition.retain !== undefined)
    .map(({ name }) => name);
  yield* sql`DELETE FROM pakshi_kept_longer WHERE collection NOT IN
    (SELECT value FROM json_each(${JSON.stringify(keeping)}))`;
  yield* Effect.forEach(keeping, (collection) =>
    send(forgetJob, { collection, after: null, stayed: 0, why: null }),
  );
});

/**
 * Deletes for good what is older than the site promised to keep it, as its own code would. So what
 * goes with a record goes here too. A record that something still needs stays, and the others go
 * all the same: one of them must not keep everybody else's data. Studio's first page says how many
 * stayed, and why the first one did. While somebody pays for a record its time doesn't count.
 */
export const forgetSome = Effect.fnUntraced(function* (input: typeof forgetJob.payloadSchema.Type) {
  const { sql, batch } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const collection = collections.get(input.collection);
  if (!collection) return;
  const { name, table } = collection;
  const now = yield* Clock.currentTimeMillis;
  // Each run asks again, because the release that is live by now may keep them for longer.
  const since = keptSince(collection, now, (yield* Call).release.definition.timeZone);
  if (since === undefined) return;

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
      unlessNeededSince: since,
    };
    return yield* batch(yield* statementsFor(collections, [change], now)).pipe(
      Effect.as(null),
      Effect.catchTag("RuleBroken", (broken) => {
        const refusal = refusalOf(broken);
        return refusal ? Effect.succeed(refusal) : Effect.die(broken);
      }),
    );
  });

  let [madeAt, last] = input.after ?? [-1, ""];
  let { stayed, why } = input;
  const stay = (because: Said) => {
    stayed += 1;
    why ??= because;
  };
  const neededUntil = (yield* NeededUntil)(literal(name), "e.id");
  for (let seen = 0; seen < inOneRun; seen += atOnce) {
    const old = yield* sql.unsafe<{ id: string; created_at: number; needed_until: number }>(
      `SELECT e.id, e.created_at, ${neededUntil} AS needed_until FROM ${identifier(table)} e
        WHERE e.created_at < ?1 AND (e.created_at, e.id) > (?2, ?3)
        ORDER BY e.created_at, e.id LIMIT ${atOnce}`,
      [since, madeAt, last],
    );
    for (const { needed_until } of old) if (needed_until === stillGoing) stay(paidFor);
    const ids = old.flatMap(({ id, needed_until }) => (needed_until < since ? [id] : []));
    // One record that something still needs stops all of them, so each is then tried by itself.
    if (ids.length && (yield* forget(ids)))
      for (const id of ids) {
        const refusal = yield* forget([id]);
        if (refusal && refusal.code !== wasPaidFor.code) stay(refusal.says ?? refusal.message);
      }
    const oldest = old.at(-1);
    if (oldest) [madeAt, last] = [oldest.created_at, oldest.id];
    if (old.length < atOnce) {
      yield* why === null
        ? sql`DELETE FROM pakshi_kept_longer WHERE collection = ${name}`
        : sql`INSERT INTO pakshi_kept_longer (collection, count, why)
            VALUES (${name}, ${stayed}, ${writeWhy(why)})
            ON CONFLICT (collection) DO UPDATE SET count = excluded.count, why = excluded.why`;
      return;
    }
  }
  yield* (yield* Jobs).send(forgetJob, { ...input, after: [madeAt, last], stayed, why });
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

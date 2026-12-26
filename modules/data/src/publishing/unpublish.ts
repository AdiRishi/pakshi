import { Files } from "@repo/files";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { PublishedChanges } from "../published-changes.ts";
import { orRefuse } from "../refusals.ts";
import { withoutPlan } from "../schema/tables.ts";
import { identifier } from "../schema/text.ts";
import { findContent, findEntry, languagesWith, type EntryName, unchanged } from "./draft.ts";
import { addressesOfDraft, filesOfDraft, ownerOf } from "./files.ts";
import { readOnline } from "./online.ts";
import { stepOf } from "./step.ts";

/**
 * Takes an entry off the site in some languages. Its draft stays, and so do its addresses. Nobody
 * expects it back by itself, so a plan for these languages ends, and any plan if none stays online.
 */
export const unpublish = Effect.fn("data.unpublish")(function* (
  input: EntryName & {
    readonly languages: readonly string[];
    readonly revision?: string | undefined;
  },
) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const collection = yield* findContent(input.collection);
  const entry = yield* findEntry(input);
  const taken = yield* languagesWith(collection, input.languages);
  const languages = JSON.stringify(taken);
  const left = Object.keys(entry.live).filter((language) => !taken.includes(language));
  const planned = left.length
    ? (entry.publish_languages ?? []).filter((language) => !taken.includes(language))
    : [];
  const plan = planned.length
    ? sql`publish_languages = ${JSON.stringify(planned)}`
    : sql.literal(withoutPlan);
  const others = sql`NOT IN (SELECT value FROM json_each(${languages}))`;
  const isUnchanged = yield* unchanged;
  const online = left.length ? [yield* readOnline(input, left)] : [];
  yield* batch([
    ...(input.revision === undefined ? [] : [isUnchanged(input, input.revision)]),
    sql.unsafe<object>(
      `DELETE FROM ${identifier(collection.table)}
        WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
      [input.id, languages],
    ),
    sql`UPDATE pakshi_entries SET
        live = (SELECT json_group_object(key, json(value)) FROM json_each(live) WHERE key ${others}),
        changed = (SELECT json_group_array(value) FROM json_each(changed) WHERE value ${others}),
        rewritten = (SELECT json_group_array(value) FROM json_each(rewritten) WHERE value ${others}),
        lacking = (SELECT json_group_array(value) FROM json_each(lacking) WHERE value ${others}),
        ${plan}, last_step = ${yield* stepOf("unpublish")}, revision = ${crypto.randomUUID()}
      WHERE collection = ${collection.name} AND id = ${input.id}`,
    ...(planned.length ? [] : files.use(ownerOf.plan(input), [])),
    ...files.use(
      ownerOf.online(input),
      online.flatMap(filesOfDraft),
      online.flatMap(addressesOfDraft),
    ),
    // A colleague can take the other languages offline in this moment.
    files.forgetUnnamed(
      collection.name,
      sql`SELECT ${ownerOf.online(input).id} AS owner, '' AS names FROM pakshi_entries
        WHERE collection = ${collection.name} AND id = ${input.id} AND live = '{}'`,
    ),
    ...(yield* (yield* PublishedChanges)(
      sql`SELECT ${collection.name} AS collection, ${input.id} AS id`,
    )),
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

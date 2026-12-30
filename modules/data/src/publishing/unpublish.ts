import { Files } from "@repo/files";
import { Database, isOneOf, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { published } from "../contract/published.ts";
import { staysOnline, withoutPlan } from "../schema/tables.ts";
import { checkPublished } from "../writing/check-touched.ts";
import {
  findContent,
  findRevision,
  languagesWith,
  remainingPlan,
  type SavedEntry,
  unchanged,
} from "./draft.ts";
import { addressesOfDraft, filesOfDraft, ownerOf } from "./files.ts";
import { readOnline } from "./online.ts";
import { savePublication } from "./products.ts";
import { stepOf } from "./step.ts";

export interface ToUnpublish extends SavedEntry {
  readonly languages: readonly string[];
  /** Its time is over. Whoever planned to publish it afterwards still wants that. */
  readonly isOver?: boolean;
}

/**
 * Takes an entry off the site in some languages. Its draft stays, and so do its addresses. Nobody
 * expects it back by itself, so a plan for these languages ends, and any plan if none stays online.
 */
export const unpublish = Effect.fn("data.unpublish")(function* (input: ToUnpublish) {
  const { isOver = false } = input;
  const { sql } = yield* Database;
  const files = yield* Files;
  const collection = yield* findContent(input.collection);
  const entry = yield* findRevision(input);
  const taken = isOver ? input.languages : yield* languagesWith(collection, input.languages);
  const left = Object.keys(entry.live).filter((language) => !taken.includes(language));
  const remaining = !isOver && left.length ? yield* remainingPlan(entry, taken) : null;
  const plan = isOver
    ? sql.literal(staysOnline)
    : (remaining ?? sql.literal(left.length ? withoutPlan : `${withoutPlan}, ${staysOnline}`));
  const removed = isOneOf(sql, "value", taken);
  const isUnchanged = yield* unchanged;
  const online = left.length ? [yield* readOnline(input, left)] : [];
  yield* savePublication(
    input.collection,
    [input.id],
    [
      isUnchanged(input, input.revision),
      sql`DELETE FROM ${sql(collection.table)}
        WHERE id = ${input.id} AND ${isOneOf(sql, "language", taken)}`,
      sql`UPDATE pakshi_entries SET
        live = (SELECT json_group_object(key, json(value)) FROM json_each(live) WHERE NOT ${isOneOf(sql, "key", taken)}),
        changed = (SELECT json_group_array(value) FROM json_each(changed) WHERE NOT ${removed}),
        rewritten = (SELECT json_group_array(value) FROM json_each(rewritten) WHERE NOT ${removed}),
        lacking = (SELECT json_group_array(value) FROM json_each(lacking) WHERE NOT ${removed}),
        ${plan}, last_step = ${yield* stepOf(isOver ? "over" : "unpublish")}, revision = ${crypto.randomUUID()}
      WHERE collection = ${collection.name} AND id = ${input.id}`,
      ...(isOver || remaining ? [] : files.use(ownerOf.plan(input), [])),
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
      { look: checkPublished(collection, [input.id]) },
      {
        look: tell(published, "changed", {
          entries: [{ collection: collection.name, id: input.id }],
        }),
      },
    ],
  );
});

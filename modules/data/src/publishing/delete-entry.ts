import { Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { deletedEntries } from "../published-changes.ts";
import { orRefuse } from "../refusals.ts";
import { Collections } from "../schema/collections.ts";
import { cascade } from "../writing/deleting.ts";
import { deletingRules } from "../writing/rules.ts";
import { toStatement } from "../writing/steps.ts";
import { findContent, findEntry, unchanged, type EntryName } from "./draft.ts";

/** Takes an entry away for everybody. Staff can still see it for 30 days. */
export const deleteEntry = Effect.fn("data.deleteEntry")(function* (
  input: EntryName & { readonly revision: string },
) {
  const { sql, batch } = yield* Database;
  const run = yield* toStatement;
  const isUnchanged = yield* unchanged;
  const collections = yield* (yield* Collections).all;
  const { name, definition } = yield* findContent(input.collection);
  if (definition.made === "single")
    return yield* new Refusal({
      code: "invalid",
      message: `${name} is a single and always exists. Unpublish it instead.`,
      collection: name,
    });
  yield* findEntry(input);
  const followed = cascade(collections, [name], yield* Clock.currentTimeMillis);
  yield* batch([
    isUnchanged(input, input.revision),
    sql`INSERT INTO pakshi_touched (collection, id, change) VALUES (${name}, ${input.id}, 'deleted')`,
    ...[...followed.steps, ...deletingRules(collections, followed, "record")].map(run),
    ...(yield* deletedEntries(collections, followed.names)),
    sql`DELETE FROM pakshi_touched`,
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

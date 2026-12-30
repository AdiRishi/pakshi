import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { isStaffWork } from "../reading/scope.ts";
import { Collections, leftApproved } from "../schema/collections.ts";
import { checkTouched } from "../writing/check-touched.ts";
import { cascade } from "../writing/deleting.ts";
import { afterLosing } from "../writing/moderation.ts";
import { finish } from "../writing/needed.ts";
import { toPart } from "../writing/parts.ts";
import { followPeople } from "../writing/people.ts";
import { deletingRules } from "../writing/rules.ts";
import { findContent, findEntry, unchanged, type EntryName } from "./draft.ts";
import { savePublication } from "./products.ts";

/** Takes an entry away for everybody. Staff can still see it for 30 days. */
export const deleteEntry = Effect.fn("data.deleteEntry")(function* (
  input: EntryName & { readonly revision: string },
) {
  const { sql } = yield* Database;
  const run = yield* toPart;
  const isUnchanged = yield* unchanged;
  const collections = yield* Collections.all;
  const { name, definition } = yield* findContent(input.collection);
  if (definition.made === "single")
    return yield* new Refusal({
      code: "invalid",
      message: `${name} is a single and always exists. Unpublish it instead.`,
      collection: name,
    });
  yield* findEntry(input);
  const now = yield* Clock.currentTimeMillis;
  const call = yield* Call;
  const forMember = isStaffWork(call);
  const followed = cascade(collections, [name], now, yield* leftApproved(collections), forMember);
  const { names } = followed;
  const people = followPeople(call.release.definition, { names, stoppable: names, now });
  yield* savePublication(
    input.collection,
    [input.id],
    [
      isUnchanged(input, input.revision),
      sql`INSERT INTO pakshi_touched (collection, id, change) VALUES (${name}, ${input.id}, 'deleted')`,
      ...[...followed.steps, ...people.steps].map(run),
      ...[...followed.changed].map((collection) => ({ look: afterLosing(collection, now) })),
      ...[...deletingRules(collections, followed, "record"), ...people.rules].map(run),
      {
        look: checkTouched({
          recheck: [...followed.cleared],
          forMember,
          deleting: true,
          stoppable: names,
          goes: "record",
        }),
      },
      { look: finish(collections, people.cleared) },
    ],
  );
});

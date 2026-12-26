import { Database, Refusal, staffRefusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { published } from "../contract/published.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, type EntryName } from "./draft.ts";

/** Changes the date of an entry that is online, for an older text or one that goes to the top again. */
export const setPublishedAt = Effect.fn("data.setPublishedAt")(function* ({
  at,
  ...name
}: EntryName & { readonly at: number }) {
  const { sql } = yield* Database;
  const { name: collection, table } = yield* findContent(name.collection);
  if (at > (yield* Clock.currentTimeMillis))
    return yield* staffRefusal("invalid", forStaff.said("publish.dateToCome"), { collection });
  yield* saveAll([
    {
      refusal: new Refusal({
        code: "condition",
        message: "This entry isn't online.",
        says: forStaff.said("publish.notOnline"),
        collection,
      }),
      broken: sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${sql(table)} WHERE id = ${name.id})`,
    },
    sql`UPDATE ${sql(table)} SET published_at = ${at} WHERE id = ${name.id}`,
    { look: tell(published, "changed", { entries: [{ collection, id: name.id }] }) },
  ]);
});

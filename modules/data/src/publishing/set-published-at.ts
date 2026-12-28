import { Database, Refusal, staffRefusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { published } from "../contract/published.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, type SavedEntry, unchanged } from "./draft.ts";

const earliest = Date.UTC(1800, 0, 1);

/** Changes the date of an entry that is online, for an older text or one that goes to the top again. */
export const setPublishedAt = Effect.fn("data.setPublishedAt")(function* ({
  at,
  ...name
}: SavedEntry & { readonly at: number }) {
  const { sql } = yield* Database;
  const { name: collection, table } = yield* findContent(name.collection);
  // Somebody who types "19" as the year means another one.
  if (at < earliest)
    return yield* staffRefusal("invalid", forStaff.said("publish.dateTooOld"), { collection });
  if (at > (yield* Clock.currentTimeMillis))
    return yield* staffRefusal("invalid", forStaff.said("publish.dateToCome"), { collection });
  yield* saveAll([
    (yield* unchanged)(name, name.revision),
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
    // Another language that goes online later has the same date, and so has this one after a break.
    sql`UPDATE pakshi_entries SET dated_at = ${at}, revision = ${crypto.randomUUID()}
      WHERE collection = ${collection} AND id = ${name.id}`,
    { look: tell(published, "changed", { entries: [{ collection, id: name.id }] }) },
  ]);
});

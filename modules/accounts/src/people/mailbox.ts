import { inboxOf } from "@repo/definition/values";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { PersonRow } from "./rows.ts";

const readOthers = rowsOf(
  Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String), email: Schema.String }),
);

/** Everybody else with an address of the same mailbox. */
export const findSameMailbox = Effect.fnUntraced(function* ({ id, email }: PersonRow) {
  if (email === null) return [];
  const { sql } = yield* Database;
  const inbox = inboxOf(email);
  // `inboxOf` decides. All of them begin with the same letter, and the index has those together.
  const first = inbox.slice(0, 1);
  const found = yield* readOthers(sql`SELECT id, name, email FROM accounts
    WHERE email >= ${first} AND email < ${`${first}\uffff`} AND id <> ${id} ORDER BY email`);
  return found.filter((one) => inboxOf(one.email) === inbox);
});

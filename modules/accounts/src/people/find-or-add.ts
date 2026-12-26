import { phoneNumber } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { checkFindable, newPerson } from "./create.ts";
import { cleanEmail, findPersonByEmail, foldedPerson } from "./rows.ts";

/**
 * Anybody can order with the address of somebody else, so a person who is there already stays as they
 * are. A family can share a phone number, so only the address says who it is.
 */
export const findOrAdd = Effect.fnUntraced(function* ({
  email: written,
  ...about
}: InputOf<typeof accounts, "find_or_add">) {
  const email = written === null ? null : cleanEmail(written);
  const known = email === null ? null : yield* findPersonByEmail(email);
  const { sql, batch } = yield* Database;
  if (known) {
    // They only began to sign in, and are somebody whom the site knows from now on.
    yield* sql`UPDATE accounts SET unfinished_since = NULL, folded = ${foldedPerson(known)} WHERE id = ${known.id} AND unfinished_since IS NOT NULL`;
    return { id: known.id };
  }
  yield* checkFindable({ email, ...about });
  const { row, statements } = yield* newPerson({
    ...about,
    phone: about.phone && phoneNumber(about.phone, (yield* Call).release.definition.languages[0]),
    email,
    fields: {},
    email_proven: false,
    may_sign_in: false,
    joined_at: null,
  });
  yield* batch(statements);
  return { id: row.id };
});

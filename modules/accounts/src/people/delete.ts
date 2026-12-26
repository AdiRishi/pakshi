import { Files } from "@repo/files";
import { Database, Events, forgetInActivity } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { AccountDeletion } from "../hooks.ts";
import { findPerson, noAccount } from "./rows.ts";

/** Deletes a person and everything that belongs to it, in one batch, and tells the site. */
export const deleteAccount = Effect.fn("deleteAccount")(function* (id: string) {
  const { sql, batch } = yield* Database;
  const person = yield* findPerson(id);
  if (!person) return yield* noAccount(id);
  const { prepare, orRefuse } = yield* AccountDeletion;
  yield* batch([
    ...(yield* prepare(id)),
    (yield* Files).forget("accounts", [id]),
    yield* forgetInActivity({ accountId: id }),
    sql`DELETE FROM accounts_sign_ins WHERE email = ${person.email}`,
    // Its sessions go with it.
    sql`DELETE FROM accounts WHERE id = ${id}`,
    ...(yield* (yield* Events).save("account.deleted", { accountId: id })),
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

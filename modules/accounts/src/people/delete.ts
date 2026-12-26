import { Files } from "@repo/files";
import { Database, Events, forgetNames } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { AccountDeletion } from "../hooks.ts";
import { findById, noAccount } from "./rows.ts";

/** Deletes an account and everything that belongs to it, in one batch, and tells the site. */
export const deleteAccount = Effect.fn("deleteAccount")(function* (id: string) {
  const { sql, batch } = yield* Database;
  const account = yield* findById(id);
  if (!account) return yield* noAccount(id);
  const { prepare, orRefuse } = yield* AccountDeletion;
  yield* batch([
    ...(yield* prepare(id)),
    (yield* Files).forget("accounts", [id]),
    ...(yield* forgetNames({ accountId: id, address: account.email })),
    sql`DELETE FROM accounts_sign_ins WHERE email = ${account.email}`,
    // Its sessions go with it.
    sql`DELETE FROM accounts WHERE id = ${id}`,
    ...(yield* (yield* Events).save("account.deleted", { accountId: id })),
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

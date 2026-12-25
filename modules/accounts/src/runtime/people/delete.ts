import { Files } from "@repo/files";
import { Database, Events, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { AccountDeletion } from "../../hooks.ts";
import { findById } from "./rows.ts";

/** Deletes an account and everything that belongs to it, in one batch, and tells the site. */
export const deleteAccount = Effect.fn("deleteAccount")(function* (id: string) {
  const { sql, batch } = yield* Database;
  const account = yield* findById(id);
  if (!account)
    return yield* new Refusal({ code: "not_found", message: `There is no account ${id}.` });
  yield* batch([
    ...(yield* (yield* AccountDeletion).prepare(id)),
    ...(yield* Files).use({ collection: "accounts", id }, []),
    sql`DELETE FROM accounts_sign_ins WHERE email = ${account.email}`,
    // Its sessions go with it.
    sql`DELETE FROM accounts WHERE id = ${id}`,
    ...(yield* (yield* Events).save("account.deleted", { accountId: id })),
  ]);
});

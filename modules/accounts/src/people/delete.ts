import { Files } from "@repo/files";
import { Database, Events, forgetAccount, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { codeOf } from "../sign-in/stored-code.ts";
import { findAddresses } from "./block.ts";
import { checkVersion, findPerson, noAccount } from "./rows.ts";

/** Deletes a person and everything that belongs to them, and tells the site. */
export const deleteAccount = Effect.fn("deleteAccount")(function* (id: string, version?: string) {
  const { sql, batch, transaction } = yield* Database;
  yield* transaction(
    Effect.gen(function* () {
      const person = yield* findPerson(id);
      if (!person) return yield* noAccount(id);
      yield* checkVersion(person, version);
      const address = person.user_id === null ? person.email : null;
      yield* tell(accounts, "erased", {
        account: id,
        addresses: person.user_id === null ? yield* findAddresses(id, address) : [],
      });
      // Somebody else can have one of the former addresses by now.
      const addresses = sql<object>`SELECT ${address} UNION
        SELECT address FROM accounts_former_addresses WHERE account_id = ${id}
          AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = address AND id <> ${id})`;
      yield* batch([
        (yield* Files).forget("accounts", [id]),
        ...(yield* forgetAccount({ accountId: id, address, addresses })),
        sql`DELETE FROM accounts_codes WHERE ${codeOf(sql, { type: "sign-in", email: address ?? "" })}`,
        // Their sessions go with it, and what Google calls them.
        sql`DELETE FROM accounts WHERE id = ${id}`,
        ...(yield* (yield* Events).save("account.deleted", { accountId: id })),
      ]);
    }),
  );
});

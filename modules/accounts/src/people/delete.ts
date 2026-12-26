import { Files } from "@repo/files";
import { Database, Events, forgetAccount, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { codePrefix } from "../sign-in/stored-code.ts";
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
      const known = yield* findAddresses(id, person.email);
      yield* tell(accounts, "erased", { account: id, addresses: known });
      const addresses = sql<object>`SELECT value FROM json_each(${JSON.stringify(known)})`;
      yield* batch([
        ...(yield* (yield* Files).erase("accounts", sql`SELECT ${id} AS id`)),
        ...(yield* forgetAccount({ accountId: id, addresses })),
        sql`DELETE FROM accounts_codes WHERE identifier IN
          (SELECT ${codePrefix("sign-in")} || value FROM (${addresses}))
          OR instr(identifier, ${`${codePrefix("change-email")}${id.toLowerCase()} `}) = 1`,
        // Their sessions go with it, and what Google calls them.
        sql`DELETE FROM accounts WHERE id = ${id}`,
        ...(yield* (yield* Events).save("account.deleted", { accountId: id })),
      ]);
    }),
  );
});

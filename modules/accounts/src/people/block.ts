import { inboxOf } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { accounts } from "../contract/index.ts";
import { codeOf } from "../sign-in/stored-code.ts";
import { savePerson } from "./change.ts";
import { checkVersion } from "./rows.ts";

const readAddresses = rowsOf(Schema.Struct({ address: Schema.String }));

/** Their address, and those that they had before. One of these can be somebody else's by now. */
export const findAddresses = Effect.fnUntraced(function* (id: string, email: string | null) {
  const { sql } = yield* Database;
  const former = yield* readAddresses(sql`SELECT address FROM accounts_former_addresses
    WHERE account_id = ${id} AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = address)
    ORDER BY address`);
  return [...(email === null ? [] : [email]), ...former.map(({ address }) => address)];
});

/**
 * Keeps out this one account, and new ones in the same mailbox. Its row stays, or somebody whose
 * address the site is open to would come back as a new person.
 */
export const blockPerson = Effect.fn("accounts.block")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "block">) {
  const now = yield* Clock.currentTimeMillis;
  const { sql, batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const { email } = yield* savePerson(
        id,
        Effect.fnUntraced(function* (before) {
          yield* checkVersion(before, version);
          return { blocked_at: before.blocked_at ?? now };
        }),
      );
      const addresses = yield* findAddresses(id, email);
      yield* batch([
        ...addresses.flatMap((address) => [
          sql`INSERT INTO accounts_blocked_inboxes VALUES (${inboxOf(address)}, ${id})
            ON CONFLICT DO NOTHING`,
          sql`DELETE FROM accounts_codes
            WHERE ${codeOf(sql, { type: "sign-in", email: address })}`,
        ]),
        sql`DELETE FROM accounts_sessions WHERE account_id = ${id}`,
        // The address can belong to somebody else once it is let in again.
        sql`DELETE FROM accounts_logins WHERE account_id = ${id}`,
        sql`DELETE FROM accounts_passkeys WHERE account_id = ${id}`,
        // The clean-up forgets whoever never finished signing in, and they have to stay known.
        sql`UPDATE accounts SET unfinished_since = NULL WHERE id = ${id}`,
      ]);
      return { addresses };
    }),
  );
});

export const unblockPerson = Effect.fn("accounts.unblock")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "unblock">) {
  const { sql, transaction } = yield* Database;
  yield* transaction(
    Effect.gen(function* () {
      yield* savePerson(
        id,
        Effect.fnUntraced(function* (before) {
          yield* checkVersion(before, version);
          return { blocked_at: null };
        }),
      );
      yield* sql`DELETE FROM accounts_blocked_inboxes WHERE account_id = ${id}`;
    }),
  );
});

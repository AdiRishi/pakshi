import { inboxOf } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { accounts } from "../contract/index.ts";
import { codeOf } from "../sign-in/stored-code.ts";
import { savePerson } from "./change.ts";
import { checkVersion, findPerson, noAccount } from "./rows.ts";

const readAddresses = rowsOf(Schema.Struct({ address: Schema.String }));
const readReaders = rowsOf(Schema.Struct({ id: Schema.String, email: Schema.String }));

/** All addresses of these people. One that they had before can be somebody else's by now. */
const findAddresses = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const found = yield* readAddresses(sql`SELECT email AS address FROM accounts
      WHERE ${isOneOf(sql, "id", ids)} AND email IS NOT NULL
    UNION ALL SELECT address FROM accounts_former_addresses
      WHERE ${isOneOf(sql, "account_id", ids)}
        AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = address)`);
  return [...new Set(found.map(({ address }) => address))];
});

/** Everybody with an address of these mailboxes. */
const findReaders = Effect.fnUntraced(function* (inboxes: readonly string[]) {
  const { sql } = yield* Database;
  // `inboxOf` decides. This only keeps most others from being read.
  const starts = inboxes.map((inbox) => (inbox.split("@")[0] ?? "").replaceAll(".", ""));
  const found = yield* readReaders(sql`SELECT id, email FROM accounts
    WHERE EXISTS (SELECT 1 FROM json_each(${JSON.stringify(starts)})
      WHERE substr(replace(email, '.', ''), 1, length(value)) = value)`);
  return found.flatMap(({ id, email }) => (inboxes.includes(inboxOf(email)) ? [id] : []));
});

/** A person and whoever else reads the same mailboxes, as they are at this moment. */
const openReaders = Effect.fnUntraced(function* (id: string, version: string | undefined) {
  const person = yield* findPerson(id);
  if (!person) return yield* noAccount(id);
  yield* checkVersion(person, version);
  const inboxes = [...new Set((yield* findAddresses([id])).map(inboxOf))];
  return { inboxes, ids: [...new Set([id, ...(yield* findReaders(inboxes))])] };
});

/** Their row stays, or somebody whose address the site is open to would come back as a new person. */
export const blockPerson = Effect.fn("accounts.block")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "block">) {
  const now = yield* Clock.currentTimeMillis;
  const { sql, batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const { inboxes, ids } = yield* openReaders(id, version);
      for (const one of ids)
        yield* savePerson(one, ({ blocked_at }) =>
          Effect.succeed({ blocked_at: blocked_at ?? now }),
        );
      const addresses = yield* findAddresses(ids);
      const theirs = isOneOf(sql, "account_id", ids);
      yield* batch([
        ...inboxes.map(
          (inbox) => sql`INSERT INTO accounts_blocked_inboxes VALUES (${inbox}, ${id})
            ON CONFLICT DO NOTHING`,
        ),
        ...addresses.map(
          (email) =>
            sql`DELETE FROM accounts_codes WHERE ${codeOf(sql, { type: "sign-in", email })}`,
        ),
        sql`DELETE FROM accounts_sessions WHERE ${theirs}`,
        // The address can belong to somebody else once it is let in again.
        sql`DELETE FROM accounts_logins WHERE ${theirs}`,
        // The clean-up forgets whoever never finished signing in, and these have to stay known.
        sql`UPDATE accounts SET unfinished_since = NULL WHERE ${isOneOf(sql, "id", ids)}`,
      ]);
      return { accounts: ids, addresses };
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
      const { inboxes, ids } = yield* openReaders(id, version);
      for (const one of ids) yield* savePerson(one, () => Effect.succeed({ blocked_at: null }));
      yield* sql`DELETE FROM accounts_blocked_inboxes
        WHERE ${isOneOf(sql, "inbox", inboxes)} OR ${isOneOf(sql, "account_id", ids)}`;
    }),
  );
});

import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { accounts } from "../contract/index.ts";
import { endAllSessions } from "../sessions/sessions.ts";
import { codeOf } from "../sign-in/stored-code.ts";
import { savePerson } from "./change.ts";
import { checkVersion } from "./rows.ts";

const readAddresses = rowsOf(Schema.Struct({ address: Schema.String }));

/** Their row stays, or somebody whose address the site is open to would come back as a new person. */
export const blockPerson = Effect.fn("accounts.block")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "block">) {
  const now = yield* Clock.currentTimeMillis;
  const { email } = yield* savePerson(
    id,
    Effect.fnUntraced(function* (before) {
      yield* checkVersion(before, version);
      return { blocked_at: before.blocked_at ?? now };
    }),
  );
  const { sql } = yield* Database;
  yield* endAllSessions(id);
  yield* sql`DELETE FROM accounts_codes
    WHERE ${codeOf(sql, { type: "sign-in", email: email ?? "" })}`;
  // The clean-up forgets whoever never finished signing in, and this person has to stay known.
  yield* sql`UPDATE accounts SET unfinished_since = NULL WHERE id = ${id}`;
  const former = yield* readAddresses(
    sql`SELECT address FROM accounts_former_addresses WHERE account_id = ${id} ORDER BY address`,
  );
  return { addresses: [...(email === null ? [] : [email]), ...former.map((one) => one.address)] };
});

export const unblockPerson = Effect.fn("accounts.unblock")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "unblock">) {
  yield* savePerson(
    id,
    Effect.fnUntraced(function* (before) {
      yield* checkVersion(before, version);
      return { blocked_at: null };
    }),
  );
});

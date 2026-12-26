import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call, Database, keepLinesOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { replacedAddressEmail, replacedByStaffEmail } from "../emails.ts";
import { codeOf } from "../sign-in/stored-code.ts";
import { savePerson } from "./change.ts";
import { findPerson, findPersonByEmail, noAccount } from "./rows.ts";

interface NewAddress {
  readonly address: string;
  /** They have typed a code that went there. Staff can't know whether the person reads it. */
  readonly by: "themselves" | "staff";
  /** Who reads the notice to the old address. */
  readonly reader: Reader;
}

/**
 * Gives a person another address, as a part of a transaction. From then on, whoever reads the old mailbox
 * can't get in: all sessions end, and so do the way through Google, every passkey and every code. Each module closes
 * the private links that it has sent there.
 */
export const readdress = Effect.fnUntraced(function* (
  id: string,
  { address, by, reader }: NewAddress,
) {
  const { sql, batch } = yield* Database;
  const before = yield* findPerson(id);
  if (!before) return yield* noAccount(id);
  const owner = yield* findPersonByEmail(address);
  if (owner && owner.id !== id) {
    if (owner.unfinished_since === null)
      return { is: "taken", hasAccount: owner.may_sign_in } as const;
    // Somebody proved the address, saw the site's questions and left. Nothing belongs to them yet.
    yield* sql`DELETE FROM accounts WHERE id = ${owner.id}`;
  }
  const isProven = by === "themselves";
  const after = yield* savePerson(id, () => Effect.succeed({ email: address }));
  const old = before.email ?? "";
  yield* batch([
    sql`UPDATE accounts SET email_proven = ${Number(isProven)} WHERE id = ${id}`,
    ...(before.email_proven ? [yield* keepLinesOf(id, old)] : []),
    sql`DELETE FROM accounts_logins WHERE account_id = ${id}`,
    sql`DELETE FROM accounts_passkeys WHERE account_id = ${id}`,
    sql`DELETE FROM accounts_sessions WHERE account_id = ${id}`,
    sql`DELETE FROM accounts_places WHERE account_id = ${id}`,
    sql`DELETE FROM accounts_codes WHERE ${codeOf(sql, { type: "sign-in", email: old })}`,
  ]);
  const { name: site, email: sends, timeZone } = (yield* Call).release.definition;
  if (old && sends) {
    const { tell } = yield* Email;
    const sending = { to: old, reader, secret: false } as const;
    const on = { day: yield* Clock.currentTimeMillis, timeZone };
    yield* isProven
      ? tell(replacedAddressEmail, { site }, sending)
      : tell(replacedByStaffEmail, { site, on }, sending);
  }
  return { is: "right", before, after: { ...after, email_proven: isProven } } as const;
});

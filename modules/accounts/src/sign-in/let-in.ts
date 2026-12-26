import type { Stored } from "@repo/fields";
import { Database, Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { newPerson, tellCreated } from "../people/create.ts";
import { type AccountRow, describeRow, type PersonRow } from "../people/rows.ts";

/** Whoever has shown that an address is theirs. */
export interface SomebodyThere {
  readonly email: string;
  /** The one that they read the page in. Their emails follow it from then on. */
  readonly language: string | null;
}

/** Another window of the same person was faster. */
export const joinedTwice = "accounts joined";

/** Tells the site about the first time that somebody signs in. */
const tellJoined = Effect.fnUntraced(function* (account: AccountRow) {
  return yield* (yield* Events).save("account.joined", { account: yield* describeRow(account) });
});

/**
 * For the batch that signs somebody in: what makes them an account if they have none, and what the
 * site hears. `given` is what they filled in, for somebody whom the site doesn't know.
 */
export const letIn = Effect.fnUntraced(function* (
  { email, language }: SomebodyThere,
  person: PersonRow | null,
  given: Stored,
) {
  const now = yield* Clock.currentTimeMillis;
  const there = { email, email_proven: true, may_sign_in: true };
  if (!person) {
    const about = { name: null, phone: null, language, fields: given, joined_at: now };
    const { row, statements } = yield* newPerson({ ...about, ...there });
    return { id: row.id, statements: [...statements, ...(yield* tellJoined({ ...row, email }))] };
  }

  const { id, joined_at, may_sign_in } = person;
  const row = {
    ...person,
    ...there,
    language: person.language ?? language,
    joined_at: joined_at ?? now,
  };
  const { sql, guard } = yield* Database;
  const statements: readonly Statement<object>[] = [
    ...(joined_at === null
      ? [
          guard(
            joinedTwice,
            sql`SELECT 1 FROM accounts WHERE id = ${id}
              AND (joined_at IS NOT NULL OR may_sign_in <> ${Number(may_sign_in)})`,
          ),
        ]
      : []),
    sql`UPDATE accounts SET email_proven = 1, may_sign_in = 1, language = ${row.language},
      joined_at = ${row.joined_at} WHERE id = ${id}`,
    ...(may_sign_in ? [] : yield* tellCreated(row)),
    ...(joined_at === null ? yield* tellJoined(row) : []),
  ];
  return { id, statements };
});

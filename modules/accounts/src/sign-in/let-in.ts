import type { Stored } from "@repo/fields";
import { Database, Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { newPerson, tellCreated } from "../people/create.ts";
import { type AccountRow, describeRow, type PersonRow } from "../people/rows.ts";

/** Whoever has shown that an address is theirs. */
export interface SomebodyThere {
  readonly email: string;
  /** The one that they read the page in. It is that of their emails, unless they have chosen one. */
  readonly language: string | null;
}

/** Tells the site about the first time that somebody signs in. */
const tellJoined = Effect.fnUntraced(function* (account: AccountRow) {
  return yield* (yield* Events).save("account.joined", { account: yield* describeRow(account) });
});

/**
 * Notes that somebody signs in, and gives them an account if they had none. The site hears of what
 * is new. `given` is what they filled in, for somebody whom the site doesn't know.
 */
export const letIn = Effect.fnUntraced(function* (
  { email, language }: SomebodyThere,
  person: PersonRow | null,
  given: Stored,
) {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const there = { email, email_proven: true, may_sign_in: true };
  if (!person) {
    const about = { name: null, phone: null, language, fields: given, joined_at: now };
    const { row, statements } = yield* newPerson({ ...about, ...there });
    yield* batch([...statements, ...(yield* tellJoined({ ...row, email }))]);
    return row.id;
  }

  const { id, joined_at, may_sign_in } = person;
  const row = {
    ...person,
    ...there,
    language: person.language ?? language,
    joined_at: joined_at ?? now,
  };
  yield* batch([
    sql`UPDATE accounts SET email_proven = 1, may_sign_in = 1, language = ${row.language},
      joined_at = ${row.joined_at} WHERE id = ${id}`,
    ...(may_sign_in ? [] : yield* tellCreated(row)),
    ...(joined_at === null ? yield* tellJoined(row) : []),
  ]);
  return id;
});

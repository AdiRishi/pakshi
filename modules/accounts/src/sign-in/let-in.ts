import { Database, Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { tellCreated } from "../people/create.ts";
import { type PersonRow, changedTo, foldedPerson, describeRow } from "../people/rows.ts";

/** Tells the site about the first time that somebody signs in. */
export const tellJoined = Effect.fnUntraced(function* (account: PersonRow) {
  return yield* (yield* Events).save("account.joined", {
    account: yield* describeRow(account, "event"),
  });
});

/**
 * Notes that somebody signs in, and gives them an account if they had none. The site hears of what is
 * new. Their emails are in the language of the page, unless they have chosen another one.
 */
export const letIn = Effect.fnUntraced(function* (person: PersonRow, language: string | null) {
  const { sql, batch } = yield* Database;
  const account = yield* changedTo(person, {
    ...person,
    // Better Auth writes an empty one for somebody new.
    name: person.name || null,
    language: person.language ?? language,
    may_sign_in: true,
    joined_at: person.joined_at ?? (yield* Clock.currentTimeMillis),
  });
  yield* batch([
    sql`UPDATE accounts SET email_proven = 1, may_sign_in = 1, unfinished_since = NULL,
      name = ${account.name}, folded = ${foldedPerson(account)}, language = ${account.language}, joined_at = ${account.joined_at},
      updated_at = ${account.updated_at}, version = ${account.version}
      WHERE id = ${account.id}`,
    ...(person.may_sign_in ? [] : yield* tellCreated(account)),
    ...(person.joined_at === null ? yield* tellJoined(account) : []),
  ]);
});

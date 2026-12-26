import { Accounts, CurrentAccount } from "@repo/accounts";
import * as Effect from "effect/Effect";

/** The person with this ID, or `null` if they are gone. */
export const personOf = Effect.fnUntraced(function* (id: string) {
  const { describe } = yield* Accounts;
  return (yield* describe([id])).get(id) ?? null;
});

/** Whoever is signed in, or `null`. */
export const currentPerson = Effect.gen(function* () {
  const { id } = yield* CurrentAccount;
  const accountId = yield* id;
  return accountId === null ? null : yield* personOf(accountId);
});

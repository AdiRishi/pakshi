import { Accounts, CurrentAccount } from "@repo/accounts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Person = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
});
const readPerson = Schema.decodeUnknownEffect(Person);

/** The account with this ID, or `null` if it is gone. */
export const personOf = Effect.fnUntraced(function* (id: string) {
  const { describe } = yield* Accounts;
  const account = (yield* describe([id])).get(id);
  return account ? yield* Effect.orDie(readPerson(account)) : null;
});

/** Whoever is signed in, or `null`. */
export const currentPerson = Effect.gen(function* () {
  const { id } = yield* CurrentAccount;
  const accountId = yield* id;
  return accountId === null ? null : yield* personOf(accountId);
});

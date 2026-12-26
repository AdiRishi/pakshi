import { isNothing, needsValue, storedOr, type Stored } from "@repo/fields";
import { Call, Database, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { accountFields, isAsked, type AccountFields } from "../fields/kinds.ts";
import { asAccount } from "../people/create.ts";
import { findPerson } from "../people/rows.ts";
import { letIn } from "./let-in.ts";

/** The fields that somebody has to fill in before they can go on. */
export const missingFields = (fields: AccountFields, stored: Stored): AccountFields =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([name, field]) =>
        isAsked(field) && needsValue(field) && isNothing(storedOr(name, field, stored)),
    ),
  );

/**
 * Signs in whoever has a session now, and says where they go on. The site may want to know more about
 * them first, and somebody without an account gets it only with these details. Whoever used this
 * browser as a guest keeps what they had.
 */
export const enter = Effect.fnUntraced(function* (accountId: string, language: string) {
  const { release, visitor } = yield* Call;
  const fields = accountFields(release.definition);
  const guest = visitor?.guest ?? null;
  const { sql, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const person = yield* findPerson(accountId);
      // The site can have closed its doors since they began.
      const mayEnter = person?.may_sign_in || release.definition.accounts?.join === "anyone";
      if (!person || !mayEnter) return "over";
      const needsDetails = Object.keys(missingFields(fields, person.fields)).length > 0;
      if (needsDetails && !person.may_sign_in) {
        yield* sql`UPDATE accounts SET unfinished_since = ${yield* Clock.currentTimeMillis}
          WHERE id = ${accountId} AND unfinished_since IS NOT NULL`;
        return "details";
      }
      const account = yield* asAccount(person);
      yield* letIn(account, language);
      const { email } = account;
      if (guest !== null) yield* tell(accounts, "moved", { guest, account: accountId, email });
      return needsDetails ? "details" : "signed_in";
    }),
  );
});

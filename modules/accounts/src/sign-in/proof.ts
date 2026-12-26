import { isNothing, needsValue, storedOr, type Stored } from "@repo/fields";
import { Call, Database, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { accountFields, isAsked, type AccountFields } from "../fields/kinds.ts";
import { accountSettings, findPersonByEmail } from "../people/rows.ts";
import { startSession } from "../sessions/sessions.ts";
import { noAttempt, proveAttempt, useAttempt } from "./attempt.ts";
import { letIn, type SomebodyThere } from "./let-in.ts";

/** The fields that somebody has to fill in before they can go on. */
export const missingFields = (fields: AccountFields, stored: Stored): AccountFields =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([name, field]) =>
        isAsked(field) && needsValue(field) && isNothing(storedOr(name, field, stored)),
    ),
  );

/** Somebody in this browser who has shown that an address is theirs. */
interface Proven extends SomebodyThere {
  readonly attemptId: string;
}

/**
 * Signs them in, or says why not yet: the site wants to know more about them first, it is only for
 * people who were invited, or this attempt is over and they start again. `given` is what they filled
 * in for an account that is new. Whoever used this browser as a guest keeps what they had.
 */
export const continueAs = Effect.fnUntraced(function* (proven: Proven, given: Stored = {}) {
  const { attemptId, email } = proven;
  const { join } = yield* accountSettings;
  const { release, visitor } = yield* Call;
  const fields = accountFields(release.definition);
  const guest = visitor?.guest ?? null;
  const { transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const person = yield* findPersonByEmail(email);
      // They have proven that it is their own address, so this tells them nothing about others.
      if (!person?.may_sign_in && join === "invited") return { is: "not_invited" } as const;
      if (Object.keys(missingFields(fields, person?.fields ?? given)).length) {
        yield* proveAttempt(attemptId, email);
        return { is: "details" } as const;
      }
      if (!(yield* useAttempt(attemptId))) return { is: "over" } as const;
      const account = yield* letIn(proven, person, given);
      const session = yield* startSession(account);
      if (guest !== null) yield* tell(accounts, "moved", { guest, account, email });
      return { is: "signed_in", cookies: [session, noAttempt] } as const;
    }),
  );
});

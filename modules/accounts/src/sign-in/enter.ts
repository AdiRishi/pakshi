import type { Stored } from "@repo/fields";
import { Call, Database, tell, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { isAsked, splitAbout } from "../fields/kinds.ts";
import { missingDetails } from "../fields/required.ts";
import { savePerson } from "../people/change.ts";
import { asAccount } from "../people/create.ts";
import { canSignIn } from "../people/may-sign-in.ts";
import { findPerson, type PersonRow } from "../people/rows.ts";
import { whoIsThere } from "../sessions/sessions.ts";
import { letIn } from "./let-in.ts";

const registration = Effect.fnUntraced(function* (id: string) {
  const person = yield* findPerson(id);
  if (!person || !(yield* canSignIn(person))) return null;
  const { definition } = (yield* Call).release;
  const fields = missingDetails(definition, person);
  // A rollback can restore a required field that only staff can fill in.
  if (!Object.values(fields).every(isAsked)) return null;
  return { person, fields, timeZone: definition.timeZone };
});

export const pendingRegistration = Effect.gen(function* () {
  const id = yield* whoIsThere;
  if (id === null) return null;
  const pending = yield* registration(id);
  if (!pending || (pending.person.joined_at !== null && !Object.keys(pending.fields).length))
    return null;
  return pending;
});

export type SignIn =
  | { readonly id: string; readonly kind: "verified" }
  | {
      readonly id: string;
      readonly kind: "details";
      readonly version: PersonRow["version"];
      readonly answers: Stored;
    };

export const enter = Effect.fn("accounts.enter")(function* (attempt: SignIn, language: string) {
  const { id } = attempt;
  const current = yield* registration(id);
  if (!current) return "over";
  const { person, fields } = current;
  const needsDetails = Object.keys(fields).length > 0;
  if (needsDetails && (attempt.kind === "verified" || attempt.version !== person.version)) {
    if (person.unfinished_since !== null) {
      const { sql } = yield* Database;
      yield* sql`UPDATE accounts SET unfinished_since = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`;
    }
    return "details";
  }
  let ready = person;
  if (needsDetails && attempt.kind === "details") {
    const next = splitAbout(attempt.answers);
    ready = yield* savePerson(id, ({ fields: before }) =>
      Effect.succeed({ ...next.about, fields: { ...before, ...next.fields } }),
    );
  }
  const account = yield* asAccount(ready);
  yield* letIn(account, language);
  const guest = (yield* Call).visitor?.guest ?? null;
  yield* tell(accounts, "moved", { guest, account: id, email: account.email });
  return "signed_in";
}, transaction);

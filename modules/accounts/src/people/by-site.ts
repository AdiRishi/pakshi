import type { InputOf } from "@repo/module/contract";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { updatePerson } from "./change.ts";
import { addPerson, asAccount, writtenEmail } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { describeRow, findAccount, findPersonByEmail, noAccount } from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

/** Gives an account to somebody, with these values if they had none. */
const makeAccount = Effect.fnUntraced(function* (person: Input<"add">["person"], email: string) {
  const known = yield* findPersonByEmail(email);
  if (known?.may_sign_in) return { row: known, isNew: false };
  const { email: _, ...values } = person;
  if (known) return { row: yield* updatePerson(known.id, values, { letIn: true }), isNew: true };
  const { row, isNew } = yield* addPerson(person, { needsEmail: true });
  // Somebody else may have added them meanwhile, also without an account.
  return isNew ? { row, isNew } : { row: yield* updatePerson(row.id, {}, { letIn: true }), isNew };
});

export const addAccount = Effect.fnUntraced(function* ({ person, invite }: Input<"add">) {
  const { row, isNew } = yield* makeAccount(person, writtenEmail(person["email"]) ?? "");
  const account = yield* asAccount(row);
  // Whoever had one knows how to sign in, and code can run twice.
  if (invite && isNew) yield* emailInvitation(account, invite);
  return yield* describeRow(account);
});

export const updateAccount = Effect.fnUntraced(function* ({ id, changes }: Input<"update">) {
  if (!(yield* findAccount(id))) return yield* noAccount(id);
  return yield* describeRow(yield* asAccount(yield* updatePerson(id, changes)));
});

import type { InputOf } from "@repo/module/contract";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { updatePerson } from "./change.ts";
import { addPerson, asAccount, writtenEmail } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { describeRow, findAccount, findPerson, findPersonByEmail, noAccount } from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

/**
 * Gives an account to somebody. The site may pass on what a visitor typed, who hasn't proven that the
 * address is theirs. So the values only fill in what staff haven't written down.
 */
const makeAccount = Effect.fnUntraced(function* (person: Input<"add">["person"], email: string) {
  const known = yield* findPersonByEmail(email);
  if (known?.may_sign_in) return { row: known, isNew: false };
  const { email: _, ...values } = person;
  if (known)
    return {
      row: yield* updatePerson(known.id, values, { letIn: true, onlyMissing: true }),
      isNew: true,
    };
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

const noAccountYet = Effect.fnUntraced(function* (id: string) {
  if (!(yield* findPerson(id))) return yield* noAccount(id);
  return yield* new Refusal({
    code: "not_found",
    message: `${id} is somebody without an account.`,
    fix: "Add them with site.system.accounts.add and their email address first, or let staff change them.",
    says: forStaff.said("person.noAccount"),
  });
});

export const updateAccount = Effect.fnUntraced(function* ({ id, changes }: Input<"update">) {
  if (!(yield* findAccount(id))) return yield* noAccountYet(id);
  return yield* describeRow(yield* asAccount(yield* updatePerson(id, changes)));
});

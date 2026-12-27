import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { aboutFields, accountFields, isAsked } from "../fields/kinds.ts";
import { checkRequired, missingDetails } from "../fields/required.ts";
import { updatePerson } from "./change.ts";
import { addPerson, asAccount, refuseBlocked, writtenEmail } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { canSignIn, isBlocked } from "./may-sign-in.ts";
import { describeOwn, describeRow, findPersonByEmail, findCurrentAccount } from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

/**
 * Gives an account to somebody. The site may pass on what a visitor typed, who hasn't proven that the
 * address is theirs. So the values only fill in what staff haven't written down.
 */
const makeAccount = Effect.fnUntraced(function* (
  { person, isSomebodyElse = false }: Input<"add">,
  email: string,
) {
  const { email: _, ...values } = person;
  const known = yield* findPersonByEmail(email);
  if (known?.may_sign_in && (yield* canSignIn(known))) {
    if (known.invited_at === null || known.joined_at !== null) {
      yield* checkRequired(known);
      return { row: known, isNew: false };
    }
    const missing = missingDetails((yield* Call).release.definition, known);
    if (!Object.keys(missing).length) return { row: known, isNew: false };

    const answers = Object.fromEntries(
      Object.entries(values).filter(([name]) => Object.hasOwn(missing, name)),
    );
    const row = yield* updatePerson(known.id, answers, {
      account: "update",
      onlyMissing: true,
      version: String(known.version),
    });
    return { row, isNew: false };
  }
  if (!isSomebodyElse && (yield* isBlocked(email))) return yield* refuseBlocked;
  if (known)
    return {
      row: yield* updatePerson(known.id, values, { account: "add", onlyMissing: true }),
      isNew: true,
    };
  const { row, isNew } = yield* addPerson(person, { needsEmail: true });
  // Somebody else may have added them meanwhile, also without an account.
  return isNew
    ? { row, isNew }
    : { row: yield* updatePerson(row.id, {}, { account: "add" }), isNew };
});

export const addAccount = Effect.fnUntraced(function* (asked: Input<"add">) {
  const { person, invite } = asked;
  const { row, isNew } = yield* makeAccount(asked, writtenEmail(person["email"]) ?? "");
  const account = yield* asAccount(row);
  // Whoever had one knows how to sign in, and code can run twice.
  if (invite && isNew) yield* emailInvitation(account, invite);
  return yield* describeRow(account);
});

export const updateAccount = Effect.fnUntraced(function* ({ id, changes }: Input<"update">) {
  return yield* describeRow(yield* updatePerson(id, changes, { account: "update" }));
});

/** What people change on a page of the site, about themselves. */
export const saveOwnAccount = Effect.fnUntraced(function* ({ changes }: Input<"save">) {
  const account = yield* findCurrentAccount;
  if (!account) return yield* new Refusal({ code: "signed_out", message: "Nobody is signed in." });
  const { definition } = (yield* Call).release;
  const own = accountFields(definition);
  const theirs = new Set([
    ...Object.keys(aboutFields(definition)),
    ...Object.keys(own).filter((name) => own[name] && isAsked(own[name])),
  ]);
  const other = Object.keys(changes).find((name) => !theirs.has(name));
  if (other !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `People can't change ${other} of their own account.`,
      fix: `Change it with site.system.accounts.update once your code has checked who asks.`,
    });
  return yield* describeOwn(yield* updatePerson(account.id, changes));
});

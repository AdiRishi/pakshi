import { isNothing, needsValue, storedOr, type Stored } from "@repo/fields";
import type { Files } from "@repo/files";
import { Call, Database, Events, type RuleBroken } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { accountFields, isAsked, type AccountFields } from "../fields/kinds.ts";
import { GuestMoves } from "../hooks.ts";
import { newAccount } from "../people/create.ts";
import { accountSettings, findByEmail, type AccountRow } from "../people/rows.ts";
import { startSession } from "../sessions/sessions.ts";
import { noAttempt, proveAttempt, useAttempt, usedTwice } from "./attempt.ts";

/** What follows once somebody has shown that an address is theirs. */
type Next =
  | { readonly is: "signed_in"; readonly cookies: readonly NewCookie[] }
  /** The site wants to know more about them first. */
  | { readonly is: "details" }
  | { readonly is: "not_invited" }
  /** This attempt can't go on, so they start again. */
  | { readonly is: "over" };

/** The fields that somebody has to fill in before they can go on. */
export const missingFields = (fields: AccountFields, stored: Stored): AccountFields =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([name, field]) =>
        isAsked(field) && needsValue(field) && isNothing(storedOr(name, field, stored)),
    ),
  );

/** Signs in with everything that belongs to it: a new account, and what the guest had before. */
const enter = Effect.fnUntraced(function* (
  attemptId: string,
  account: Pick<AccountRow, "id" | "email">,
  makeAccount: readonly Statement<object>[],
) {
  const { batch } = yield* Database;
  const guest = (yield* Call).visitor?.guest ?? null;
  const session = yield* startSession(account.id);
  yield* batch([
    ...(yield* useAttempt(attemptId)),
    ...makeAccount,
    ...session.statements,
    ...(guest === null ? [] : yield* (yield* GuestMoves).move(guest, account)),
  ]);
  const next: Next = { is: "signed_in", cookies: [session.cookie, noAttempt] };
  return next;
});

const enterAs = Effect.fnUntraced(function* (
  attemptId: string,
  email: string,
  account: AccountRow | null,
  given: Stored,
) {
  if (account) return yield* enter(attemptId, account, []);
  const { row, statements } = yield* newAccount({ email, name: null, fields: given });
  return yield* enter(attemptId, row, statements);
});

/**
 * Goes on once somebody has shown that an address is theirs. `given` is what they filled in for an
 * account that is new.
 */
export const continueAs = Effect.fnUntraced(function* (
  attemptId: string,
  email: string,
  given: Stored = {},
) {
  const { join } = yield* accountSettings;
  const fields = accountFields((yield* Call).release.definition);
  const step = Effect.gen(function* (): Effect.gen.Return<
    Next,
    RuleBroken | SqlError,
    Database | Call | Events | Files | GuestMoves
  > {
    const account = yield* findByEmail(email);
    // They have proven that it is their own address, so this tells them nothing about others.
    if (!account && join === "invited") return { is: "not_invited" };
    if (Object.keys(missingFields(fields, account?.fields ?? given)).length) {
      yield* proveAttempt(attemptId, email);
      return { is: "details" };
    }
    return yield* enterAs(attemptId, email, account, given);
  });
  const again = (broken: RuleBroken) => {
    // The same address in another window was faster. The second time finds that account.
    if (broken.rule === "accounts.email") return step;
    // The attempt was used already, or the account was deleted in this moment.
    if (broken.rule === usedTwice || broken.kind === "foreign")
      return Effect.succeed<Next>({ is: "over" });
    return Effect.die(broken);
  };
  return yield* step.pipe(
    Effect.catchTag("RuleBroken", again),
    Effect.catchTags({ RuleBroken: Effect.die, SqlError: Effect.die }),
  );
});

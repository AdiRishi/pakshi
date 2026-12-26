import { isNothing, needsValue, storedOr, type Stored } from "@repo/fields";
import type { Files } from "@repo/files";
import { Call, Database, Events, type Refusal, type RuleBroken } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { accountFields, isAsked, type AccountFields } from "../fields/kinds.ts";
import { GuestMoves } from "../hooks.ts";
import { accountSettings, findPersonByEmail, type PersonRow } from "../people/rows.ts";
import { startSession } from "../sessions/sessions.ts";
import { noAttempt, proveAttempt, useAttempt, usedTwice } from "./attempt.ts";
import { joinedTwice, letIn, type SomebodyThere } from "./let-in.ts";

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

/** Somebody in this browser who has shown that an address is theirs. */
interface Proven extends SomebodyThere {
  readonly attemptId: string;
}

/** Signs in with everything that belongs to it: a new account, and what the guest had before. */
const enter = Effect.fnUntraced(function* (
  proven: Proven,
  person: PersonRow | null,
  given: Stored,
) {
  const { batch } = yield* Database;
  const guest = (yield* Call).visitor?.guest ?? null;
  const { id, statements } = yield* letIn(proven, person, given);
  const session = yield* startSession(id);
  yield* batch([
    ...(yield* useAttempt(proven.attemptId)),
    ...statements,
    ...session.statements,
    ...(guest === null ? [] : yield* (yield* GuestMoves).move(guest, { id, email: proven.email })),
  ]);
  const next: Next = { is: "signed_in", cookies: [session.cookie, noAttempt] };
  return next;
});

/** Goes on with them. `given` is what they filled in for an account that is new. */
export const continueAs = Effect.fnUntraced(function* (proven: Proven, given: Stored = {}) {
  const { attemptId, email } = proven;
  const { join } = yield* accountSettings;
  const fields = accountFields((yield* Call).release.definition);
  const step = Effect.gen(function* (): Effect.gen.Return<
    Next,
    Refusal | RuleBroken | SqlError,
    Database | Call | Events | Files | GuestMoves
  > {
    const person = yield* findPersonByEmail(email);
    // They have proven that it is their own address, so this tells them nothing about others.
    if (!person?.may_sign_in && join === "invited") return { is: "not_invited" };
    if (Object.keys(missingFields(fields, person?.fields ?? given)).length) {
      yield* proveAttempt(attemptId, email);
      return { is: "details" };
    }
    return yield* enter(proven, person, given);
  });
  const again = (broken: RuleBroken) => {
    // The same address in another window was faster. The second time finds that account.
    if (broken.rule === "accounts.email" || broken.rule === joinedTwice) return step;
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

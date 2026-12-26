import { domainsIn, isOpenTo, type Join } from "@repo/definition";
import { inboxOf } from "@repo/definition/values";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { PersonRow } from "./rows.ts";

type Known = Pick<PersonRow, "email" | "may_sign_in" | "is_exception" | "blocked_at">;

/** Nobody can sign in on a site whose accounts are gone, and everybody's stay as they are. */
const joinOf = Effect.map(
  Call,
  ({ release }): Join => release.definition.accounts?.join ?? "invited",
);

/**
 * Whether a person can sign in, also for the first time. The site can have closed its doors since they
 * began, so this is asked each time.
 */
export function maySignIn(join: Join, { email, may_sign_in, is_exception, blocked_at }: Known) {
  if (email === null || blocked_at !== null) return false;
  if (isOpenTo(join, email)) return true;
  return may_sign_in && (join === "invited" || is_exception);
}

/** Whether somebody who is blocked reads this mailbox, maybe with another address. */
export const isBlocked = Effect.fnUntraced(function* (email: string) {
  const { sql } = yield* Database;
  const [found] = yield* sql`SELECT 1 FROM accounts_blocked_inboxes
    WHERE inbox = ${inboxOf(email)}`;
  return found !== undefined;
});

/** An account that is there already goes on, also if somebody who is blocked reads its mailbox. */
export const canSignIn = Effect.fnUntraced(function* (person: Known) {
  const { email, may_sign_in: hasAccount } = person;
  if (email === null || !maySignIn(yield* joinOf, person)) return false;
  return hasAccount || !(yield* isBlocked(email));
});

/** Whether somebody whom the site doesn't know yet can come with this address. */
export const canCome = Effect.fnUntraced(function* (email: string) {
  return isOpenTo(yield* joinOf, email) && !(yield* isBlocked(email));
});

/** The same for everybody in `accounts` who has an account. */
export const isAccount = Effect.gen(function* () {
  const { sql } = yield* Database;
  const domains = domainsIn(yield* joinOf);
  const has = sql`accounts.may_sign_in = 1 AND accounts.blocked_at IS NULL`;
  if (!domains) return has;
  return sql`${has} AND (accounts.is_exception = 1 OR EXISTS (
    SELECT 1 FROM json_each(${JSON.stringify(domains)})
    WHERE substr(accounts.email, -length(value) - 1) = '@' || value))`;
});

/** Whether somebody with this address needs staff or the site's code to let them in. */
export const needsInvitation = (email: string | null) =>
  Effect.map(joinOf, (join) => email !== null && !isOpenTo(join, email));

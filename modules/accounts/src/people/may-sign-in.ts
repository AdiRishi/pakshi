import { domainsIn, isOpenTo, type Join } from "@repo/definition";
import { inboxOf } from "@repo/definition/values";
import { Call, Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { requiredInSql } from "../fields/required.ts";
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

const readBlocks = rowsOf(Schema.Struct({ inbox: Schema.String }));

export const blockedInboxes = Effect.fnUntraced(function* (inboxes: readonly string[]) {
  const { sql } = yield* Database;
  return yield* readBlocks(sql`SELECT DISTINCT inbox FROM accounts_blocked_inboxes
    WHERE ${isOneOf(sql, "inbox", inboxes)}`);
});

/** Whether somebody who is blocked reads this mailbox, maybe with another address. */
export const isBlocked = (email: string) =>
  Effect.map(blockedInboxes([inboxOf(email)]), (rows) => rows.length > 0);

/** An account that is there already goes on, also if somebody who is blocked reads its mailbox. */
export const canSignIn = Effect.fnUntraced(function* (person: PersonRow) {
  const { email, may_sign_in: hasAccount } = person;
  const join = yield* joinOf;
  if (join === "app") return person.user_id !== null;
  if (email === null || person.user_id !== null || !maySignIn(join, person)) return false;
  return hasAccount || !(yield* isBlocked(email));
});

/** Whether somebody whom the site doesn't know yet can come with this address. */
export const canCome = Effect.fnUntraced(function* (email: string) {
  return isOpenTo(yield* joinOf, email) && !(yield* isBlocked(email));
});

const isAtOneOf = (domains: readonly string[]) =>
  Effect.map(
    Database,
    ({ sql }) => sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(domains)})
      WHERE substr(accounts.email, -length(value) - 1) = '@' || value)`,
  );

/** Accounts complete under this release, including those that have yet to sign in. */
export const isAccount = Effect.gen(function* () {
  const { sql } = yield* Database;
  const join = yield* joinOf;
  if (join === "app") return sql`accounts.user_id IS NOT NULL`;
  const domains = domainsIn(join);
  const required = requiredInSql((yield* Call).release.definition, sql);
  const has = sql.and([
    sql`accounts.user_id IS NULL AND accounts.may_sign_in = 1 AND accounts.blocked_at IS NULL`,
    ...required.map(({ missing }) => sql`NOT (${missing})`),
  ]);
  if (!domains) return has;
  return sql`${has} AND (accounts.is_exception = 1 OR ${yield* isAtOneOf(domains)})`;
});

const readCount = rowsOf(Schema.Struct({ count: Schema.Int }));
/** How many have an address and no account, and can't get one before somebody invites them. */
export const countUninvited = Effect.gen(function* () {
  const { sql } = yield* Database;
  const join = yield* joinOf;
  if (join === "anyone" || join === "app") return 0;
  const [found] = yield* readCount(sql`SELECT count(*) AS count FROM accounts
    WHERE email IS NOT NULL AND may_sign_in = 0 AND blocked_at IS NULL
      AND unfinished_since IS NULL AND NOT ${yield* isAtOneOf(domainsIn(join) ?? [])}`);
  return found?.count ?? 0;
});

/** Whether somebody with this address needs staff or the site's code to let them in. */
export const needsInvitation = (email: string | null) =>
  Effect.map(joinOf, (join) => email !== null && !isOpenTo(join, email));

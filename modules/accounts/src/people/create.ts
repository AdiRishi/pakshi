import { inEnglish } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import {
  checkLocked,
  inside,
  namedFiles,
  problemAt,
  readAll,
  refuseProblems,
  type Reason,
  type Stored,
  type Values,
  withHiddenAmounts,
} from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Events, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { aboutFields, accountFields, splitAbout } from "../fields/kinds.ts";
import { missingDetails } from "../fields/required.ts";
import { StoredFields } from "../fields/values.ts";
import { timeText } from "../sessions/sessions.ts";
import { forStaff } from "../texts/staff/index.ts";
import { needsInvitation } from "./may-sign-in.ts";
import { checkJoins, tellReferencesChanged } from "./opens.ts";
import {
  cleanEmail,
  foldedPerson,
  describeRow,
  findPersonByEmail,
  type PersonRow,
} from "./rows.ts";

/** Which files a person uses from now on. */
export const useFiles = (id: string, stored: Stored) =>
  Effect.map(Files, (files) => files.use({ collection: "accounts", id }, namedFiles(stored)));

export const encodeFields = (stored: Stored) =>
  Effect.orDie(Schema.encodeEffect(StoredFields)(stored));

/** Tells the site about a person who can sign in from now on. */
export const tellCreated = Effect.fnUntraced(function* (account: PersonRow) {
  const missing = missingDetails((yield* Call).release.definition, account);
  return yield* (yield* Events).save("account.created", {
    needsDetails: Object.keys(missing).length > 0,
    account: yield* describeRow(account, "event"),
  });
});

export const refuseBlocked = staffRefusal("not_allowed", forStaff.said("person.blocked"));

/** The person and what saves them. The batch breaks the rule `accounts.email` if there is one. */
export const newPerson = Effect.fnUntraced(function* (
  person: Omit<
    PersonRow,
    | "user_id"
    | "id"
    | "created_at"
    | "updated_at"
    | "version"
    | "invited_at"
    | "is_exception"
    | "blocked_at"
    | "unfinished_since"
  >,
  userId: string | null = null,
) {
  const { sql } = yield* Database;
  const now = timeText(yield* Clock.currentTimeMillis);
  const row: PersonRow = {
    ...person,
    user_id: userId,
    id: crypto.randomUUID(),
    created_at: now,
    updated_at: now,
    version: 1,
    invited_at: null,
    is_exception: userId === null && person.may_sign_in && (yield* needsInvitation(person.email)),
    blocked_at: null,
    unfinished_since: null,
  };
  const { id, email, name, phone, language, fields } = row;
  const { email_proven, may_sign_in, is_exception, created_at, joined_at } = row;
  const statements: readonly Statement<object>[] = [
    sql`INSERT INTO accounts
        (id, user_id, email, name, phone, language, fields, email_proven, may_sign_in, is_exception,
          created_at, updated_at, joined_at, folded)
      VALUES (${id}, ${userId}, ${email}, ${name}, ${phone}, ${language}, ${yield* encodeFields(fields)},
        ${Number(email_proven)}, ${Number(may_sign_in)}, ${Number(is_exception)}, ${created_at},
        ${created_at}, ${joined_at}, ${foldedPerson(row)})`,
    ...(yield* useFiles(id, fields)),
    ...(may_sign_in ? yield* tellCreated(row) : []),
  ];
  return { row, statements };
});

export const problemWithEmail = (reason: Reason) => problemAt(inside([], "email", {}), reason);

const isTaken = forStaff.said("address.taken");
export const addressTaken = staffRefusal("duplicate", isTaken, {
  fields: ["email"],
  problems: [
    {
      field: "email",
      path: "email",
      label: "Email",
      message: inEnglish(isTaken),
      says: isTaken,
    },
  ],
});

/** The same person, as somebody who has an address to sign in with. */
export const asAccount = Effect.fnUntraced(function* (row: PersonRow) {
  const { email } = row;
  if (email !== null) return { ...row, email };
  return yield* staffRefusal("invalid", forStaff.said("person.noEmail"), { fields: ["email"] });
});

/** An address as somebody wrote it, or `null` if they wrote none. */
export function writtenEmail(email: Json | undefined) {
  if (email === undefined || email === null) return null;
  // Anything else than a text is a wrong address, and not a missing one.
  return cleanEmail(Predicate.isString(email) ? email : JSON.stringify(email)) || null;
}

/** Whoever is in the list has something that staff can find them by. */
export const checkFindable = ({
  email,
  name,
  phone,
}: Pick<PersonRow, "email" | "name" | "phone">) =>
  (email ?? name ?? phone)
    ? Effect.void
    : staffRefusal("invalid", forStaff.said("person.nameless"));

/**
 * Saves somebody new. With an address they have an account from now on, unless `hasAccount` is false.
 * Without one, their required fields can wait. Whoever has this address already comes back as they are.
 */
export const addPerson = Effect.fnUntraced(function* (
  values: Values,
  {
    needsEmail,
    hasAccount = true,
  }: { readonly needsEmail: boolean; readonly hasAccount?: boolean },
) {
  const { definition } = (yield* Call).release;
  const own = accountFields(definition);
  const { email: written, ...others } = values;
  const email = writtenEmail(written);
  const maySignIn = email !== null && hasAccount;
  // Before the transaction, because this saves the files.
  const { stored, problems } = yield* readAll(
    { ...aboutFields(definition), ...own },
    yield* withHiddenAmounts(own, others, {}),
  );
  yield* refuseProblems("accounts", [
    ...(email === null && needsEmail ? [problemWithEmail({ is: "required" })] : []),
    ...(email !== null && !isEmailAddress(email)
      ? [problemWithEmail({ is: "badly written", format: "email" })]
      : []),
    ...problems.filter(({ reason }) => maySignIn || reason.is !== "required"),
  ]);
  const { about, fields } = splitAbout(stored);
  yield* checkLocked(own, {}, fields, { mayBring: true });
  const person = { email, name: null, phone: null, language: null, ...about };
  yield* checkFindable(person);

  const { sql, batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      yield* checkJoins({}, fields);
      const known = email === null ? null : yield* findPersonByEmail(email);
      if (known && known.unfinished_since === null) return { row: known, isNew: false };
      // Somebody proved the address and hasn't told the site about themselves yet. They sign in again.
      if (known) yield* sql`DELETE FROM accounts WHERE id = ${known.id}`;
      const { row, statements } = yield* newPerson({
        ...person,
        fields,
        email_proven: false,
        may_sign_in: maySignIn,
        joined_at: null,
      });
      yield* batch(statements);
      yield* tellReferencesChanged({}, row);
      return { row, isNew: true };
    }),
  );
});

import { isAddress } from "@repo/email";
import {
  checkLocked,
  inside,
  keyOf,
  namedFiles,
  problemAt,
  readAll,
  refuseProblems,
  textOf,
  type Reason,
  type Stored,
  type Values,
  withHiddenAmounts,
} from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { StoredFields } from "../fields/values.ts";
import { emailInvitation, type Inviting } from "./invitation.ts";
import { cleanEmail, describeRow, findByEmail, type AccountRow } from "./rows.ts";

export const longestName = 200;

export const nameField = { kind: "text", optional: true, maxLength: longestName } as const;

/** Takes the name out of the values that were read together with the site's own fields. */
export function splitName(stored: Stored) {
  const { [keyOf("name", nameField)]: name = null, ...fields } = stored;
  return { name: textOf(name).trim() || null, fields };
}

/** Which files an account uses from now on. */
export const useFiles = (id: string, stored: Stored) =>
  Effect.map(Files, (files) => files.use({ collection: "accounts", id }, namedFiles(stored)));

/** A new account, and whether its owner hears about it. */
export interface Adding {
  readonly person: Values;
  readonly invite: Inviting | null;
}

export interface Person {
  readonly email: string;
  readonly name: string | null;
  readonly fields: Stored;
}

/** The account and what saves it. The batch breaks the rule `accounts.email` if there is one. */
export const newAccount = Effect.fnUntraced(function* ({ email, name, fields }: Person) {
  const { sql } = yield* Database;
  const row: AccountRow = {
    id: crypto.randomUUID(),
    email: cleanEmail(email),
    name,
    fields,
    created_at: yield* Clock.currentTimeMillis,
  };
  const text = yield* Effect.orDie(Schema.encodeEffect(StoredFields)(fields));
  const statements: readonly Statement<object>[] = [
    sql`INSERT INTO accounts (id, email, name, fields, created_at)
      VALUES (${row.id}, ${row.email}, ${name}, ${text}, ${row.created_at})`,
    ...(yield* useFiles(row.id, fields)),
    ...(yield* (yield* Events).save("account.created", { account: yield* describeRow(row) })),
  ];
  return { row, statements };
});

/** What is wrong with the address of a new account. */
const problemWith = (email: string): Reason | undefined =>
  email
    ? isAddress(email)
      ? undefined
      : { is: "badly written", format: "email" }
    : { is: "required" };

const readPerson = Effect.fnUntraced(function* (person: Values, email: string) {
  const { email: _, ...values } = person;
  const own = accountFields((yield* Call).release.definition);
  const { stored, problems } = yield* readAll(
    { name: nameField, ...own },
    yield* withHiddenAmounts(own, values, {}),
  );
  const wrong = problemWith(email);
  yield* refuseProblems("accounts", [
    ...(wrong ? [problemAt(inside([], "email", {}), wrong)] : []),
    ...problems,
  ]);
  const { name, fields } = splitName(stored);
  yield* checkLocked(own, {}, fields, { mayBring: true });
  return { email, name, fields };
});

/** The account with this email, made now unless there is one. */
export const findOrAdd = Effect.fnUntraced(function* (values: Values) {
  const email = Predicate.isString(values.email) ? cleanEmail(values.email) : "";
  const known = yield* findByEmail(email);
  if (known) return { row: known, isNew: false };

  // Before the transaction, because this saves the files.
  const person = yield* readPerson(values, email);
  const { batch, transaction } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      // Somebody else can have made it meanwhile.
      const other = yield* findByEmail(email);
      if (other) return { row: other, isNew: false };
      const { row, statements } = yield* newAccount(person);
      yield* batch(statements);
      return { row, isNew: true };
    }),
  );
});

/** For somebody who hasn't signed in yet, as `site.accounts.add` does. */
export const addAccount = Effect.fnUntraced(function* ({ person, invite }: Adding) {
  const { row, isNew } = yield* findOrAdd(person);
  // Whoever had one knows how to sign in, and code can run twice.
  if (invite && isNew) yield* emailInvitation(row.email, invite);
  return yield* describeRow(row);
});

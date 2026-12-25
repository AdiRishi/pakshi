import type { Json } from "@repo/definition";
import { isAddress } from "@repo/email";
import { namedFiles, readAll, refuseProblems, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Events, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { StoredFields } from "../fields/values.ts";
import { cleanEmail, describeRow, findByEmail, type AccountRow } from "./rows.ts";

export const longestName = 200;

const refused = (field: string, message: string) =>
  new Refusal({ code: "invalid", message, fields: [field] });

/** Reads the name of a person, or `undefined` if nothing says one. */
export const readName = Effect.fnUntraced(function* (name: Json | undefined) {
  if (name === undefined) return undefined;
  if (name !== null && !Predicate.isString(name))
    return yield* refused("name", "accounts.name needs a text.");
  const trimmed = name?.trim() ?? "";
  if (trimmed.length > longestName)
    return yield* refused("name", `accounts.name can have ${longestName} characters.`);
  return trimmed || null;
});

/** Which files an account uses from now on. */
export const useFiles = (id: string, stored: Stored) =>
  Effect.map(Files, (files) => files.use({ collection: "accounts", id }, namedFiles(stored)));

export interface Person {
  readonly email: string;
  readonly name: string | null;
  readonly fields: Stored;
}

/** The account and what saves it. The batch breaks the rule `accounts.email` if there is one. */
export const newAccount = Effect.fnUntraced(function* ({ email, name, fields }: Person) {
  const { sql } = yield* Database;
  const row: AccountRow = { id: crypto.randomUUID(), email: cleanEmail(email), name, fields };
  const text = yield* Effect.orDie(Schema.encodeEffect(StoredFields)(fields));
  const now = yield* Clock.currentTimeMillis;
  const statements: readonly Statement<object>[] = [
    sql`INSERT INTO accounts (id, email, name, fields, created_at)
      VALUES (${row.id}, ${row.email}, ${name}, ${text}, ${now})`,
    ...(yield* useFiles(row.id, fields)),
    ...(yield* (yield* Events).save("account.created", { account: yield* describeRow(row) })),
  ];
  return { row, statements };
});

/** For somebody who hasn't signed in yet, as `site.accounts.add` does. */
export const addAccount = Effect.fnUntraced(function* (person: { readonly [name: string]: Json }) {
  const { email = null, name, ...values } = person;
  if (!Predicate.isString(email) || !isAddress(cleanEmail(email)))
    return yield* refused("email", "accounts.email needs an email address.");
  const known = yield* findByEmail(email);
  if (known) return yield* describeRow(known);

  const { stored, problems } = yield* readAll(
    accountFields((yield* Call).release.definition),
    values,
  );
  yield* refuseProblems("accounts", problems);

  const { batch } = yield* Database;
  const { row, statements } = yield* newAccount({
    email,
    name: (yield* readName(name)) ?? null,
    fields: stored,
  });
  return yield* batch(statements).pipe(
    Effect.andThen(describeRow(row)),
    Effect.catchTag("RuleBroken", (broken) =>
      Effect.flatMap(findByEmail(email), (other) =>
        // Two at the same moment, and the other one was first.
        broken.rule === "accounts.email" && other ? describeRow(other) : Effect.die(broken),
      ),
    ),
  );
});

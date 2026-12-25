import type { Json } from "@repo/definition";
import { isAddress } from "@repo/email";
import { Files } from "@repo/files";
import { Call, Database, Events, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { refusalFor } from "../fields/faults.ts";
import { accountFields, needsValue } from "../fields/kinds.ts";
import { filesIn, readValues, StoredFields, type Fault, type Stored } from "../fields/values.ts";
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

export const refuseUnknown = Effect.fnUntraced(function* (names: readonly string[]) {
  const known = Object.keys(accountFields((yield* Call).release.definition));
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined)
    return yield* refused(
      unknown,
      `accounts has no ${unknown}. It has ${["name", ...known].join(", ")}.`,
    );
});

/** Which files an account uses from now on. */
export const useFiles = Effect.fnUntraced(function* (id: string, stored: Stored) {
  const fields = accountFields((yield* Call).release.definition);
  return (yield* Files).use({ collection: "accounts", id }, filesIn(fields, stored));
});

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

  yield* refuseUnknown(Object.keys(values));
  const { release, files } = yield* Call;
  const fields = accountFields(release.definition);
  const { stored, faults } = yield* readValues(fields, values, files);
  const missing = Object.entries(fields).flatMap(([field, definition]): [string, Fault][] =>
    needsValue(definition) && !(field in values) ? [[field, { is: "missing" }]] : [],
  );
  const wrong = new Map([...missing, ...faults]);
  if (wrong.size) return yield* refusalFor(wrong);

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

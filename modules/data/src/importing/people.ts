import { aboutFields, Accounts } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { type Fields } from "@repo/definition";
import { isEmailAddress } from "@repo/definition/values";
import { inside, problemAt, refuseProblems } from "@repo/fields";
import { ask, Call, Database, Refusal, rowsOf, type Thing } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { ImportedEntry, ImportInput, ImportOutput } from "../contract/importing.ts";
import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** What `pakshi import` calls the people. No collection can have this name. */
export const people = "accounts";
export const allPeople: Thing = {
  kind: "collection",
  collection: people,
  id: people,
  name: forStaff.said("people"),
  fields: {},
  needs: "people.read",
};

const readImported = rowsOf(
  Schema.Struct({ id: Schema.String, source: Schema.String, account: Schema.String }),
);

/** What a file about people takes. What is missing there can wait until they sign in. */
export const openPeople = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { accounts: settings, languages, timeZone } = (yield* Call).release.definition;
  if (!settings)
    return yield* new Refusal({
      code: "invalid",
      message: "This site has no accounts.",
      fix: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
    });
  const fields: Fields = {
    email: { kind: "text", format: "email" },
    ...aboutFields({ languages }),
    ...settings.fields,
  };
  const known = yield* readImported(sql`SELECT entry AS id, source, account_id AS account
    FROM pakshi_imported WHERE collection = ${people}`);
  const there = yield* (yield* Accounts).describe(known.map(({ account }) => account));
  return {
    made: "people" as const,
    unique: [["email"]],
    moderated: false,
    owner: null,
    fields,
    hasPages: false,
    languages,
    timeZone,
    entries: known.map(({ id, source, account }) => ({
      id,
      source,
      isPublished: true,
      // Somebody who is gone stays away.
      isStaffs: !there.has(account),
    })),
  };
});

export const savePerson = ({ languages: [row] }: ImportedEntry) =>
  Effect.flatMap(Accounts, ({ bringIn }) => bringIn(row?.values ?? {}));

export const savePeople = Effect.fnUntraced(function* (
  toSave: ImportInput<"import.save">["entries"],
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  for (const { entry, source } of toSave) {
    const id = yield* savePerson(entry);
    yield* sql`INSERT INTO pakshi_imported (collection, entry, source, saved_at, account_id)
      VALUES (${people}, ${entry.id}, ${source}, ${now}, ${id})
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_at = excluded.saved_at,
        account_id = excluded.account_id`;
  }
});

/** The ID of whom an address belongs to. Somebody whom the site doesn't know is added. */
const personAt = Effect.fnUntraced(function* (email: string) {
  return (yield* ask(accounts, "find_or_add", { email, name: null, phone: null, language: null }))
    .id;
});

/** Who may have a record in a collection with accounts, as the file has to say it. */
export function ownerIn({
  definition: { owned, whenAccountDeleted },
}: Collection): ImportOutput<"import.open">["owner"] {
  if (!owned) return null;
  return whenAccountDeleted === "keep" ? "optional" : "required";
}

/**
 * The values of a record with the IDs of people in the place of their addresses. Call it in the
 * transaction that saves the record, so that nobody is added without one.
 */
export const withPeople = Effect.fnUntraced(function* (
  collection: Collection,
  { account, languages: [row] }: ImportedEntry,
) {
  const values = row?.values ?? {};
  const named = [...collection.fields.values()].flatMap(({ name, field }) => {
    const address = values[name];
    return field.kind === "account" && Predicate.isString(address)
      ? [{ name, field, address }]
      : [];
  });
  yield* refuseProblems(
    collection.name,
    named.flatMap(({ name, field, address }) =>
      isEmailAddress(address)
        ? []
        : [problemAt(inside([], name, field), { is: "badly written", format: "email" })],
    ),
  );
  if (account !== undefined && !isEmailAddress(account))
    return yield* new Refusal({
      code: "invalid",
      message: `"${account}" is no email address.`,
      collection: collection.name,
    });
  if (account === undefined && ownerIn(collection) === "required")
    return yield* new Refusal({
      code: "invalid",
      message:
        "Each record belongs to somebody. Write their email address into the column account.",
      collection: collection.name,
    });
  const ids = yield* Effect.forEach(named, ({ name, address }) =>
    Effect.map(personAt(address), (id) => [name, id] as const),
  );
  const owner = account === undefined ? null : yield* personAt(account);
  return { owner, values: { ...values, ...Object.fromEntries(ids) } satisfies Row };
});

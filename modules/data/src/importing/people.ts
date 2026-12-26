import { aboutFields, Accounts } from "@repo/accounts";
import { type Fields } from "@repo/definition";
import { isEmailAddress } from "@repo/definition/values";
import { inside, problemAt, refuseProblems } from "@repo/fields";
import { Call, Database, Refusal, rowsOf, sign, type Thing } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { ImportedEntry, ImportInput, ImportOutput } from "../contract/importing.ts";
import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { people } from "../titles/references.ts";
import { importKey, type NamedPeople } from "./standing.ts";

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
    ...aboutFields({ languages, accounts: settings }),
    ...settings.fields,
  };
  const known = yield* readImported(sql`SELECT entry AS id, source, account_id AS account
    FROM pakshi_imported WHERE collection = ${people}`);
  const there = yield* (yield* Accounts).describe(known.map(({ account }) => account));
  return {
    made: "people" as const,
    key: Redacted.value(yield* importKey),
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

const readAccounts = rowsOf(Schema.Struct({ account: Schema.String }));

const readFields = rowsOf(Schema.Struct({ field: Schema.String }));
/** The references of a person that some import has named already, whatever became of them since. */
const findFilled = Effect.fnUntraced(function* (account: string) {
  const { sql } = yield* Database;
  const found = yield* readFields(sql`SELECT DISTINCT f.value AS field
    FROM pakshi_imported i, json_each(i.filled) f WHERE i.account_id = ${account}`);
  return new Set(found.map(({ field }) => field));
});

/**
 * Saves the person of a row, and gives their ID. A row that was imported before is still about whom it
 * was about then, whatever address they and others have by now. `isSame` says that nothing changed
 * about them, and `filled` which references they got from this row or an earlier one.
 */
export const savePerson = Effect.fnUntraced(function* ({ id, languages: [row] }: ImportedEntry) {
  const { sql } = yield* Database;
  const { bringIn, describe, versionOf } = yield* Accounts;
  const fields = (yield* Call).release.definition.accounts?.fields ?? {};
  const [known] = yield* readAccounts(sql`SELECT account_id AS account FROM pakshi_imported
    WHERE collection = ${people} AND entry = ${id}`);
  if (known && !(yield* describe([known.account])).has(known.account))
    return yield* new Refusal({
      code: "condition",
      message: "Somebody has deleted this person since they were imported, so they stay away.",
    });
  const before = known ? yield* versionOf(known.account) : null;
  const values = Object.entries(row?.values ?? {});
  const isReference = ([name]: (typeof values)[number]) => fields[name]?.kind === "reference";
  const account = yield* bringIn(
    Object.fromEntries(values.filter((one) => !isReference(one))),
    known?.account,
  );
  // A reference can open something, such as what a family has. If it is empty now, somebody took it away.
  const filled = yield* findFilled(account);
  const named = values.filter((one) => isReference(one) && one[1] !== null && !filled.has(one[0]));
  if (named.length) yield* bringIn(Object.fromEntries(named), account);
  return {
    account,
    filled: [...filled, ...named.map(([name]) => name)],
    isSame: before !== null && before === (yield* versionOf(account)),
  };
});

export const savePeople = Effect.fnUntraced(function* (
  toSave: ImportInput<"import.save">["entries"],
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  for (const { entry, source } of toSave) {
    const { account, filled } = yield* savePerson(entry);
    yield* sql`INSERT INTO pakshi_imported
        (collection, entry, source, saved_at, account_id, filled)
      VALUES (${people}, ${entry.id}, ${source}, ${now}, ${account}, ${JSON.stringify(filled)})
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_at = excluded.saved_at,
        account_id = excluded.account_id, filled = excluded.filled`;
  }
});

/** Who may have a record in a collection with accounts, as the file has to say it. */
export function ownerIn({
  definition: { owned, whenAccountDeleted },
}: Collection): ImportOutput<"import.open">["owner"] {
  if (!owned) return null;
  return whenAccountDeleted === "keep" ? "optional" : "required";
}

/** What an earlier import left of a row. */
export interface Before {
  readonly isThere: boolean;
  /** Whom it named then. */
  readonly named?: NamedPeople | undefined;
}

/** How `NamedPeople` calls the owner of a record. No field has this name. */
const owner = "accountId";

/**
 * Whom a row names, with their IDs in the place of their addresses. Call it in the transaction that
 * saves the record, so that nobody is added without one. `before` is whom it named last time. A cell
 * that still says the same is left out, because nobody has changed anything there: the person can have
 * another address by now, or be gone. So is a column that the file doesn't have.
 */
export const readPeople = Effect.fnUntraced(function* (
  collection: Collection,
  { account, languages: [row] }: ImportedEntry,
  { isThere, named: before = {} }: Before,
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
  if (Predicate.isString(account) && !isEmailAddress(account))
    return yield* new Refusal({
      code: "invalid",
      message: `"${account}" is no email address.`,
      collection: collection.name,
    });
  const isLeftOpen = account === undefined && isThere;
  if (!account && !isLeftOpen && ownerIn(collection) === "required")
    return yield* new Refusal({
      code: "invalid",
      message:
        "Each record belongs to somebody. Write their email address into the column account.",
      collection: collection.name,
    });
  const key = yield* importKey;
  const cells = [
    ...named.map(({ name, address }) => ({ name, address })),
    ...(account ? [{ name: owner, address: account }] : []),
  ].map((cell) => ({
    ...cell,
    hash: sign(key, JSON.stringify(["person", cell.address.toLowerCase()])),
  }));
  const { bringIn } = yield* Accounts;
  const isSame = (name: string, hash?: string) => before[name] === hash;
  const ids = new Map<string, string>();
  for (const { name, address, hash } of cells)
    if (!isSame(name, hash)) ids.set(name, yield* bringIn({ email: address }));
  const said: NamedPeople = Object.fromEntries(cells.map(({ name, hash }) => [name, hash]));
  const isInFile = (name: string) => (name === owner ? account !== undefined : name in values);
  return {
    // What the file doesn't have now can come back with the next one.
    named: {
      ...Object.fromEntries(Object.entries(before).filter(([name]) => !isInFile(name))),
      ...said,
    } satisfies NamedPeople,
    /** `undefined` if it stays with whom it belongs to. */
    owner: isLeftOpen || isSame(owner, said[owner]) ? undefined : (ids.get(owner) ?? null),
    values: Object.fromEntries(
      Object.entries(values).flatMap(([name, value]) => {
        if (said[name] === undefined) return [[name, value] as const];
        const id = ids.get(name);
        return id === undefined ? [] : [[name, id] as const];
      }),
    ) satisfies Row,
  };
});

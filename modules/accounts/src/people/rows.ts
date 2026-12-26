import type { Values } from "@repo/fields";
import { Call, Database, hash, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Fragment } from "effect/sql/Statement";

import type { Account } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { showValues, StoredFields } from "../fields/values.ts";
import { extendSession, sessionCondition } from "../sessions/sessions.ts";
import { forStaff } from "../texts/staff/index.ts";

export const AccountRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  fields: StoredFields,
  created_at: Schema.Int,
});
export type AccountRow = typeof AccountRow.Type;
/** The columns of `AccountRow`. */
export const accountColumns = "id, email, name, fields, created_at";

const SignedInRow = Schema.Struct({
  ...AccountRow.fields,
  session: Schema.String,
  signed_in_at: Schema.Int,
  expires_at: Schema.Int,
});
export type SignedInRow = typeof SignedInRow.Type;

/** Another one after every change, so that staff can't save over what they haven't seen. */
export const versionOf = ({ name, fields }: Pick<AccountRow, "name" | "fields">) =>
  hash(JSON.stringify([name, fields]));

/** The first column of an address book: one spelling for each address. */
export const cleanEmail = (email: string) => email.trim().toLowerCase();

const findRows = Effect.fnUntraced(function* (
  which: (sql: Database["Service"]["sql"]) => Fragment,
) {
  const { sql } = yield* Database;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AccountRow,
    execute: () => sql`SELECT ${sql.literal(accountColumns)} FROM accounts WHERE ${which(sql)}`,
  });
  return yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
});

export const findById = (id: string) =>
  Effect.map(
    findRows((sql) => sql`id = ${id}`),
    ([row]) => row ?? null,
  );
export const findByEmail = (email: string) =>
  Effect.map(
    findRows((sql) => sql`email = ${cleanEmail(email)}`),
    ([row]) => row ?? null,
  );
export const findByIds = (ids: readonly string[]) =>
  findRows((sql) => sql`id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);

/** The account of the visitor and their session, in one query, or `null` if nobody is signed in. */
export const findSignedIn = Effect.gen(function* () {
  const mine = yield* sessionCondition;
  if (mine === null) return null;
  const { sql } = yield* Database;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SignedInRow,
    execute: () => sql`SELECT accounts.*,
        accounts_sessions.id AS session, accounts_sessions.signed_in_at,
        accounts_sessions.expires_at
      FROM accounts_sessions JOIN accounts ON accounts.id = accounts_sessions.account_id
      WHERE ${mine}`,
  });
  const [row] = yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
  if (!row) return null;
  yield* extendSession({ id: row.session, expires_at: row.expires_at });
  return row;
});

const valuesIn = Effect.fnUntraced(function* (rows: readonly AccountRow[]) {
  const fields = accountFields((yield* Call).release.definition);
  return yield* showValues(
    fields,
    rows.map((row) => row.fields),
  );
});
const accountOf = ({ id, email, name }: AccountRow, values: Values = {}): Account => ({
  ...values,
  id,
  email,
  name,
});

/** Accounts as the site sees them. */
export const describeRows = (rows: readonly AccountRow[]) =>
  Effect.map(valuesIn(rows), (all) => rows.map((row, place) => accountOf(row, all[place])));
export const describeRow = (row: AccountRow) =>
  Effect.map(valuesIn([row]), ([values]) => accountOf(row, values));

export const noAccount = (id: string) =>
  new Refusal({
    code: "not_found",
    message: `There is no account ${id}.`,
    says: forStaff.said("person.gone"),
  });

/** What the definition says about accounts, or advice on how to have them. */
export const accountSettings = Effect.gen(function* () {
  const { accounts } = (yield* Call).release.definition;
  if (accounts) return accounts;
  return yield* new Refusal({
    code: "invalid",
    message: "This site has no accounts.",
    fix: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  });
});

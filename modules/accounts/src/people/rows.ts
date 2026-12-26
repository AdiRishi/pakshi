import type { Values } from "@repo/fields";
import { Call, Database, hash, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Fragment } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { showValues, StoredFields } from "../fields/values.ts";
import { extendSession, sessionCondition } from "../sessions/sessions.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Everybody whom the site knows, also somebody who only ordered and can't sign in. */
export const PersonRow = Schema.Struct({
  id: Schema.String,
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  phone: Schema.NullOr(Schema.String),
  /** One that the site had when it was chosen. */
  language: Schema.NullOr(Schema.String),
  fields: StoredFields,
  email_proven: Schema.BooleanFromBit,
  may_sign_in: Schema.BooleanFromBit,
  created_at: Schema.Int,
  /** When they first signed in, or `null` for somebody who never did. */
  joined_at: Schema.NullOr(Schema.Int),
});
export type PersonRow = typeof PersonRow.Type;
/** The columns of `PersonRow`. */
export const personColumns =
  "id, email, name, phone, language, fields, email_proven, may_sign_in, created_at, joined_at";

/** Somebody with an account, who always has an address to sign in with. */
export const AccountRow = Schema.Struct({ ...PersonRow.fields, email: Schema.String });
export type AccountRow = typeof AccountRow.Type;

const SignedInRow = Schema.Struct({
  ...AccountRow.fields,
  session: Schema.String,
  signed_in_at: Schema.Int,
  expires_at: Schema.Int,
});
export type SignedInRow = typeof SignedInRow.Type;

const contentOf = ({ email, name, phone, language, fields }: PersonRow) =>
  JSON.stringify([email, name, phone, language, fields]);
/** Another one after every change, so that staff can't save over what they haven't seen. */
export const versionOf = (row: PersonRow) => hash(contentOf(row));
export const isSame = (one: PersonRow, other: PersonRow) => contentOf(one) === contentOf(other);

/** The first column of an address book: one spelling for each address. */
export const cleanEmail = (email: string) => email.trim().toLowerCase();

type Which = (sql: Database["Service"]["sql"]) => Fragment;

const findRows = Effect.fnUntraced(function* <Row>(
  Result: Schema.Codec<Row, unknown>,
  which: Which,
) {
  const { sql } = yield* Database;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result,
    execute: () => sql`SELECT ${sql.literal(personColumns)} FROM accounts WHERE ${which(sql)}`,
  });
  return yield* find().pipe(Effect.catchTag("SchemaError", Effect.die));
});
const findPersonWhere = (which: Which) =>
  Effect.map(findRows(PersonRow, which), ([row]) => row ?? null);
const findAccountWhere = (which: Which) =>
  Effect.map(
    findRows(AccountRow, (sql) => sql`may_sign_in = 1 AND ${which(sql)}`),
    ([row]) => row ?? null,
  );

export const findPerson = (id: string) => findPersonWhere((sql) => sql`id = ${id}`);
export const findPersonByEmail = (email: string) =>
  findPersonWhere((sql) => sql`email = ${cleanEmail(email)}`);
export const findPeopleByIds = (ids: readonly string[]) =>
  findRows(PersonRow, (sql) => sql`id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);

export const findAccount = (id: string) => findAccountWhere((sql) => sql`id = ${id}`);
export const findAccountByEmail = (email: string) =>
  findAccountWhere((sql) => sql`email = ${cleanEmail(email)}`);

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

const shownAs = <Row extends PersonRow>(row: Row, values: Values = {}) => {
  const { id, name, phone, language } = row;
  const email: Row["email"] = row.email;
  return { ...values, id, email, name, phone, language };
};

const valuesIn = Effect.fnUntraced(function* (rows: readonly PersonRow[]) {
  const fields = accountFields((yield* Call).release.definition);
  return yield* showValues(
    fields,
    rows.map((row) => row.fields),
  );
});

/** People as the site sees them. */
export const describeRows = <Row extends PersonRow>(rows: readonly Row[]) =>
  Effect.map(valuesIn(rows), (all) => rows.map((row, place) => shownAs(row, all[place])));
export const describeRow = <Row extends PersonRow>(row: Row) =>
  Effect.map(valuesIn([row]), ([values]) => shownAs(row, values));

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

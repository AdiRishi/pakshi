import { foldText } from "@repo/definition";
import { foldedValues, type Values } from "@repo/fields";
import { Call, Database, isOneOf, Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Fragment } from "effect/sql/Statement";

import { accountFields } from "../fields/kinds.ts";
import { showValues, StoredFields } from "../fields/values.ts";
import { extendSession, sessionCondition, timeText } from "../sessions/sessions.ts";
import { forStaff } from "../texts/staff/index.ts";
import { isAccount } from "./may-sign-in.ts";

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
  created_at: Schema.String,
  updated_at: Schema.String,
  /** Another one after every change, so that staff can't save over what they haven't seen. */
  version: Schema.Int,
  /** When they first signed in, or `null` for somebody who never did. */
  joined_at: Schema.NullOr(Schema.Int),
  /** When the last invitation went out. */
  invited_at: Schema.NullOr(Schema.Int),
  /** Staff or the site's code let them in, although the site isn't open to their address. */
  is_exception: Schema.BooleanFromBit,
  /** Since when staff or the site's code keep them out, whatever else would let them in. */
  blocked_at: Schema.NullOr(Schema.Int),
  /** Since when they are signing in for the first time. `null` once they have answered everything. */
  unfinished_since: Schema.NullOr(Schema.Int),
});
export type PersonRow = typeof PersonRow.Type;
export function foldedPerson({ id, name, email, phone, language, fields }: PersonRow) {
  return JSON.stringify({
    ...foldedValues(fields),
    id: foldText(id),
    name: name && foldText(name),
    email: email && foldText(email),
    language: language && foldText(language),
    phone,
  });
}

/** The columns of `PersonRow`. */
export const personColumns =
  "id, email, name, phone, language, fields, email_proven, may_sign_in, created_at, updated_at, version, joined_at, invited_at, is_exception, blocked_at, unfinished_since";

/** Somebody with an account, who always has an address to sign in with. */
export const AccountRow = Schema.Struct({ ...PersonRow.fields, email: Schema.String });
export type AccountRow = typeof AccountRow.Type;

const SignedInRow = Schema.Struct({
  ...AccountRow.fields,
  token: Schema.String,
  signed_in_at: Schema.String,
  expires_at: Schema.String,
});
export type SignedInRow = typeof SignedInRow.Type;

/** Whether they have ever signed in, also with an address that they no longer have. */
export const hasSignedIn = ({ email_proven, joined_at }: PersonRow) =>
  email_proven || joined_at !== null;
/** Whose things other modules look for. */
export const ownerOf = ({ id, email, email_proven }: PersonRow) => ({
  account: id,
  proven: email_proven ? email : null,
});

/** Refuses if somebody has changed this person since that version. */
export const checkVersion = Effect.fnUntraced(function* (
  { version }: Pick<PersonRow, "version">,
  seen: string | undefined,
) {
  if (seen !== undefined && seen !== String(version))
    return yield* staffRefusal("condition", forStaff.said("person.changed"));
});

const whatStaffSee = ({
  email,
  name,
  phone,
  language,
  fields,
  may_sign_in,
  joined_at,
  blocked_at,
}: PersonRow) =>
  JSON.stringify([email, name, phone, language, fields, may_sign_in, joined_at, blocked_at]);
/** The same person after a change. The version stays if nothing is different. */
export const changedTo = Effect.fnUntraced(function* <Row extends PersonRow>(
  before: PersonRow,
  next: Row,
) {
  if (whatStaffSee(before) === whatStaffSee(next)) return next;
  return {
    ...next,
    version: before.version + 1,
    updated_at: timeText(yield* Clock.currentTimeMillis),
  };
});

/** The first column of an address book: one spelling for each address. */
export const cleanEmail = (email: string) => email.trim().toLowerCase();

type Which = (sql: Database["Service"]["sql"]) => Fragment;

const readPeople = rowsOf(PersonRow);
const readAccounts = rowsOf(AccountRow);
const readSignedIn = rowsOf(SignedInRow);

const peopleWhere = (which: Which) =>
  Effect.map(
    Database,
    ({ sql }) =>
      sql<object>`SELECT ${sql.literal(personColumns)} FROM accounts WHERE ${which(sql)}`,
  );
const findPersonWhere = (which: Which) =>
  Effect.map(Effect.flatMap(peopleWhere(which), readPeople), ([row]) => row ?? null);
const findAccountWhere = (which: Which) =>
  Effect.map(
    Effect.flatMap(
      Effect.flatMap(isAccount, (one) => peopleWhere((sql) => sql`${one} AND ${which(sql)}`)),
      readAccounts,
    ),
    ([row]) => row ?? null,
  );

export const findPerson = (id: string) => findPersonWhere((sql) => sql`id = ${id}`);
export const findPersonByEmail = (email: string) =>
  findPersonWhere((sql) => sql`email = ${cleanEmail(email)}`);
export const findPeopleByIds = (ids: readonly string[]) =>
  Effect.flatMap(
    peopleWhere((sql) => isOneOf(sql, "id", ids)),
    readPeople,
  );

export const findAccount = (id: string) => findAccountWhere((sql) => sql`id = ${id}`);
export const findAccountByEmail = (email: string) =>
  findAccountWhere((sql) => sql`email = ${cleanEmail(email)}`);

/** The account of the visitor and their session, in one query, or `null` if nobody is signed in. */
export const findSignedIn = Effect.gen(function* () {
  const mine = yield* sessionCondition;
  if (mine === null) return null;
  const { sql } = yield* Database;
  const [row] = yield* readSignedIn(sql`SELECT accounts.*,
      accounts_sessions.token, accounts_sessions.created_at AS signed_in_at,
      accounts_sessions.expires_at
    FROM accounts_sessions JOIN accounts ON accounts.id = accounts_sessions.account_id
    WHERE ${mine}`);
  if (!row) return null;
  yield* extendSession(row);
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

/** Somebody as they see themselves on the site, without what `visitor: "hidden"` keeps from them. */
export const describeOwn = Effect.fnUntraced(function* (row: AccountRow) {
  const fields = accountFields((yield* Call).release.definition);
  const all = Object.entries(yield* describeRow(row));
  const seen = all.filter(([name]) => fields[name]?.visitor !== "hidden");
  return { ...Object.fromEntries(seen), ...shownAs(row) };
});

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

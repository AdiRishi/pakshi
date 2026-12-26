import { newSecret } from "@repo/definition/values";
import { Call, Database, hash } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

const day = 86_400_000;
/** Somebody who comes back within this time stays signed in. */
const lifetime = 90 * day;
/** The longest that browsers allow. The session itself ends earlier if nobody uses it. */
const cookieSeconds = 400 * 86_400;

const Session = Schema.Struct({
  id: Schema.String,
  account_id: Schema.String,
  signed_in_at: Schema.Int,
  expires_at: Schema.Int,
});

const inDatabase = Effect.map(Database, ({ sql, batch }) => ({
  sql,
  batch,
  find: SqlSchema.findOneOption({
    Request: Schema.Struct({ id: Schema.String, now: Schema.Int }),
    Result: Session,
    execute: ({ id, now }) => sql`SELECT id, account_id, signed_in_at, expires_at
      FROM accounts_sessions WHERE id = ${id} AND expires_at > ${now}`,
  }),
}));

/** What a session is kept under. Whoever reads the database can't make the cookie from it. */
export const sessionIdOf = (secret: string) => hash(secret);

const currentId = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);

/** At most once a day, and after the answer, so that a page never waits for it. */
export const extendSession = Effect.fnUntraced(function* (session: {
  readonly id: string;
  readonly expires_at: number;
}) {
  const now = yield* Clock.currentTimeMillis;
  if (session.expires_at - now > lifetime - day) return;
  const { sql } = yield* Database;
  const { after } = yield* Call;
  after(
    sql`UPDATE accounts_sessions SET expires_at = ${now + lifetime} WHERE id = ${session.id}`.pipe(
      Effect.catch((error) => Effect.logWarning("A session was not extended", error)),
      Effect.asVoid,
    ),
  );
});

/** The visitor's session, or `null`. Without a cookie it costs nothing. */
export const findSession = Effect.gen(function* () {
  const id = yield* currentId;
  if (id === null) return null;
  const { find } = yield* inDatabase;
  const found = yield* find({ id, now: yield* Clock.currentTimeMillis }).pipe(
    Effect.catchTag("SchemaError", Effect.die),
  );
  if (Option.isNone(found)) return null;
  yield* extendSession(found.value);
  return found.value;
});

/** The part of a query that finds the visitor's session, or `null` if there is no cookie. */
export const sessionCondition = Effect.gen(function* () {
  const id = yield* currentId;
  if (id === null) return null;
  const { sql } = yield* Database;
  return sql`accounts_sessions.id = ${id}
    AND accounts_sessions.expires_at > ${yield* Clock.currentTimeMillis}`;
});

/** A session with a new secret, which nobody else can know. */
const newSession = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const secret = newSecret();
  const statement = sql`INSERT INTO accounts_sessions (id, account_id, signed_in_at, expires_at)
    VALUES (${yield* sessionIdOf(secret)}, ${accountId}, ${now}, ${now + lifetime})`;
  return { secret, statement };
});

/** Signs in, and ends the session that this browser had before. */
export const startSession = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const { secret, statement } = yield* newSession(accountId);
  const statements: readonly Statement<object>[] = [
    sql`DELETE FROM accounts_sessions WHERE id = ${yield* currentId}`,
    statement,
  ];
  const cookie: NewCookie = { kept: "session", value: secret, seconds: cookieSeconds };
  return { statements, cookie };
});

/** For tests: signs in without a code, and gives the value of the browser's cookie. */
export const simulatedSession = Effect.fnUntraced(function* (accountId: string) {
  const { secret, statement } = yield* newSession(accountId);
  yield* statement;
  return secret;
});

export const noSession: NewCookie = { kept: "session", value: null, seconds: 0 };

export const endSession = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_sessions WHERE id = ${yield* currentId}`;
});

export const endAllSessions = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_sessions WHERE account_id = ${accountId}`;
});

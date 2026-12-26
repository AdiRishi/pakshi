import { newSecret } from "@repo/definition/values";
import { Call, Database, hash, rowsOf } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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

const readSessions = rowsOf(Session);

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
  const { sql } = yield* Database;
  const [found] = yield* readSessions(sql`SELECT id, account_id, signed_in_at, expires_at
    FROM accounts_sessions
    WHERE id = ${id} AND expires_at > ${yield* Clock.currentTimeMillis}`);
  if (!found) return null;
  yield* extendSession(found);
  return found;
});

/** The part of a query that finds the visitor's session, or `null` if there is no cookie. */
export const sessionCondition = Effect.gen(function* () {
  const id = yield* currentId;
  if (id === null) return null;
  const { sql } = yield* Database;
  return sql`accounts_sessions.id = ${id}
    AND accounts_sessions.expires_at > ${yield* Clock.currentTimeMillis}`;
});

/** Signs in with a secret that nobody else can know, and ends the session that this browser had. */
export const startSession = Effect.fnUntraced(function* (accountId: string) {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const secret = newSecret();
  yield* batch([
    sql`DELETE FROM accounts_sessions WHERE id = ${yield* currentId}`,
    sql`INSERT INTO accounts_sessions (id, account_id, signed_in_at, expires_at)
      VALUES (${yield* sessionIdOf(secret)}, ${accountId}, ${now}, ${now + lifetime})`,
  ]);
  return { kept: "session", value: secret, seconds: cookieSeconds } satisfies NewCookie;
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

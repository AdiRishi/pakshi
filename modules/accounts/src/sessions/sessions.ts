import { epochMillis } from "@repo/definition/time";
import { Call, Database, deriveKey, isSignedBy, log, measure, rowsOf } from "@repo/module/runtime";
import type { NewCookie } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Fragment } from "effect/sql/Statement";

import { isAccount } from "../people/may-sign-in.ts";

const day = 86_400_000;
/** Somebody who comes back within this time stays signed in. */
export const sessionLasts = 90 * day;

const Session = Schema.Struct({
  token: Schema.String,
  account_id: Schema.String,
  expires_at: Schema.String,
});
type Session = typeof Session.Type;
const readSessions = rowsOf(Session);

/** Better Auth's key for visitors. Staff have another one, so neither can read the other's cookies. */
export const visitorKey = (key: Redacted.Redacted) => deriveKey(key, "visitors");

/**
 * The token of a session, out of its cookie. Better Auth has signed it, so nobody can make a cookie
 * from what is in the database.
 */
export function tokenIn(cookie: string, key: Redacted.Redacted) {
  const [, token = "", signature = ""] = /^(.+)\.([^.]+)$/u.exec(readEscaped(cookie)) ?? [];
  const written = Buffer.from(signature, "base64").toString("base64url");
  return isSignedBy(visitorKey(key), written, token) ? token : null;
}
export function readEscaped(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
}

const currentToken = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
/** As Better Auth writes a time. */
export const timeText = (time: number) => new Date(time).toISOString();

/** At most once a day, and after the answer, so that a page never waits for it. */
export const extendSession = Effect.fnUntraced(function* (
  session: Pick<Session, "token" | "expires_at">,
) {
  const now = yield* Clock.currentTimeMillis;
  if (epochMillis(session.expires_at) - now > sessionLasts - day) return;
  const { sql } = yield* Database;
  const { after } = yield* Call;
  after(
    sql`UPDATE accounts_sessions SET expires_at = ${timeText(now + sessionLasts)}
      WHERE token = ${session.token}`.pipe(
      Effect.catch((error) => log.warning("A session was not extended", error)),
      Effect.asVoid,
    ),
  );
});

/** Finds the visitor's session in `accounts_sessions`, or is `null` if there is no cookie. */
const anySession = Effect.gen(function* () {
  const token = yield* currentToken;
  if (token === null) return null;
  const { sql } = yield* Database;
  return sql`accounts_sessions.token = ${token}
    AND accounts_sessions.expires_at > ${timeText(yield* Clock.currentTimeMillis)}`;
});
/** The same for somebody who is signed in. Whoever hasn't answered the site's questions yet isn't. */
export const sessionCondition = Effect.gen(function* () {
  const mine = yield* anySession;
  if (mine === null) return null;
  const { sql } = yield* Database;
  return sql`${mine} AND EXISTS (SELECT 1 FROM accounts
    WHERE accounts.id = accounts_sessions.account_id AND accounts.joined_at IS NOT NULL AND ${yield* isAccount})`;
});

const readSession = Effect.fnUntraced(function* (mine: Fragment | null) {
  if (mine === null) return null;
  const { sql } = yield* Database;
  const [found] = yield* readSessions(sql`SELECT token, account_id, expires_at
    FROM accounts_sessions WHERE ${mine}`);
  return found ?? null;
});

/** The visitor's session, or `null`. Without a cookie it costs nothing. */
export const findSession = Effect.gen(function* () {
  const found = yield* readSession(yield* sessionCondition);
  if (found) yield* extendSession(found);
  return found;
});

/** Whose session this browser has, also if they haven't answered the site's questions yet. */
export const whoIsThere = Effect.gen(function* () {
  const found = yield* readSession(yield* anySession);
  return found?.account_id ?? null;
});

export const noSession: NewCookie = { kept: "session", value: null, seconds: 0 };

export const replaceSession = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_sessions WHERE token = ${yield* currentToken}`;
});

export const endSession = Effect.andThen(replaceSession, measure({ kind: "account.signed_out" }));

export const endAllSessions = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_sessions WHERE account_id = ${accountId}`;
  yield* measure({ kind: "account.signed_out" });
});

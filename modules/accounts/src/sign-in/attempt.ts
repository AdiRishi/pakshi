import { newSecret } from "@repo/definition/values";
import { readVisitorCookie } from "@repo/definition/wire";
import { Database, hash } from "@repo/module/runtime";
import type { NewCookie, Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

/** How long a code works, and how long somebody can take at Google. */
export const codeMinutes = 10;
/** How long somebody can take to fill in their details. */
const detailsMinutes = 60;
/** With eight digits, somebody who guesses is right once in twenty million tries. */
const mostTries = 5;

const Attempt = Schema.Struct({
  id: Schema.String,
  email: Schema.NullOr(Schema.String),
  code: Schema.NullOr(Schema.String),
  tries: Schema.Int,
  proven: Schema.BooleanFromBit,
  return_to: Schema.String,
});
/**
 * One browser that is signing in. Its cookie has the secret, so a code only works where somebody
 * asked for it, and one that was copied out of an email is worth nothing elsewhere.
 */
export type Attempt = typeof Attempt.Type;

export const noAttempt: NewCookie = { kept: "sign-in", value: null, seconds: 0 };

const newCode = () => {
  const [number = 0] = crypto.getRandomValues(new Uint32Array(1));
  return String(number % 100_000_000).padStart(8, "0");
};
export const readCode = (written: string) => written.replaceAll(/\D/gu, "");
/** In two groups, because that is easier to read and to type. */
export const showCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** Starts an attempt in this browser. The one that it had before no longer matters. */
export const startAttempt = Effect.fnUntraced(function* (email: string | null, returnTo: string) {
  const { sql } = yield* Database;
  const secret = newSecret();
  const code = newCode();
  const expires = (yield* Clock.currentTimeMillis) + codeMinutes * 60_000;
  const save = sql`INSERT INTO accounts_sign_ins (id, email, code, return_to, expires_at)
    VALUES (${yield* hash(secret)}, ${email}, ${email === null ? null : yield* hash(secret, code)},
      ${returnTo}, ${expires})`;
  return { secret, code, expires, save, cookie: keepAttempt(secret) };
});

/** Starts one that needs no code, for the browser that brings the secret. */
export const startProven = Effect.fnUntraced(function* (email: string, returnTo: string) {
  const { sql } = yield* Database;
  const secret = newSecret();
  const expiresAt = (yield* Clock.currentTimeMillis) + detailsMinutes * 60_000;
  yield* sql`INSERT INTO accounts_sign_ins (id, email, proven, return_to, expires_at)
    VALUES (${yield* hash(secret)}, ${email}, 1, ${returnTo}, ${expiresAt})`;
  return { secret, expiresAt };
});

/** From then on, the browser goes on with this attempt. */
export const keepAttempt = (secret: string): NewCookie => ({
  kept: "sign-in",
  value: secret,
  seconds: detailsMinutes * 60,
});

const columns = "id, email, code, tries, proven, return_to";

const secretIn = ({ headers, url }: Visit) => readVisitorCookie(headers, "sign-in", url);

/** The attempt of this browser, if it still has time. */
export const findAttempt = (visit: Visit) => {
  const secret = secretIn(visit);
  return secret === null ? Effect.succeed(null) : findBySecret(secret);
};

/** The attempt behind a secret, if it still has time. */
export const findBySecret = Effect.fnUntraced(function* (secret: string) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Attempt,
    execute: (id) => sql`SELECT ${sql.literal(columns)} FROM accounts_sign_ins
      WHERE id = ${id} AND expires_at > ${now}`,
  });
  const found = yield* Effect.orDie(find(yield* hash(secret)));
  return Option.isSome(found) ? { ...found.value, secret } : null;
});

export const hasTriesLeft = ({ tries }: Attempt) => tries < mostTries;

/**
 * Checks a code. The try counts before anybody knows whether it was right, so that many at the same
 * moment can't be more than the limit.
 */
export const tryCode = Effect.fnUntraced(function* (visit: Visit, code: string) {
  const secret = secretIn(visit);
  if (secret === null) return null;
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const count = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Attempt,
    execute: (id) => sql`UPDATE accounts_sign_ins SET tries = tries + 1
      WHERE id = ${id} AND expires_at > ${now} AND tries < ${mostTries} AND code IS NOT NULL
      RETURNING ${sql.literal(columns)}`,
  });
  const found = Option.getOrNull(yield* Effect.orDie(count(yield* hash(secret))));
  if (!found) return null;
  return { attempt: found, isRight: found.code === (yield* hash(secret, code)) };
});

/** Remembers that this browser has shown whose address it is, until it has given its details. */
export const proveAttempt = Effect.fnUntraced(function* (id: string, email: string) {
  const { sql } = yield* Database;
  const expires = (yield* Clock.currentTimeMillis) + detailsMinutes * 60_000;
  yield* Effect.orDie(sql`UPDATE accounts_sign_ins
    SET proven = 1, email = ${email}, code = NULL, expires_at = ${expires} WHERE id = ${id}`);
});

/** Ends an attempt in the batch that signs somebody in. A second batch with the same one fails. */
export const useAttempt = Effect.fnUntraced(function* (id: string) {
  const { sql, guard } = yield* Database;
  const statements: readonly Statement<object>[] = [
    guard(
      usedTwice,
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM accounts_sign_ins WHERE id = ${id})`,
    ),
    sql`DELETE FROM accounts_sign_ins WHERE id = ${id}`,
  ];
  return statements;
});
export const usedTwice = "accounts sign-in used";

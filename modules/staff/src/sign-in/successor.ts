import { createOTP } from "@better-auth/utils/otp";
import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, hash, rowsOf, staffRefusal, transaction } from "@repo/module/runtime";
import { generateRandomString } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { countAttempt } from "../browser/attempts.ts";
import { Browser } from "../browser/browser.ts";
import type { signIn } from "../contract/index.ts";
import { cleanName } from "../own/name.ts";
import { Signatures } from "../signatures.ts";
import { readMember } from "../team/member.ts";
import { forStaff } from "../texts/staff/index.ts";
import { codeDigest } from "./codes.ts";
import { linkIsOver } from "./links.ts";
import { checkNewPassword, newHash } from "./password.ts";

const read = rowsOf(
  Schema.Struct({
    id: Schema.String,
    email: Schema.String,
    member: Schema.String,
    existing: Schema.BooleanFromBit,
    issued: Schema.Int,
    secret: Schema.NullOr(Schema.String),
  }),
);

export const openSuccessor = Effect.fnUntraced(function* (token: string) {
  const { sql } = yield* Database;
  const [found] = yield* read(sql`SELECT s.id, c.email, c.member, c.existing, s.issued, s.secret
    FROM staff_successors s JOIN staff_succession c ON c.id = s.claim
    JOIN staff_setup ON c.ownership = staff_setup.ownership AND c.revision = access_revision
    WHERE token = ${yield* hash(token)} AND expires > ${yield* Clock.currentTimeMillis}
    AND objection IS NULL`);
  if (!found) return yield* linkIsOver();
  return found;
});

export const readSuccession = Effect.fnUntraced(function* ({
  token,
}: InputOf<typeof signIn, "read_succession">) {
  const { email, existing } = yield* openSuccessor(token);
  return { email, existing };
});

export const prepareSuccessor = Effect.fnUntraced(function* (
  input: InputOf<typeof signIn, "prepare_successor">,
) {
  const { id, email, existing } = yield* openSuccessor(input.token);
  if (existing) return yield* linkIsOver();
  const name = yield* cleanName(input.name);
  yield* checkNewPassword(input.password);
  const password = yield* newHash;
  const { lock } = yield* Signatures;
  const secret = generateRandomString(32);
  const address = createOTP(secret).url((yield* Call).release.definition.name, email);
  const recoveryCodes = Array.from(
    { length: 10 },
    () => generateRandomString(5) + "-" + generateRandomString(5),
  );
  const enrollment = newSecret();
  const encrypted = yield* lock(secret);
  const codes = yield* lock(JSON.stringify(recoveryCodes));
  yield* countAttempt(email);
  const { sql } = yield* Database;
  const [prepared] = yield* sql`UPDATE staff_successors SET password = ${password}, name = ${name},
    secret = ${encrypted}, codes = ${codes}, enrollment = ${yield* hash(enrollment)}
    WHERE id = ${id} AND token IS NOT NULL AND expires > ${yield* Clock.currentTimeMillis} RETURNING id`;
  if (!prepared) return yield* linkIsOver();

  return { address, recoveryCodes, enrollment };
});

export const confirmSuccessor = Effect.fnUntraced(function* ({
  token,
  code,
  enrollment,
}: InputOf<typeof signIn, "confirm_successor">) {
  const { id, member, secret } = yield* openSuccessor(token);
  if (!secret) return yield* linkIsOver();
  const { sql } = yield* Database;
  const proof = yield* hash(enrollment);
  const [attempt] = yield* sql`UPDATE staff_successors SET attempts = attempts + 1
    WHERE id = ${id} AND enrollment = ${proof} AND attempts < 10 RETURNING id`;
  if (!attempt) return yield* linkIsOver();
  const otp = createOTP(yield* (yield* Signatures).unlock(secret));
  if (!(yield* Effect.promise(() => otp.verify(code.replaceAll(/\s/gu, "")))))
    return yield* staffRefusal("invalid", forStaff.said("code.wrong"), { fields: ["code"] });
  const used = yield* codeDigest(member, code);
  const now = yield* Clock.currentTimeMillis;
  const [accepted] = yield* sql`UPDATE staff_successors SET token = NULL, enrollment = NULL,
    used = ${used}, accepted = ${now}
    WHERE id = ${id} AND enrollment = ${proof} AND secret = ${secret} AND expires > ${now} RETURNING id`;
  if (!accepted) return yield* linkIsOver();
});

export const acceptSuccession = Effect.fnUntraced(function* ({
  token,
}: InputOf<typeof signIn, "accept_succession">) {
  const person = yield* readMember;
  if (!person || person.isDeveloper || person.mustConnect || (yield* Browser).asRole !== null)
    return yield* staffRefusal("signed_out", forStaff.said("signInFirst"));
  yield* transaction(
    Effect.gen(function* () {
      const { id, existing, member, email, issued } = yield* openSuccessor(token);
      const { sql } = yield* Database;
      const now = yield* Clock.currentTimeMillis;
      const after = new Date(Math.max(issued, now - 10 * 60_000)).toISOString();
      if (!existing || member !== person.id || email !== person.email) return yield* linkIsOver();
      const [accepted] =
        yield* sql`UPDATE staff_successors SET token = NULL, accepted = ${now}, session = ${person.session}
      WHERE id = ${id} AND EXISTS (SELECT 1 FROM staff_sessions WHERE id = ${person.session}
        AND userId = ${member} AND createdAt >= ${after} AND NOT forDeveloper) RETURNING id`;
      if (!accepted) return yield* staffRefusal("signed_out", forStaff.said("signInFirst"));
    }),
  );
});

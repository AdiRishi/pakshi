import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import type { own } from "../contract/index.ts";
import { explainCode } from "../sign-in/sign-in.ts";
import { Member } from "../team/member.ts";
import { checkOwnPassword } from "./settings.ts";

const isConnected = () =>
  staffRefusal("duplicate", {
    en: "An authenticator app is already connected. Disconnect it first.",
    fr: "Une application d'authentification est déjà reliée. Dissociez-la d'abord.",
  });

export const connect = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "connect_authenticator">,
) {
  const { ask } = yield* Browser;
  const { name } = (yield* Call).release.definition;
  if ((yield* Member).hasAuthenticator) return yield* isConnected();
  yield* checkOwnPassword(input.password, "password");
  const answer = yield* ask((api, headers) =>
    api.enableTwoFactor({
      body: { password: input.password, method: "totp", issuer: name },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.orDie);
  if (answer.method !== "totp") return yield* Effect.die(new Error("Better Auth chose emails."));
  return { address: answer.totpURI, recoveryCodes: answer.backupCodes };
});

export const confirm = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "confirm_authenticator">,
) {
  const { ask } = yield* Browser;
  const { sql } = yield* Database;
  const { id, hasAuthenticator } = yield* Member;
  // Else somebody with their session could try codes here, where nothing counts them.
  if (hasAuthenticator) return yield* isConnected();
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ token: Schema.String }),
    execute: () => sql`SELECT token FROM staff_sessions WHERE userId = ${id}`,
  });
  const before = JSON.stringify((yield* read()).map(({ token }) => token));
  yield* ask((api, headers) =>
    api.verifyTOTP({
      body: { code: input.code.replaceAll(/\s/gu, "") },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.catchTag("AuthRefused", explainCode));
  // Better Auth has just replaced the session of this browser. Any other only knows the password.
  yield* sql`DELETE FROM staff_sessions WHERE token IN (SELECT value FROM json_each(${before}))`;
});

export const disconnect = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "disconnect_authenticator">,
) {
  const { ask } = yield* Browser;
  yield* checkOwnPassword(input.password, "password");
  yield* ask((api, headers) =>
    api.disableTwoFactor({
      body: { password: input.password },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.orDie);
});

export const renewRecoveryCodes = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "renew_recovery_codes">,
) {
  const { ask } = yield* Browser;
  yield* checkOwnPassword(input.password, "password");
  const { backupCodes } = yield* ask((api, headers) =>
    api.generateBackupCodes({
      body: { password: input.password },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.orDie);
  return { recoveryCodes: backupCodes };
});

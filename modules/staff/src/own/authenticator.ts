import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Browser } from "../browser/browser.ts";
import { explainCode } from "../sign-in/sign-in.ts";
import { Member } from "../team/member.ts";
import { checkOwnPassword } from "./settings.ts";

export const connect = Effect.fn("staff.connect_authenticator")(function* (input: {
  readonly password: string;
}) {
  const { ask } = yield* Browser;
  const { name } = (yield* Call).release.definition;
  if ((yield* Member).hasAuthenticator)
    return yield* staffRefusal("duplicate", {
      en: "An authenticator app is already connected. Disconnect it first.",
      fr: "Une application d'authentification est déjà reliée. Dissociez-la d'abord.",
    });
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

export const confirm = Effect.fn("staff.confirm_authenticator")(function* (input: {
  readonly code: string;
}) {
  const { ask } = yield* Browser;
  const { sql } = yield* Database;
  const { id } = yield* Member;
  yield* ask((api, headers) =>
    api.verifyTOTP({
      body: { code: input.code.replaceAll(/\s/gu, "") },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.catchTag("AuthRefused", explainCode));
  // Better Auth has just replaced the session of this browser. Any other only knows the password.
  yield* sql`DELETE FROM staff_sessions WHERE userId = ${id} AND secondStep = 0`.pipe(Effect.orDie);
  return null;
});

export const disconnect = Effect.fn("staff.disconnect_authenticator")(function* (input: {
  readonly password: string;
}) {
  const { ask } = yield* Browser;
  const { sql } = yield* Database;
  const { id } = yield* Member;
  yield* checkOwnPassword(input.password, "password");
  yield* ask((api, headers) =>
    api.disableTwoFactor({
      body: { password: input.password },
      headers,
      returnHeaders: true,
    }),
  ).pipe(Effect.orDie);
  yield* sql`UPDATE staff_sessions SET secondStep = 0 WHERE userId = ${id}`.pipe(Effect.orDie);
  return null;
});

export const renewRecoveryCodes = Effect.fn("staff.renew_recovery_codes")(function* (input: {
  readonly password: string;
}) {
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

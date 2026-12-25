import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { countAttempt } from "../browser/attempts.ts";
import { Browser, type AuthRefused } from "../browser/browser.ts";
import { readKnownBrowser, rememberBrowser } from "../browser/known-browser.ts";
import type { signIn } from "../contract/index.ts";
import { Member } from "../team/member.ts";

/** The same for an address that nobody has, which Better Auth also takes as long to refuse. */
const wrongPassword = () =>
  staffRefusal("invalid", {
    en: "The email address or the password isn't right.",
    fr: "L'adresse e-mail ou le mot de passe n'est pas correct.",
  });

/** Better Auth makes a new session each time, so nobody can choose the session of another person. */
export const signInWithPassword = Effect.fnUntraced(function* (email: string, password: string) {
  const { ask } = yield* Browser;
  const answer = yield* ask((api, headers) =>
    api.signInEmail({ body: { email, password }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", wrongPassword));
  if ("twoFactorRedirect" in answer) return { needsCode: true };
  yield* rememberBrowser(answer.user.id);
  return { needsCode: false };
});

export const start = Effect.fnUntraced(function* (input: InputOf<typeof signIn, "start">) {
  const email = input.email.trim().toLowerCase();
  const attempt = yield* countAttempt(email);
  const signedIn = yield* signInWithPassword(email, input.password);
  // Somebody who knows the password must not get endless codes to guess, so this one still counts.
  if (!signedIn.needsCode) yield* attempt.forgive;
  return signedIn;
});

/**
 * Better Auth stops all codes for an account for 15 minutes after ten wrong ones, which protects six
 * digits from a thief with the password. It must not stop the person themselves, so a browser that
 * they have used starts again from zero. It has a count of its own.
 */
const unlockForKnownBrowser = Effect.gen(function* () {
  const { sql } = yield* Database;
  const known = yield* readKnownBrowser;
  if (known)
    yield* sql`UPDATE staff_authenticators SET failedVerificationCount = 0, lockedUntil = NULL
      WHERE userId = ${known.userId}`;
});

/** What Better Auth says about a code, in words. */
export const explainCode = ({ code }: AuthRefused) => {
  switch (code) {
    case "INVALID_TWO_FACTOR_COOKIE":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return staffRefusal("signed_out", {
        en: "Start again with your email address and your password.",
        fr: "Recommencez avec votre adresse e-mail et votre mot de passe.",
      });
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return staffRefusal("too_many", {
        en: "There were too many wrong codes. Wait 15 minutes, or choose a new password.",
        fr: "Il y a eu trop de codes faux. Attendez 15 minutes, ou choisissez un nouveau mot de passe.",
      });
    default:
      return staffRefusal(
        "invalid",
        {
          en: "This code isn't right. Use the newest one that the app shows.",
          fr: "Ce code n'est pas correct. Utilisez le dernier que l'application affiche.",
        },
        { fields: ["code"] },
      );
  }
};

/** Checks a code from the app, or a recovery code, which works once. */
const verify = Effect.fnUntraced(function* (text: string) {
  const { ask } = yield* Browser;
  const code = text.replaceAll(/\s/gu, "");
  return yield* ask((api, headers) => {
    const request = { body: { code }, headers, returnHeaders: true } as const;
    return /^\d+$/u.test(code) ? api.verifyTOTP(request) : api.verifyBackupCode(request);
  });
});

/** The second step, for whoever connected an authenticator app. */
export const finish = Effect.fnUntraced(function* ({ code }: InputOf<typeof signIn, "finish">) {
  const attempt = yield* countAttempt(null);
  yield* unlockForKnownBrowser;
  const { user } = yield* verify(code).pipe(Effect.catchTag("AuthRefused", explainCode));
  yield* attempt.forgive;
  yield* rememberBrowser(user.id);
});

/** Refuses unless this is a code of whoever is signed in, who sends it with what they ask for. */
export const checkCode = Effect.fnUntraced(function* (code: string) {
  // Better Auth counts wrong codes only while somebody signs in.
  const attempt = yield* countAttempt((yield* Member).email);
  yield* verify(code).pipe(
    Effect.catchTag("AuthRefused", () =>
      staffRefusal(
        "second_step",
        {
          en: "This code isn't right. Use the newest one that the app shows.",
          fr: "Ce code n'est pas correct. Utilisez le dernier que l'application affiche.",
        },
        { fields: ["code"] },
      ),
    ),
  );
  yield* attempt.forgive;
});

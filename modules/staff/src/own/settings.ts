import { Database, staffRefusal, type TextLanguage } from "@repo/module/runtime";
import { hashPassword } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { countAttempt } from "../browser/attempts.ts";
import { Browser } from "../browser/browser.ts";
import { areasOf } from "../contract/roles.ts";
import { checkNewPassword, replacePassword } from "../sign-in/password.ts";
import { Member } from "../team/member.ts";
import { cleanName } from "./name.ts";

export const me = Effect.map(Member, (member) => ({
  id: member.id,
  name: member.name,
  email: member.email,
  role: member.role,
  areas: areasOf[member.role],
  getsEmails: member.getsEmails,
  language: member.language,
  hasAuthenticator: member.hasAuthenticator,
  passedSecondStep: member.passedSecondStep,
}));

export const signOut = Effect.gen(function* () {
  const { ask } = yield* Browser;
  yield* ask((api, headers) => api.signOut({ headers, returnHeaders: true })).pipe(Effect.orDie);
  return null;
});

export const saveSettings = Effect.fn("staff.save_settings")(function* (input: {
  readonly name: string;
  readonly getsEmails: boolean;
}) {
  const { sql } = yield* Database;
  const { id } = yield* Member;
  const name = yield* cleanName(input.name);
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* sql`UPDATE staff_users SET name = ${name}, getsEmails = ${input.getsEmails ? 1 : 0},
    updatedAt = ${now} WHERE id = ${id}`.pipe(Effect.orDie);
  return null;
});

export const chooseLanguage = Effect.fn("staff.choose_language")(function* ({
  language,
}: {
  readonly language: TextLanguage;
}) {
  const { sql } = yield* Database;
  const { id } = yield* Member;
  yield* sql`UPDATE staff_users SET language = ${language} WHERE id = ${id}`.pipe(Effect.orDie);
  return null;
});

/** Asks for the password again, so that an open computer isn't enough. The guesses are counted. */
export const checkOwnPassword = Effect.fnUntraced(function* (password: string, field: string) {
  const { ask } = yield* Browser;
  const attempt = yield* countAttempt((yield* Member).email);
  yield* ask(async (api, headers) => ({
    response: await api.verifyPassword({ body: { password }, headers }),
  })).pipe(
    Effect.catchTag("AuthRefused", () =>
      staffRefusal(
        "invalid",
        { en: "This isn't your password.", fr: "Ce n'est pas votre mot de passe." },
        { fields: [field] },
      ),
    ),
  );
  yield* attempt.forgive;
});

export const changePassword = Effect.fn("staff.change_password")(function* (input: {
  readonly current: string;
  readonly next: string;
}) {
  const { batch } = yield* Database;
  const { id, session } = yield* Member;
  yield* checkNewPassword(input.next, "next");
  yield* checkOwnPassword(input.current, "current");
  const hash = yield* Effect.promise(() => hashPassword(input.next));
  yield* batch(yield* replacePassword(id, hash, session)).pipe(Effect.orDie);
  return null;
});

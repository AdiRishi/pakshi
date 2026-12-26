import type { InputOf } from "@repo/module/contract";
import { Database, needsAuthenticator, staffRefusal } from "@repo/module/runtime";
import { hashPassword } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { countAttempt } from "../browser/attempts.ts";
import { Browser } from "../browser/browser.ts";
import type { own } from "../contract/index.ts";
import { checkNewPassword, replacePassword } from "../sign-in/password.ts";
import { Member } from "../team/member.ts";
import { cleanName } from "./name.ts";

export const me = Effect.map(Member, (member) => ({
  id: member.id,
  name: member.name,
  email: member.email,
  role: member.role,
  permissions: member.permissions,
  getsEmails: member.getsEmails,
  language: member.language,
  hasAuthenticator: member.hasAuthenticator,
  isDeveloper: member.isDeveloper,
  needsAuthenticator: needsAuthenticator(member.permissions),
}));

export const signOut = Effect.gen(function* () {
  const { ask } = yield* Browser;
  yield* ask((api, headers) => api.signOut({ headers, returnHeaders: true })).pipe(Effect.orDie);
});

export const saveSettings = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "save_settings">,
) {
  const { sql } = yield* Database;
  const { id } = yield* Member;
  const name = yield* cleanName(input.name);
  const now = new Date(yield* Clock.currentTimeMillis).toISOString();
  yield* sql`UPDATE staff_users SET name = ${name}, getsEmails = ${input.getsEmails ? 1 : 0},
    updatedAt = ${now} WHERE id = ${id}`;
});

export const chooseLanguage = Effect.fnUntraced(function* ({
  language,
}: InputOf<typeof own, "choose_language">) {
  const { sql } = yield* Database;
  const { id } = yield* Member;
  yield* sql`UPDATE staff_users SET language = ${language} WHERE id = ${id}`;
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

export const changePassword = Effect.fnUntraced(function* (
  input: InputOf<typeof own, "change_password">,
) {
  const { batch } = yield* Database;
  const { id } = yield* Member;
  const { ask } = yield* Browser;
  yield* checkNewPassword(input.next, "next");
  yield* checkOwnPassword(input.current, "current");
  const hash = yield* Effect.promise(() => hashPassword(input.next));
  yield* batch(yield* replacePassword(id, hash));
  // Also this browser gets a new session, because a stranger may have a copy of the old one.
  yield* ask((api, headers) =>
    api.openSession({ body: { userId: id }, headers, returnHeaders: true }),
  ).pipe(Effect.orDie);
});

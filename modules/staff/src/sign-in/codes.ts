import { Email } from "@repo/email";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import { Signatures } from "../signatures.ts";
import { Member } from "../team/member.ts";
import { guessedEmail } from "./guessed-email.ts";

const most = 10;
const minutes = 15;
/** Better Auth takes a code for half a minute before and after its own. */
const codeLasts = 2 * 60_000;

/** Checks a code from the app, or a recovery code, which works once by itself. */
export const verify = Effect.fnUntraced(function* (text: string) {
  const { ask } = yield* Browser;
  const code = text.replaceAll(/\s/gu, "");
  return yield* ask((api, headers) => {
    const request = { body: { code }, headers, returnHeaders: true } as const;
    return /^\d+$/u.test(code) ? api.verifyTOTP(request) : api.verifyBackupCode(request);
  });
});

/** Whether this is the first time that somebody uses a right code. Another one has the same digits. */
export const useOnce = Effect.fnUntraced(function* (userId: string, text: string) {
  const { sql } = yield* Database;
  const code = yield* (yield* Signatures).sign(`code ${userId} ${text.replaceAll(/\s/gu, "")}`);
  const until = (yield* Clock.currentTimeMillis) + codeLasts;
  const [used] = yield* sql`INSERT INTO staff_used_codes (user_id, code, until)
    VALUES (${userId}, ${code}, ${until}) ON CONFLICT DO NOTHING RETURNING code`;
  return used !== undefined;
});

const Attempt = Schema.Struct({ wrong: Schema.Int, locked_until: Schema.NullOr(Schema.Int) });

const stopped = () =>
  staffRefusal("too_many", {
    en: `There were too many wrong codes. Wait ${minutes} minutes and try again.`,
    fr: `Il y a eu trop de codes faux. Attendez ${minutes} minutes, puis réessayez.`,
  });

const tellThem = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  if (!definition.email) return;
  const { email } = yield* Member;
  yield* (yield* Email).sendToStaff({
    to: email,
    texts: guessedEmail(definition.name),
    secret: false,
  });
});

/**
 * Refuses unless this is a code of whoever is signed in, who sends it with what they ask for. Whoever
 * guesses has their session, so it counts for the person, from whatever network the guesses come.
 */
export const checkCode = Effect.fnUntraced(function* (code: string) {
  const { id } = yield* Member;
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  // It counts first, so that many guesses at the same moment can't all pass.
  const count = SqlSchema.findNonEmpty({
    Request: Schema.Void,
    Result: Attempt,
    execute: () => sql`INSERT INTO staff_code_attempts (user_id, wrong) VALUES (${id}, 1)
      ON CONFLICT (user_id) DO UPDATE SET
        wrong = CASE WHEN locked_until <= ${now} THEN 1 ELSE wrong + 1 END,
        locked_until = CASE WHEN locked_until <= ${now} THEN NULL ELSE locked_until END
      RETURNING wrong, locked_until`,
  });
  const [{ wrong, locked_until }] = yield* Effect.orDie(count());
  if (locked_until !== null || wrong > most) return yield* stopped();

  yield* verify(code).pipe(
    Effect.catchTag(
      "AuthRefused",
      Effect.fnUntraced(function* () {
        if (wrong === most) {
          yield* sql`UPDATE staff_code_attempts SET locked_until = ${now + minutes * 60_000}
            WHERE user_id = ${id}`;
          yield* tellThem;
          return yield* stopped();
        }
        return yield* staffRefusal(
          "second_step",
          {
            en: "This code isn't right. Use the newest one that the app shows.",
            fr: "Ce code n'est pas correct. Utilisez le dernier que l'application affiche.",
          },
          { fields: ["code"] },
        );
      }),
    ),
  );
  yield* sql`DELETE FROM staff_code_attempts WHERE user_id = ${id}`;
  if (!(yield* useOnce(id, code))) return yield* usedAlready("second_step");
});

export const usedAlready = (code: "second_step" | "invalid") =>
  staffRefusal(
    code,
    {
      en: "This code was used already. Wait until the app shows the next one.",
      fr: "Ce code a déjà servi. Attendez que l'application affiche le suivant.",
    },
    { fields: ["code"] },
  );

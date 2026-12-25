import { chooseLanguage } from "@repo/pages";
import { Call, Database, hash, Jobs, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Statement } from "effect/sql/Statement";

import { deliverJob, remember } from "../delivery/jobs.ts";
import { Email, type NewEmail, type StaffEmail } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { checkEmail, type CheckedEmail } from "./check.ts";

const make = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const jobs = yield* Jobs;
  const staff = yield* StaffAddresses;

  /** Fails the batch that it is in if the email was sent before. */
  const claim = (key: string, forgetAt: number | null): Statement<object> =>
    sql`INSERT INTO email_once (key, forget_at) VALUES (${key}, ${forgetAt})`;

  const checkSite = Effect.gen(function* () {
    if (!(yield* Call).release.definition.email)
      return yield* new Refusal({
        code: "invalid",
        message: "This site doesn't send emails.",
        fix: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
      });
  });

  /** Saves what goes to each person, all of it or nothing. */
  const save = Effect.fnUntraced(function* (
    asked: NewEmail | StaffEmail,
    letters: readonly CheckedEmail[],
  ) {
    if (!letters.length)
      return yield* Effect.logWarning("Nobody of the staff gets emails, so this one has no reader");
    const { run } = yield* Call;
    const now = yield* Clock.currentTimeMillis;
    const statements: Statement<object>[] = [];
    if (asked.once !== undefined) statements.push(claim(`once:${asked.once}`, null));
    else if (run !== null) {
      // The whole email, because one run can send several to the same person.
      const same = yield* hash(JSON.stringify(asked));
      statements.push(
        sql`DELETE FROM email_once WHERE forget_at < ${now}`,
        claim(`run:${run}:${same}`, now + remember),
      );
    }
    // One job for each person, so that one bad address doesn't hold up the others.
    for (const letter of letters)
      statements.push(yield* jobs.save(deliverJob, { id: crypto.randomUUID(), ...letter }));
    yield* batch(statements).pipe(
      Effect.catchTag("RuleBroken", (broken) =>
        broken.rule === "email_once.key" ? Effect.void : Effect.die(broken),
      ),
      Effect.orDie,
    );
  });

  return Email.of({
    send: Effect.fn("Email.send")(function* (email) {
      yield* checkSite;
      const checked = yield* checkEmail(email);
      if (checked.to !== "staff") return yield* save(email, [checked]);
      const readers = yield* staff.list().pipe(Effect.orDie);
      yield* save(
        email,
        readers.map((reader) => ({ ...checked, to: reader.email })),
      );
    }),
    sendToStaff: Effect.fn("Email.sendToStaff")(function* (email) {
      yield* checkSite;
      const { languages } = (yield* Call).release.definition;
      const { to, area, replyTo, texts, otherwise = chooseLanguage("", languages).texts } = email;
      const readers = yield* (
        to === "staff" ? staff.list(area) : Effect.map(staff.find(to), (reader) => [reader])
      ).pipe(Effect.orDie);
      const letters = yield* Effect.forEach(readers, (reader) =>
        checkEmail({ ...texts[reader.language ?? otherwise], to: reader.email, replyTo }),
      );
      yield* save(email, letters);
    }),
  });
});

export const emailServiceLayer = Layer.effect(Email, make);

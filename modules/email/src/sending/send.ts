import { Call, Database, hash, Jobs, Refusal } from "@repo/module/runtime";
import { chooseLanguage } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Statement } from "effect/sql/Statement";

import { deliverJob, remember } from "../delivery/jobs.ts";
import { Email, type NewEmail, type StaffEmail } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { checkEmail, type CheckedEmail } from "./check.ts";

const notNow = new Refusal({
  code: "too_many",
  message: "The email could not be sent just now. Try again in a minute.",
  words: {
    en: "The email could not be sent just now. Try again in a minute.",
    fr: "L'e-mail n'a pas pu partir à l'instant. Réessayez dans une minute.",
  },
});

const make = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const jobs = yield* Jobs;
  const staff = yield* StaffAddresses;

  /** Names an email that is sent a single time, or gives `null` for one that isn't a repeat of any. */
  const nameOf = Effect.fnUntraced(function* (asked: NewEmail | StaffEmail) {
    if (asked.once !== undefined) return { key: `once:${asked.once}`, forgetAt: null };
    const { run } = yield* Call;
    if (run === null) return null;
    // The whole email, because one run can send several to the same person.
    const same = yield* hash(JSON.stringify(asked));
    return { key: `run:${run}:${same}`, forgetAt: (yield* Clock.currentTimeMillis) + remember };
  });

  const checkSite = Effect.gen(function* () {
    if (!(yield* Call).release.definition.email)
      return yield* new Refusal({
        code: "invalid",
        message: "This site doesn't send emails.",
        fix: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
      });
  });

  /** Saves what goes to each person, all of it or nothing. */
  const save = Effect.fnUntraced(
    function* (asked: NewEmail | StaffEmail, letters: readonly CheckedEmail[]) {
      const { secret } = asked;
      if (!letters.length)
        return yield* Effect.logWarning(
          "Nobody of the staff gets emails, so this one has no reader",
        );
      const name = yield* nameOf(asked);
      const claims: readonly Statement<object>[] = name
        ? [
            sql`DELETE FROM email_once WHERE forget_at < ${yield* Clock.currentTimeMillis}`,
            sql`INSERT INTO email_once (key, forget_at) VALUES (${name.key}, ${name.forgetAt})`,
          ]
        : [];
      // One job for each person, so that one bad address doesn't hold up the others.
      const deliveries = letters.map((letter) => ({
        id: crypto.randomUUID(),
        until: secret ? secret.until : null,
        ...letter,
      }));
      if (!secret)
        return yield* batch([
          ...claims,
          ...(yield* Effect.forEach(deliveries, (one) => jobs.save(deliverJob, one))),
        ]);
      if (claims.length) yield* batch(claims);
      yield* Effect.forEach(deliveries, (one) =>
        jobs.sendSecret(deliverJob, one, { to: one.to }),
      ).pipe(
        // Else the next try would take it for sent.
        Effect.tapError(() =>
          name ? sql`DELETE FROM email_once WHERE key = ${name.key}` : Effect.void,
        ),
      );
    },
    Effect.catchTags({
      RuleBroken: (broken) => (broken.rule === "email_once.key" ? Effect.void : Effect.die(broken)),
      // Nothing keeps a secret email for later, so whoever caused it has to try again.
      QueueFailed: (failed) =>
        Effect.logError("A secret email didn't get into the queue", failed).pipe(
          Effect.andThen(notNow),
        ),
      SqlError: Effect.die,
    }),
  );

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
      const { to, needs, replyTo, texts, otherwise = chooseLanguage("", languages).texts } = email;
      const readers = yield* (
        to === "staff" ? staff.list(needs) : Effect.map(staff.find(to), (reader) => [reader])
      ).pipe(Effect.orDie);
      const letters = yield* Effect.forEach(readers, (reader) =>
        checkEmail({ ...texts[reader.language ?? otherwise], to: reader.email, replyTo }),
      );
      yield* save(email, letters);
    }),
  });
});

export const emailServiceLayer = Layer.effect(Email, make);

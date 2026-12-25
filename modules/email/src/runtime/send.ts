import { Call, Database, Jobs, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Statement } from "effect/sql/Statement";

import { Email } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { checkEmail } from "./check.ts";
import { deliverJob, remember } from "./jobs.ts";

const digest = (text: string) =>
  Effect.promise(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return new Uint8Array(hash).toHex();
  });

const make = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const jobs = yield* Jobs;
  const staff = yield* StaffAddresses;

  /** Fails the batch that it is in if the email was sent before. */
  const claim = (key: string, forgetAt: number | null): Statement<object> =>
    sql`INSERT INTO email_once (key, forget_at) VALUES (${key}, ${forgetAt})`;

  return Email.of({
    send: Effect.fn("Email.send")(function* (email) {
      const { release, run } = yield* Call;
      if (!release.definition.email)
        return yield* new Refusal({
          code: "invalid",
          message: "This site doesn't send emails.",
          fix: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
        });
      const { to, ...content } = yield* checkEmail(email);
      const recipients = to === "staff" ? yield* staff.list.pipe(Effect.orDie) : [to];
      if (!recipients.length)
        return yield* Effect.logWarning(
          "Nobody of the staff gets emails, so this one has no reader",
        );

      const now = yield* Clock.currentTimeMillis;
      const statements: Statement<object>[] = [];
      if (email.once !== undefined) statements.push(claim(`once:${email.once}`, null));
      else if (run !== null) {
        // The whole email, because one run can send several to the same person.
        const same = yield* digest(JSON.stringify([to, content]));
        statements.push(
          sql`DELETE FROM email_once WHERE forget_at < ${now}`,
          claim(`run:${run}:${same}`, now + remember),
        );
      }
      // One job for each person, so that one bad address doesn't hold up the others.
      for (const recipient of recipients)
        statements.push(
          yield* jobs.save(deliverJob, { id: crypto.randomUUID(), to: recipient, ...content }),
        );
      yield* batch(statements).pipe(
        Effect.catchTag("RuleBroken", (broken) =>
          broken.rule === "email_once.key" ? Effect.void : Effect.die(broken),
        ),
        Effect.orDie,
      );
    }),
  });
});

export const emailSending = Layer.effect(Email, make);

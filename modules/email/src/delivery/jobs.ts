import { call, calls } from "@repo/module/contract";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { composeEmail } from "./compose.ts";
import { Delivery } from "./delivery.ts";

export const deliverJob = call("email.deliver", {
  input: {
    /** Names this email to one person, also when the queue brings it twice. */
    id: Schema.String,
    to: Schema.String,
    replyTo: Schema.NullOr(Schema.String),
    unsubscribe: Schema.NullOr(Schema.String),
    subject: Schema.String,
    text: Schema.String,
    /** When what it holds stops working. `null` if it doesn't. */
    until: Schema.NullOr(Schema.Int),
  },
  output: Schema.Void,
});
/** What staff learn about one that didn't go out. A secret one has no subject here. */
export const ShownEmail = Schema.Struct({
  to: Schema.String,
  subject: Schema.optionalKey(Schema.String),
});
export const EmailJobs = calls(deliverJob);

/** Longer than the queue or a colleague can bring an email back. */
export const remember = 31 * 86_400_000;

export const emailJobs = EmailJobs.toLayer(
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const { deliver } = yield* Delivery;

    /** If this failed the job, everybody would get the email again. */
    const markSent = Effect.fnUntraced(
      function* (id: string) {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO email_sent (id, sent_at) VALUES (${id}, ${now})
          ON CONFLICT DO NOTHING`;
        yield* sql`DELETE FROM email_sent WHERE sent_at < ${now - remember}`;
      },
      Effect.retry({ times: 2 }),
      Effect.catch((error) => Effect.logError("An email is sent, but not marked", error)),
    );

    return {
      "email.deliver": Effect.fnUntraced(
        function* (email) {
          const { definition } = (yield* Call).release;
          if (!definition.email)
            return yield* new Refusal({
              code: "invalid",
              message: "The site stopped sending emails before this one went out.",
              words: {
                en: "The site stopped sending emails before this one went out.",
                fr: "Le site a cessé d'envoyer des e-mails avant le départ de celui-ci.",
              },
            });
          if (email.until !== null && (yield* Clock.currentTimeMillis) >= email.until)
            return yield* new Refusal({
              code: "invalid",
              message: "What this email holds stopped working before the email could go out.",
              words: {
                en: "It could not go out before its code or link stopped working. They can ask for a new one.",
                fr: "Il n'a pas pu partir avant que son code ou son lien cesse de fonctionner. Cette personne peut en demander un autre.",
              },
            });
          const [sent] = yield* sql`SELECT id FROM email_sent WHERE id = ${email.id}`;
          if (sent) return;
          yield* deliver(composeEmail(email, definition, definition.email.from)).pipe(
            // The queue doesn't bring back a job that ends with a refusal.
            Effect.catchTag("DeliveryRefused", ({ message, words }) =>
              Effect.fail(new Refusal({ code: "invalid", message, words })),
            ),
          );
          yield* markSent(email.id);
        },
        Effect.catchTags({ DeliveryFailed: Effect.die, SqlError: Effect.die }),
      ),
    };
  }),
);

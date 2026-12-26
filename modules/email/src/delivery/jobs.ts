import { EmailPartSchema } from "@repo/definition/schema";
import { job } from "@repo/module/contract";
import { Call, Database, Refusal, Site } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readLogo } from "../changing/logo.ts";
import { forStaff } from "../texts/staff/index.ts";
import { composeEmail } from "../writing/compose.ts";
import { Delivery } from "./delivery.ts";

export const deliverJob = job("email.deliver", {
  /** Names this email to one person, also when the queue brings it twice. */
  id: Schema.String,
  to: Schema.String,
  replyTo: Schema.NullOr(Schema.String),
  unsubscribe: Schema.NullOr(Schema.String),
  subject: Schema.String,
  parts: Schema.Array(EmailPartSchema),
  language: Schema.NullOr(Schema.String),
  look: Schema.Literals(["site", "pakshi"]),
  /** When what it holds stops working. `null` if it doesn't. */
  until: Schema.NullOr(Schema.Int),
});
/** What staff learn about one that didn't go out. A secret one has no subject here. */
export const ShownEmail = Schema.Struct({
  to: Schema.String,
  subject: Schema.optionalKey(Schema.String),
});

/** Longer than the queue or a colleague can bring an email back. */
export const remember = 31 * 86_400_000;

/** If this failed the job, everybody would get the email again. */
const markSent = Effect.fnUntraced(
  function* (id: string) {
    const { sql } = yield* Database;
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO email_sent (id, sent_at) VALUES (${id}, ${now})
      ON CONFLICT DO NOTHING`;
    yield* sql`DELETE FROM email_sent WHERE sent_at < ${now - remember}`;
  },
  Effect.retry({ times: 2 }),
  Effect.catch((error) => Effect.logError("An email is sent, but not marked", error)),
);

/** `from` is an address, or a name with an address in angle brackets. */
function senderOf(from: string, site: string) {
  const [, name = "", address = from] = /^(.*)<([^<>]+)>\s*$/u.exec(from) ?? [];
  return { name: name.trim() || site, address: address.trim() };
}

export const deliver = Effect.fn("email.deliver")(
  function* ({
    id,
    to,
    replyTo,
    unsubscribe,
    until,
    ...letter
  }: typeof deliverJob.payloadSchema.Type) {
    const { sql } = yield* Database;
    const { definition: site } = (yield* Call).release;
    if (!site.email)
      return yield* new Refusal({
        code: "invalid",
        message: "The site stopped sending emails before this one went out.",
        says: forStaff.said("stopped"),
      });
    if (until !== null && (yield* Clock.currentTimeMillis) >= until)
      return yield* new Refusal({
        code: "invalid",
        message: "What this email holds stopped working before the email could go out.",
        says: forStaff.said("tooLate"),
      });
    const [sent] = yield* sql`SELECT id FROM email_sent WHERE id = ${id}`;
    if (sent) return;
    const { address } = yield* Site;
    const composed = composeEmail(letter, { site, address, logo: yield* readLogo });
    const from = senderOf(site.email.from, site.name);
    yield* (yield* Delivery).deliver({ id, from, to, replyTo, unsubscribe, ...composed }).pipe(
      // The queue doesn't bring back a job that ends with a refusal.
      Effect.catchTag("DeliveryRefused", ({ message, says }) =>
        Effect.fail(new Refusal({ code: "invalid", message, says })),
      ),
    );
    yield* markSent(id);
  },
  Effect.catchTags({ DeliveryFailed: Effect.die, SqlError: Effect.die }),
);

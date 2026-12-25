import type { OutgoingEmail } from "@repo/definition";
import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Delivery } from "./delivery.ts";

const Stored = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    from: Schema.Struct({ name: Schema.String, address: Schema.String }),
    to: Schema.String,
    replyTo: Schema.NullOr(Schema.String),
    unsubscribe: Schema.NullOr(Schema.String),
    subject: Schema.String,
    text: Schema.String,
    html: Schema.String,
  }) satisfies Schema.Codec<OutgoingEmail>,
);

/**
 * Keeps the emails in the database, for tests and development. It has no binding and can't reach the
 * site, so nothing leaves the computer, whatever the site asks for.
 */
export const simulatedDelivery = Layer.effect(
  Delivery,
  Effect.gen(function* () {
    const { sql } = yield* Database;
    return Delivery.of({
      deliver: Effect.fnUntraced(function* (email) {
        const text = yield* Schema.encodeEffect(Stored)(email);
        yield* sql`INSERT INTO email_simulated (email) VALUES (${text})`;
      }, Effect.orDie),
    });
  }),
);

/** What a simulated site has sent, the oldest first, after the first `skip` ones. */
export const simulatedEmails = Effect.fnUntraced(function* (skip: number) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ email: Stored }),
    execute: () => sql`SELECT email FROM email_simulated ORDER BY number LIMIT -1 OFFSET ${skip}`,
  });
  return (yield* read()).map(({ email }) => email);
});

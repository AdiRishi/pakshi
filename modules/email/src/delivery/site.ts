import { type EmailRefused, handlerName } from "@repo/definition/wire";
import { Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Delivery, DeliveryUncertain, DeliveryRefused } from "./delivery.ts";

const Outcome: Schema.Codec<EmailRefused | null> = Schema.NullOr(
  Schema.Struct({ refused: Schema.String }),
);
const handler = handlerName("provider", "email.send");

/** A provider by another author, which runs in the site. */
export const siteDelivery = Layer.effect(
  Delivery,
  Effect.gen(function* () {
    const site = yield* Site;
    return Delivery.of({
      state: Effect.succeed("ready" as const),
      deliver: Effect.fnUntraced(function* ({ from, attachments, ...email }) {
        const files = attachments.map((file) => ({ ...file }));
        const answer = yield* site
          .run(handler, { ...email, from: { ...from }, attachments: files })
          .pipe(
            Effect.mapError(
              () =>
                new DeliveryUncertain({ message: "The site provider did not confirm the send." }),
            ),
          );
        const outcome = yield* Schema.decodeUnknownEffect(Outcome)(answer).pipe(
          Effect.mapError(
            () =>
              new DeliveryUncertain({
                message: "The email provider must return nothing, or { refused: reason }.",
              }),
          ),
        );
        if (outcome)
          return yield* new DeliveryRefused({
            message: "The email provider refused the email.",
            says: outcome.refused,
            // It can name whoever should have got it.
            about: "reader",
          });
      }),
    });
  }),
);

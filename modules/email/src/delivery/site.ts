import type { EmailRefused } from "@repo/definition";
import { handlerName } from "@repo/definition";
import { Site } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Delivery, DeliveryFailed, DeliveryRefused } from "./delivery.ts";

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
      deliver: Effect.fnUntraced(function* ({ from, ...email }) {
        const answer = yield* site
          .run(handler, { ...email, from: { ...from } })
          .pipe(Effect.mapError(({ message }) => new DeliveryFailed({ message })));
        const outcome = yield* Schema.decodeUnknownEffect(Outcome)(answer).pipe(
          Effect.mapError(
            () =>
              new DeliveryFailed({
                message: "The email provider must return nothing, or { refused: reason }.",
              }),
          ),
        );
        if (outcome)
          return yield* new DeliveryRefused({
            message: "The email provider refused the email.",
            words: { en: outcome.refused, fr: outcome.refused },
          });
      }),
    });
  }),
);

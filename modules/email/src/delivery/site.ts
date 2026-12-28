import { type EmailAnswer, handlerName } from "@repo/definition/wire";
import { Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { Delivery, DeliveryFailed, DeliveryUncertain, DeliveryRefused } from "./delivery.ts";

const Outcome: Schema.Codec<EmailAnswer | null> = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ refused: Schema.String }),
    Schema.Struct({ retry: Schema.Literal(true) }),
  ]),
);
const readOutcome = Schema.decodeUnknownEffect(Outcome, { onExcessProperty: "error" });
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
        const outcome = yield* readOutcome(answer).pipe(
          Effect.mapError(
            () =>
              new DeliveryUncertain({
                message:
                  "The email provider must return nothing, { refused: reason } or { retry: true }.",
              }),
          ),
        );
        if (!outcome) return;
        if ("retry" in outcome)
          return yield* new DeliveryFailed({
            message: "The email provider asked to try again later.",
          });
        return yield* new DeliveryRefused({
          message: "The email provider refused the email.",
          // A provider can quote the original subject or body in its refusal.
          says:
            email.purpose === "code"
              ? forStaff.said("refused.secret", { to: email.to })
              : outcome.refused,
          about: "reader",
        });
      }),
    });
  }),
);

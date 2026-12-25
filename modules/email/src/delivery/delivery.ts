import type { OutgoingEmail } from "@repo/definition/wire";
import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Nobody will get this email, however often it is tried. The words tell staff why, and may name the
 * reader. The message goes to the log, so it never does.
 */
export class DeliveryRefused extends Schema.TaggedError<
  DeliveryRefused,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryRefused")("DeliveryRefused", {
  message: Schema.String,
  words: Schema.Struct({ en: Schema.String, fr: Schema.String }),
}) {}

/** It may work later. The words are there if staff can do something about it. */
export class DeliveryFailed extends Schema.TaggedError<
  DeliveryFailed,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryFailed")("DeliveryFailed", {
  message: Schema.String,
  words: Schema.optionalKey(Schema.Struct({ en: Schema.String, fr: Schema.String })),
}) {}

/** Hands an email to the service that sends it. */
export class Delivery extends Context.Service<
  Delivery,
  {
    readonly deliver: (
      email: OutgoingEmail,
    ) => Effect.Effect<void, DeliveryRefused | DeliveryFailed, Call>;
  }
>()("@repo/email/Delivery") {}

import type { OutgoingEmail } from "@repo/definition";
import type { Call } from "@repo/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Nobody will get this email, however often it is tried. The message is for staff. */
export class DeliveryRefused extends Schema.TaggedError<
  DeliveryRefused,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryRefused")("DeliveryRefused", { message: Schema.String }) {}

/** It may work later. */
export class DeliveryFailed extends Schema.TaggedError<
  DeliveryFailed,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryFailed")("DeliveryFailed", { message: Schema.String }) {}

/** Hands an email to the service that sends it. */
export class Delivery extends Context.Service<
  Delivery,
  {
    readonly deliver: (
      email: OutgoingEmail,
    ) => Effect.Effect<void, DeliveryRefused | DeliveryFailed, Call>;
  }
>()("@repo/email/Delivery") {}

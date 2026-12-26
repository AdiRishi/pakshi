import { SaidSchema } from "@repo/definition/schema";
import type { OutgoingEmail } from "@repo/definition/wire";
import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Nobody will get this email, however often it is tried. `says` tells staff why, and may name the
 * reader. The message goes to the log, so it never does.
 */
export class DeliveryRefused extends Schema.TaggedError<
  DeliveryRefused,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryRefused")("DeliveryRefused", {
  message: Schema.String,
  says: SaidSchema,
  /** Who has to change something: whoever looks after the address of the site, or only this reader. */
  about: Schema.Literals(["sender", "reader", "service"]),
}) {}

/** It may work later. `says` is there if staff can do something about it. */
export class DeliveryFailed extends Schema.TaggedError<
  DeliveryFailed,
  { readonly brand: unique symbol }
>("@repo/email/DeliveryFailed")("DeliveryFailed", {
  message: Schema.String,
  says: Schema.optionalKey(SaidSchema),
  /** For one above a limit: from when there is room again, in milliseconds since 1970. */
  roomAt: Schema.optionalKey(Schema.Finite),
}) {}

/** Hands an email to the service that sends it. */
export class Delivery extends Context.Service<
  Delivery,
  {
    readonly state: Effect.Effect<"ready" | "missing" | "pretend", never, Call>;
    readonly deliver: (
      email: OutgoingEmail,
    ) => Effect.Effect<void, DeliveryRefused | DeliveryFailed, Call>;
  }
>()("@repo/email/Delivery") {}

import type { CourierQuestion, Json } from "@repo/definition/wire";
import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Nobody knows what the courier did. It can have booked a parcel all the same. */
export class CourierUnclear extends Schema.TaggedError<
  CourierUnclear,
  { readonly brand: unique symbol }
>("@repo/shop/CourierUnclear")("CourierUnclear", { message: Schema.String }) {}

/** The companies that take parcels, by the IDs under which the site brings them. */
export class Couriers extends Context.Service<
  Couriers,
  {
    /** The names of the keys that the owner hasn't set. */
    readonly missing: (courier: string) => Effect.Effect<readonly string[], never, Call>;
    /** Has the courier answer. What comes back is as its author wrote it, so nobody has checked it. */
    readonly ask: (
      courier: string,
      question: CourierQuestion,
    ) => Effect.Effect<Json, CourierUnclear, Call>;
    /** Loads the label from where the courier has it. */
    readonly loadLabel: (url: string) => Effect.Effect<Uint8Array<ArrayBuffer>, CourierUnclear>;
  }
>()("@repo/shop/Couriers") {}

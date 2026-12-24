import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Invocation } from "./invocation.js";

export class StaffError extends Schema.TaggedError<StaffError, { readonly brand: unique symbol }>()(
  "StaffError",
  { message: Schema.String },
) {}

/**
 * The people who run the site. A staff operation needs no check of its own. Use this when a
 * job finishes something that a member approved earlier, because their access can change.
 */
export class Staff extends Context.Service<
  Staff,
  {
    /** Whether a member holds one of this module's permissions now. `false` once they have left. */
    readonly allows: (
      member: string,
      permission: string,
    ) => Effect.Effect<boolean, StaffError, Invocation>;
  }
>()("runtime/Staff") {}

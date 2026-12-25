import * as Schema from "effect/Schema";

import { unusableReasons } from "../books/rows.ts";

/** Something changed since the buyer agreed, so this isn't what they pay for any more. */
export class NotAsAgreed extends Schema.TaggedError<NotAsAgreed, { readonly brand: unique symbol }>(
  "@repo/payments/NotAsAgreed",
)("NotAsAgreed", { because: Schema.Literals(unusableReasons) }) {}

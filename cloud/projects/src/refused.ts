import * as Schema from "effect/Schema";

/** What was asked for can't be done. The reason is for the person who asked, and says what to do. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>(
  "@repo/cloud-projects/Refused",
)("Refused", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

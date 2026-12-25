import * as Schema from "effect/Schema";

/** The provider said no, and nothing happened. Asking the same again gives the same answer. */
export class ProviderRefused extends Schema.TaggedError<
  ProviderRefused,
  { readonly brand: unique symbol }
>("@repo/payments/ProviderRefused")("ProviderRefused", {
  /** For staff, without a key or a card in it. */
  message: Schema.String,
}) {}

/** Nobody knows whether it happened. Look before you try again. */
export class ProviderUnclear extends Schema.TaggedError<
  ProviderUnclear,
  { readonly brand: unique symbol }
>("@repo/payments/ProviderUnclear")("ProviderUnclear", {
  message: Schema.String,
  /** The key was refused, so waiting won't help and staff must hear it. */
  keyRefused: Schema.Boolean,
}) {}

/** The signature is wrong, so somebody else sent it. */
export class NoticeForged extends Schema.TaggedError<
  NoticeForged,
  { readonly brand: unique symbol }
>("@repo/payments/NoticeForged")("NoticeForged", { message: Schema.String }) {}

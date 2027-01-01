import * as Schema from "effect/Schema";

export const Currency = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}$/u, { message: 'Write a currency as in "GBP"' }),
);

export const Amount = Schema.Struct({
  minorUnits: Schema.Int,
  currency: Currency,
});

export const ProviderInvoice = Schema.Struct({
  reference: Schema.String,
  url: Schema.String.check(Schema.isStartingWith("https://")),
});

/** A card or an account that the provider keeps for later charges. */
export const Method = Schema.Struct({ reference: Schema.String, label: Schema.String });

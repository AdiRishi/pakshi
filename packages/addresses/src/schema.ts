import * as Schema from "effect/Schema";

/** See `Place`. */
export const PlaceSchema = Schema.Struct({
  line1: Schema.String,
  line2: Schema.String,
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
});
/** See `Address`. */
export const AddressSchema = Schema.Struct({
  name: Schema.String,
  ...PlaceSchema.fields,
  phone: Schema.String,
});

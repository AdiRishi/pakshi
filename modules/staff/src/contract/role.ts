import * as Schema from "effect/Schema";

/** The role that can do everything, and that nobody can change. */
export const ownerRole = "owner";

export const RoleName = Schema.Struct({
  id: Schema.String,
  /** What an owner or the site calls it, or Pakshi in the language of whoever asks. */
  label: Schema.String,
});

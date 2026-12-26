import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Kind = Schema.Literals(["order", "person", "payment", "subscription", "entry"]);
/** What a note is about, named as in the activity log. */
export const About = Schema.Struct({
  kind: Kind,
  /** Of an entry. */
  collection: Schema.NullOr(Schema.String),
  id: Schema.String,
});
export type About = typeof About.Type;

// Whoever may see the thing may read what colleagues wrote about it. The handlers ask its module.
const who = { staff: { can: "any staff" } } as const;

/** What staff write down about something, for each other. No visitor and no code of the site reads it. */
export const notes = contract("notes", {
  operations: {
    list: operation({
      says: "The notes about one thing, the newest first.",
      input: { about: About },
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          /** Milliseconds since 1970. */
          at: Schema.Int,
          /** Under the name that they had then. */
          by: Schema.String,
          text: Schema.String,
          /** This person wrote it, or they are an owner. */
          canDelete: Schema.Boolean,
        }),
      ),
      who,
      reads: true,
    }),
    write: operation({
      says: "Writes a note. Nobody can change it afterwards.",
      input: { about: About, text: Schema.String },
      output: Schema.Void,
      who,
      thing: "noted",
    }),
    delete: operation({
      says: "Deletes a note for good. Only an owner can delete one of somebody else.",
      input: { about: About, id: Schema.String },
      output: Schema.Void,
      who,
      thing: "noted",
    }),
  },
});

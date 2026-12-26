import { contract, hook, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const who = { modules: true } as const;

const EntryName = Schema.Struct({ collection: Schema.String, id: Schema.String });
export type EntryName = typeof EntryName.Type;

/**
 * What visitors can read now, for a module that finds it in another way or keeps something of its
 * own about it.
 */
export const published = contract("published", {
  operations: {
    items: operation({
      says: "The items in a list of these entries, in any language. An entry that isn't published is left out.",
      input: {
        collection: Schema.String,
        /** The name of a field with `list`. */
        list: Schema.String,
        ids: Schema.Array(Schema.String),
      },
      output: Schema.Array(Schema.Struct({ entry: Schema.String, item: Schema.String })),
      who,
      reads: true,
    }),
  },
  hooks: {
    changed: hook({
      says: "Visitors read these entries in another way from now on, or no longer. They were published, taken off the site or deleted, or a file in them was replaced.",
      input: { entries: Schema.Array(EntryName) },
      output: Schema.Void,
    }),
  },
});

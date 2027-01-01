import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Entry = Schema.Struct({ collection: Schema.String, id: Schema.String });

/** A payment or what access opens can be in any collection. */
export const entries = contract("entries", {
  operations: {
    /** One that was deleted, or that this person may not see, has none. */
    titles: operation({
      says: "What staff call these entries and records.",
      input: { entries: Schema.Array(Entry).check(Schema.isMaxLength(500)) },
      output: Schema.Array(Schema.Struct({ ...Entry.fields, title: Schema.String })),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    /** Only in a collection that this person may read, or that a field of people points at. */
    find: operation({
      says: "Finds what somebody can get access to, the newest first and at most 50.",
      input: { collection: Schema.String, search: Schema.NullOr(Schema.String) },
      output: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
      who: { staff: { can: "people.edit" } },
      reads: true,
    }),
  },
});

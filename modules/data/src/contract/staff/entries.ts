import { call } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Entry = Schema.Struct({ collection: Schema.String, id: Schema.String });

/** A payment or what access opens can be in any collection. */
export const entryCalls = [
  /**
   * What staff call these entries and records. One that was deleted has none. Whoever sees people or
   * payments gets every title, and the others only those in the collections that they see.
   */
  call("entries.titles", {
    input: { entries: Schema.Array(Entry).check(Schema.isMaxLength(500)) },
    output: Schema.Array(Schema.Struct({ ...Entry.fields, title: Schema.String })),
    staff: { can: "any staff" },
  }),
  /** Finds what somebody can get access to, the newest first and at most 50. */
  call("entries.find", {
    input: { collection: Schema.String, search: Schema.NullOr(Schema.String) },
    output: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    staff: { can: "people.edit" },
  }),
] as const;

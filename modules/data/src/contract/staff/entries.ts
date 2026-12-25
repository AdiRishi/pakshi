import { call } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

const Entry = Schema.Struct({ collection: Schema.String, id: Schema.String });

/** What access can open is in any collection, so these two don't ask which area it belongs to. */
export const entryCalls = [
  /** What staff call these entries and records. One that was deleted has none. */
  call("entries.titles", {
    input: { entries: Schema.Array(Entry).check(Schema.isMaxLength(500)) },
    output: Schema.Array(Schema.Struct({ ...Entry.fields, title: Schema.String })),
    staff: { area: "records" },
  }),
  /** Finds what somebody can get access to, the newest first and at most 50. */
  call("entries.find", {
    input: { collection: Schema.String, search: Schema.NullOr(Schema.String) },
    output: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    staff: { area: "money" },
  }),
] as const;

import { contract, hook } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { library } from "./library.ts";
import { uploads } from "./uploads.ts";

export { Alt, Focus, Former, Medium, narrowing, type Sight } from "./library.ts";

const Owner = Schema.Struct({ file: Schema.String, collection: Schema.String, id: Schema.String });
export type Owner = typeof Owner.Type;

/** Photos and documents that staff and visitors upload. */
export const files = contract("files", {
  operations: { ...uploads, ...library },
  hooks: {
    opens: hook({
      says: "Return the IDs of the files that belong to something this person may read.",
      input: { owners: Schema.Array(Owner) },
      output: Schema.Array(Schema.String),
      reads: true,
    }),
    replaced: hook({
      says: "There is another file behind an ID now. Forget what you knew of the last one.",
      input: { id: Schema.String, name: Schema.String, type: Schema.String },
      output: Schema.Void,
    }),
  },
});

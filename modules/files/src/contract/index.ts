import { contract, hook } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { library } from "./library.ts";
import { uploads } from "./uploads.ts";

export { Alt, Focus, Former, Medium, narrowing, type Sight } from "./library.ts";

/** Photos and documents that staff and visitors upload. */
export const files = contract("files", {
  operations: { ...uploads, ...library },
  hooks: {
    replaced: hook({
      says: "There is another file behind an ID now. Forget what you knew of the last one.",
      input: { id: Schema.String, name: Schema.String, type: Schema.String },
      output: Schema.Void,
    }),
  },
});

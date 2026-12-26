import { SaidSchema } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** What the site tells about its own work. */
export const SiteCalls = calls(
  /**
   * A run on Cloudflare Workflows ended because of an error. Staff can start it again, unless it was
   * refused what the person who pressed its button may not do. It would be refused again.
   */
  call("workflows.failed", {
    input: {
      /** As the definition lists it. */
      workflow: Schema.String,
      id: Schema.String,
      /** The step to go on with. The site gets it back as it is. */
      from: Schema.NullOr(Schema.Struct({ name: Schema.String, count: Schema.Int })),
      error: Schema.String,
      /** If a refusal ended it: its code, and what staff read. */
      refusal: Schema.NullOr(Schema.Struct({ code: Schema.String, says: SaidSchema })),
    },
    output: Schema.Void,
    log: "never",
  }),
);

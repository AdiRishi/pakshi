import * as Schema from "effect/Schema";

import { call, calls } from "./contract.ts";

/** What the site tells about its own work. */
export const SiteCalls = calls(
  /** A run on Cloudflare Workflows ended because of an error. Staff can start it again. */
  call("workflows.failed", {
    input: {
      /** As the definition lists it. */
      workflow: Schema.String,
      id: Schema.String,
      /** The step to go on with. The site gets it back as it is. */
      from: Schema.NullOr(Schema.Struct({ name: Schema.String, count: Schema.Int })),
      error: Schema.String,
    },
    output: Schema.Void,
  }),
);

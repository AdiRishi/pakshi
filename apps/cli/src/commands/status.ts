import { readStatus } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { withSite } from "../with-site.ts";

export const status = withSite(({ name }) =>
  readStatus(name).pipe(
    Effect.map((data) => ({
      text: [
        `Release ${data.release} of ${name} is live at ${data.main}.`,
        `Its addresses are ${data.addresses.join(", ")}.`,
        `Studio and the Runtime (${data.runtime}) are at ${data.studio}.`,
        ...(data.unfinished
          ? ["The last deployment didn't finish. Run `pakshi deploy` again."]
          : []),
      ].join("\n"),
      data,
    })),
  ),
);

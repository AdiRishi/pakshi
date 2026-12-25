import { rollBack } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { withSite } from "../with-site.ts";

export const rollback = ({ release: wanted }: { readonly release: number | null }) =>
  withSite(({ name }) =>
    rollBack(name, wanted).pipe(
      Effect.map(({ release, from }) => ({
        text:
          release === from
            ? `Release ${release} is live already.`
            : `Release ${release} is live again, instead of ${from}. The data is the same as before.`,
        data: { release, from },
      })),
    ),
  );

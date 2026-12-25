import { destroySite, findOwned } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { confirmWith } from "../confirm.ts";
import { withSite } from "../with-site.ts";

export const destroy = ({ confirm }: { readonly confirm: string | null }) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const owned = yield* findOwned(name);
      const what = owned.words.join(", ");
      yield* confirmWith(confirm, {
        site: name,
        command: "pakshi destroy",
        what: `delete ${what} for good`,
      });
      yield* destroySite(owned);
      return { text: `Deleted ${what}.`, data: { deleted: owned.words } };
    }),
  );

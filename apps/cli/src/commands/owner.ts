import { linkForOwner } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { withSite } from "../with-site.ts";

export const owner = ({ email }: { readonly email: string }) =>
  withSite(({ name }) =>
    linkForOwner(name, email).pipe(
      Effect.map(({ url, expiresAt }) => {
        const until = DateTime.formatIso(DateTime.makeUnsafe(expiresAt));
        return {
          text: `${email} can open Studio with this link. It works once, until ${until}. Give it to nobody else, because whoever has it gets in.\n${url}`,
          data: { email, url, expiresAt: until },
        };
      }),
    ),
  );

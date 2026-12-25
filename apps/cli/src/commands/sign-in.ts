import { linkForAccount } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { withSite } from "../with-site.ts";

export const signIn = ({ email }: { readonly email: string }) =>
  withSite(({ name }) =>
    linkForAccount(name, email).pipe(
      Effect.map(({ url, expiresAt }) => {
        const until = DateTime.formatIso(DateTime.makeUnsafe(expiresAt));
        return {
          text: `Whoever opens this link signs in on the website as ${email}, without a code. It works once, until ${until}.\n${url}`,
          data: { email, url, expiresAt: until },
        };
      }),
    ),
  );

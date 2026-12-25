import { linkForOwner } from "@repo/deploy";
import * as Effect from "effect/Effect";

import type { Answer } from "../output.ts";
import { withSiteOrProject } from "../with-site.ts";

export const owner = ({ email }: { readonly email: string }) =>
  withSiteOrProject(
    ({ name }) =>
      Effect.map(linkForOwner(name, email), ({ url, expiresAt }) => ({
        url,
        expiresAt: new Date(expiresAt),
      })),
    ({ cloud, params }) => cloud.project.ownerLink({ params, payload: { email } }),
  ).pipe(
    Effect.map(({ url, expiresAt }): Answer => {
      const until = expiresAt.toISOString();
      return {
        text: `${email} can open Studio with this link. It works once, until ${until}. Give it to nobody else, because whoever has it gets in.\n${url}`,
        data: { email, url, expiresAt: until },
      };
    }),
  );

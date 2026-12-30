import { inviteFirstOwner } from "@repo/deploy";
import * as Effect from "effect/Effect";

import type { Answer } from "../output.ts";
import { withOwnSite } from "../with-site.ts";

export const owner = ({
  email,
  replace,
}: {
  readonly email: string;
  readonly replace: string | null;
}) =>
  withOwnSite(
    ({ name }) => inviteFirstOwner(name, email, replace),
    "Hosting access does not grant Studio access. Ask a Studio owner for an invitation.",
  ).pipe(
    Effect.map((result): Answer => {
      if (result.status === "initialized")
        return {
          text: "Studio setup is complete. Ask a Studio owner for an invitation or use Forgot password in Studio.",
          data: result,
        };
      const expiresAt = new Date(result.expiresAt).toISOString();
      if (result.status === "pending")
        return {
          text: `A first-owner invitation is pending until ${expiresAt}. To withdraw it and invite ${email}, run \`npx pakshi owner ${email} --replace ${result.id}\`.`,
          data: { ...result, expiresAt },
        };
      return {
        text:
          result.status === "queued"
            ? `Studio queued an invitation to ${email}. It expires at ${expiresAt}.`
            : `Give this one-time invitation privately to ${email}. It expires at ${expiresAt}. Anyone with it can become the first Studio owner.\n${result.url}`,
        data: { ...result, email, expiresAt },
      };
    }),
  );

import { linkForAccount } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { localDoor, NotRunning } from "../local-site.ts";
import type { Answer } from "../output.ts";
import { withSiteOrProject } from "../with-site.ts";

class NoLink extends Schema.TaggedError<NoLink, { readonly brand: unique symbol }>(
  "@pakshi/cli/NoLink",
)("NoLink", { message: Schema.String }) {}

const LocalAnswer = Schema.Union([
  Schema.Struct({ url: Schema.String, expiresAt: Schema.Int }),
  Schema.Struct({ refused: Schema.String }),
]);

const linkOnThisComputer = Effect.fnUntraced(function* (email: string) {
  const { url, headers } = yield* localDoor;
  const answer = yield* Effect.tryPromise(async () => {
    const init = { method: "POST", headers, body: JSON.stringify({ email }) };
    return (await fetch(new URL("/deploy/sign-in", url), init)).json();
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(LocalAnswer)),
    Effect.mapError(() => new NotRunning()),
  );
  if ("refused" in answer) return yield* new NoLink({ message: answer.refused });
  return answer;
});

export const signIn = Effect.fnUntraced(function* ({
  email,
  local,
}: {
  readonly email: string;
  readonly local: boolean;
}) {
  const { url, expiresAt } = yield* local
    ? linkOnThisComputer(email)
    : withSiteOrProject(
        ({ name }) => linkForAccount(name, email),
        ({ cloud, params }) => cloud.data.signInLink({ params, payload: { email } }),
      );
  const until = DateTime.formatIso(DateTime.makeUnsafe(expiresAt));
  return {
    text: `Whoever opens this link signs in on the website as ${email}, without a code. It works once, until ${until}.\n${url}`,
    data: { email, url, expiresAt: until },
  } satisfies Answer;
});

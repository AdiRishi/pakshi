import { askAuth, type AuthRefused } from "@repo/better-auth";
import { Call, type SiteStorage } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { visitorKey } from "../sessions/sessions.ts";
import { type AuthApi, type AuthOptions, type FromGoogle, openAuth } from "./better-auth.ts";

/** What Better Auth told us while it answered. */
interface Heard {
  google: FromGoogle | null;
  accountId: string | null;
}
interface Asked<Answer> extends Readonly<Heard> {
  readonly answer: Answer;
}
interface Asking {
  readonly google?: AuthOptions["google"];
}

/**
 * Better Auth for the visitors of this site.
 *
 * @effect-expect-leaking Call
 */
export class Auth extends Context.Service<
  Auth,
  {
    /** Asks it something for the browser that opened a page. */
    readonly ask: <Answer>(
      visit: Pick<Visit, "url" | "headers">,
      question: (api: AuthApi, headers: Headers) => Promise<Answer>,
      asking?: Asking,
    ) => Effect.Effect<Asked<Answer>, AuthRefused, Call>;
    /** Signs what visitors bring back to this site. */
    readonly key: Redacted.Redacted;
  }
>()("@repo/accounts/Auth") {
  static readonly layer = ({
    storage,
    secret,
  }: {
    readonly storage: SiteStorage;
    readonly secret: Redacted.Redacted;
  }) =>
    Layer.succeed(Auth, {
      key: visitorKey(secret),
      ask: Effect.fnUntraced(function* <Answer>(
        visit: Pick<Visit, "url" | "headers">,
        question: (api: AuthApi, headers: Headers) => Promise<Answer>,
        { google = null }: Asking = {},
      ) {
        const { accounts, name: site } = (yield* Call).release.definition;
        const now = yield* Clock.currentTimeMillis;
        const heard: Heard = { google: null, accountId: null };
        // Better Auth reads its options at once, and one request in a Worker can't wait for another's
        // promise, so an instance never outlives its question.
        const answer = yield* askAuth(() => {
          const { api } = openAuth({
            storage,
            secret: Redacted.value(visitorKey(secret)),
            site,
            page: visit.url,
            now,
            join: accounts?.join ?? "invited",
            google,
            onGoogle: (person) => {
              heard.google = person;
            },
            onSession: (accountId) => {
              heard.accountId = accountId;
            },
          });
          return question(api, new Headers({ Cookie: visit.headers.get("Cookie") ?? "" }));
        });
        return { answer, ...heard };
      }),
    });
}

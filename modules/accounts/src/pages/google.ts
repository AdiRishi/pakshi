import { Call, Database } from "@repo/module/runtime";
import { leave } from "@repo/pages";
import * as Effect from "effect/Effect";

import { accountSettings, cleanEmail } from "../people/rows.ts";
import { findAttempt, startAttempt } from "../sign-in/attempt.ts";
import { askGoogle, googleAddress, googlePath } from "../sign-in/google.ts";
import { mayGoElsewhere } from "../sign-in/limits.ts";
import { forVisitors } from "../texts/index.ts";
import { goOnAs, startAgain } from "./code.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { addressAfter, sendCode, showSignIn, textIn } from "./sign-in.ts";

export const googleRoutes = [
  accountRoute<PageServices>(
    "POST",
    googlePath,
    Effect.fnUntraced(function* (visit, form) {
      const say = forVisitors.in(visit.language);
      const { href } = yield* addressAfter(visit, textIn(form, "returnTo"));
      const { signInWith } = yield* Effect.orDie(accountSettings);
      if (!signInWith.includes("google")) return yield* showSignIn(visit, href);
      if (!(yield* mayGoElsewhere((yield* Call).visitor?.address ?? null)))
        return yield* showSignIn(visit, href, { status: 429, problem: say("googleFailed") });
      const { secret, save, cookie } = yield* startAttempt(null, href);
      const address = yield* Effect.orDie(googleAddress(visit.url, secret));
      yield* Effect.orDie((yield* Database).batch([save]));
      return yield* leave(visit, address, [cookie]);
    }),
  ),
  /** Where Google sends the visitor back. */
  accountRoute<PageServices>(
    "GET",
    googlePath,
    Effect.fnUntraced(function* (visit, form) {
      const say = forVisitors.in(visit.language);
      const attempt = yield* findAttempt(visit);
      if (!attempt || attempt.code !== null || attempt.proven)
        return yield* startAgain(visit, form);
      const found = yield* askGoogle(visit.url, attempt.secret).pipe(
        Effect.catchTag("GoogleRefused", (refused) =>
          Effect.as(Effect.logWarning("Google didn't sign somebody in", refused), null),
        ),
        Effect.orDie,
      );
      if (!found)
        return yield* showSignIn(visit, attempt.return_to, {
          status: 502,
          problem: say("googleFailed"),
        });
      return found.isCertain
        ? yield* goOnAs(visit, attempt, cleanEmail(found.email))
        : yield* sendCode(visit, found.email, attempt.return_to);
    }),
  ),
];

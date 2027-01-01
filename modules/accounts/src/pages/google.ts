import { write } from "@repo/definition/texts";
import { Call } from "@repo/module/runtime";
import { leave, textIn, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { accountSettings } from "../people/rows.ts";
import { arrive } from "../sign-in/arrive.ts";
import { addressAfter, ownSignInPage } from "../sign-in/browser.ts";
import { progressAfter, sendCode, tooOften } from "../sign-in/code.ts";
import { backFromGoogle, googlePath, googleReturnPath, goToGoogle } from "../sign-in/google.ts";
import { mayGoElsewhere } from "../sign-in/limits.ts";
import { forget, progressOf, remember } from "../sign-in/progress.ts";
import { forVisitors } from "../texts/index.ts";
import { lead } from "./code.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { sendAndAsk, showSignIn } from "./sign-in.ts";

const hasGoogle = Effect.map(Effect.orDie(accountSettings), ({ signInWith }) =>
  signInWith.includes("google"),
);

/** Goes back to the site's own page, from which they went to Google. It says why, or asks for a code. */
const backToSite = Effect.fnUntraced(function* (
  visit: Visit,
  returnTo: string,
  why: { readonly problem: string } | { readonly askCodeOf: string },
) {
  const { language } = visit;
  const progress =
    "problem" in why
      ? why
      : yield* sendCode(visit, why.askCodeOf).pipe(
          Effect.map((sent) => {
            switch (sent.is) {
              case "sent":
                return progressAfter(sent, visit, { isNew: true });
              case "too_many":
                return { problem: write(tooOften("tooMany", sent.minutes), language) };
              case "no_address":
                return { problem: forVisitors.in(language)("googleFailed") };
            }
          }),
          Effect.catchTag("Refusal", ({ message, says = message }) =>
            Effect.succeed({ problem: write(says, language) }),
          ),
          Effect.orDie,
        );
  const page = yield* ownSignInPage(visit, new URL(returnTo));
  return yield* leave(visit, page, [remember(progress)]);
});

export const googleRoutes = [
  accountRoute<PageServices>(
    "POST",
    googlePath,
    Effect.fnUntraced(function* (visit, form) {
      const say = forVisitors.in(visit.language);
      const { href } = yield* addressAfter(visit, textIn(form, "returnTo"));
      if (!(yield* hasGoogle)) return yield* showSignIn(visit, href);
      if (!(yield* mayGoElsewhere((yield* Call).visitor?.address ?? null)))
        return yield* showSignIn(visit, href, { status: 429, problem: say("googleFailed") });
      const { address, cookies } = yield* Effect.orDie(goToGoogle(visit, href));
      return yield* leave(visit, address, [...cookies, forget]);
    }),
  ),
  /** Where Google sends the visitor back. */
  accountRoute<PageServices>(
    "GET",
    googleReturnPath,
    Effect.fnUntraced(function* (visit) {
      const say = forVisitors.in(visit.language);
      if (!(yield* hasGoogle)) return yield* showSignIn(visit, new URL("/", visit.url).href);
      const back = yield* Effect.orDie(backFromGoogle(visit));
      const { href } = yield* addressAfter(visit, back.returnTo);
      if (back.accountId !== null) {
        const cookies = [...back.cookies, forget];
        return yield* lead(
          visit,
          yield* Effect.orDie(arrive(visit, back.accountId, cookies)),
          href,
        );
      }
      const progress = progressOf(visit);
      const isFromSite = progress !== null && "isAtGoogle" in progress;
      if (back.email !== null && back.needsCode && (yield* Call).release.definition.turnstile)
        return yield* showSignIn(visit, href, { email: back.email });
      if (back.email !== null && back.needsCode)
        return yield* isFromSite
          ? backToSite(visit, href, { askCodeOf: back.email })
          : sendAndAsk(visit, back.email, href);
      const isStranger = back.email !== null && back.isStranger;
      const problem = isStranger
        ? say("notInvited", { email: back.email ?? "" })
        : say("googleFailed");
      return yield* isFromSite
        ? backToSite(visit, href, { problem })
        : showSignIn(visit, href, { status: isStranger ? 403 : 502, problem });
    }),
  ),
];

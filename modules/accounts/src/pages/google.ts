import { Call } from "@repo/module/runtime";
import { leave } from "@repo/pages";
import * as Effect from "effect/Effect";

import { accountSettings } from "../people/rows.ts";
import { backFromGoogle, googlePath, googleReturnPath, goToGoogle } from "../sign-in/google.ts";
import { mayGoElsewhere } from "../sign-in/limits.ts";
import { forVisitors } from "../texts/index.ts";
import { arrive } from "./code.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { addressAfter, sendCode, showSignIn, textIn } from "./sign-in.ts";

const hasGoogle = Effect.map(Effect.orDie(accountSettings), ({ signInWith }) =>
  signInWith.includes("google"),
);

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
      return yield* leave(visit, address, cookies);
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
      if (back.accountId !== null) return yield* arrive(visit, back.accountId, href, back.cookies);
      if (back.email !== null && back.needsCode) return yield* sendCode(visit, back.email, href);
      const isStranger = back.email !== null && back.isStranger;
      return yield* showSignIn(visit, href, {
        status: isStranger ? 403 : 502,
        problem: isStranger ? say("notInvited", { email: back.email ?? "" }) : say("googleFailed"),
      });
    }),
  ),
];

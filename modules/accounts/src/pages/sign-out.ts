import { button, form as formTo, hidden, html, leave, returnAddress, show } from "@repo/pages";
import * as Effect from "effect/Effect";

import { endSession, findSession, noSession } from "../sessions/sessions.ts";
import { forVisitors } from "../texts/index.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { textIn } from "./sign-in.ts";

export const signOutPath = "/pakshi/sign-out";

export const signOutRoutes = [
  /** It asks first, because any page can have a link or a picture with this address. */
  accountRoute<PageServices>(
    "GET",
    signOutPath,
    Effect.fnUntraced(function* (visit) {
      const say = forVisitors.in(visit.language);
      const address = returnAddress(visit, visit.url.searchParams.get("returnTo"));
      if (!(yield* Effect.orDie(findSession))) return yield* leave(visit, address, [noSession]);
      const body = html`<p class="lead">${say("signOutLead")}</p>
        ${formTo({ to: signOutPath }, hidden("returnTo", address.href), button(say("signOut")))}
        <div class="others"><a href="${address.href}" target="_top">${say("stay")}</a></div>`;
      return yield* show(visit, { title: say("signOutAsk"), body });
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    signOutPath,
    Effect.fnUntraced(function* (visit, form) {
      yield* Effect.orDie(endSession);
      return yield* leave(visit, returnAddress(visit, textIn(form, "returnTo")), [noSession]);
    }),
  ),
];

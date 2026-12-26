import { button, form as formTo, hidden, html, inBold, show } from "@repo/pages";
import * as Effect from "effect/Effect";

import { linkPath, readLink } from "../sign-in/link.ts";
import { forVisitors } from "../texts/index.ts";
import { startAgain } from "./code.ts";
import { codePath } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

export const linkRoutes = [
  /** Only asks, because a chat that shows a preview of the link opens it too. */
  accountRoute<PageServices>(
    "GET",
    linkPath,
    Effect.fnUntraced(function* (visit) {
      const link = yield* readLink(visit.url);
      if (!link) return yield* startAgain(visit, null);
      const { email, code } = link;
      const say = forVisitors.in(visit.language);
      const body = html`<p class="lead">${inBold(say("linkLead", { email }), email)}</p>
        ${formTo(
          { to: codePath },
          hidden("email", email),
          hidden("code", code),
          button(say("signIn")),
        )}`;
      return yield* show(visit, { title: say("signIn"), body });
    }),
  ),
];

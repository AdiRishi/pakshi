import { button, form as formTo, hidden, html, inBold, show } from "@repo/pages";
import * as Effect from "effect/Effect";

import { findBySecret, keepAttempt } from "../sign-in/attempt.ts";
import { linkPath } from "../sign-in/link.ts";
import { forVisitors } from "../texts/index.ts";
import { goOnAs, startAgain } from "./code.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { textIn } from "./sign-in.ts";

/** Whoever has the link needs no code. */
const findLinked = (token: string) =>
  Effect.map(findBySecret(token), (attempt) =>
    attempt?.proven && attempt.email !== null ? { attempt, email: attempt.email } : null,
  );

export const linkRoutes = [
  /** Only asks, because a chat that shows a preview of the link opens it too. */
  accountRoute<PageServices>(
    "GET",
    linkPath,
    Effect.fnUntraced(function* (visit, form) {
      const token = visit.url.searchParams.get("token") ?? "";
      const linked = yield* findLinked(token);
      if (!linked) return yield* startAgain(visit, form);
      const say = forVisitors.in(visit.language);
      const body = html`<p class="lead">
          ${inBold(say("linkLead", { email: linked.email }), linked.email)}
        </p>
        ${formTo({ to: linkPath }, hidden("token", token), button(say("signIn")))}`;
      return yield* show(visit, { title: say("signIn"), body });
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    linkPath,
    Effect.fnUntraced(function* (visit, form) {
      const token = textIn(form, "token");
      const linked = yield* findLinked(token);
      if (!linked) return yield* startAgain(visit, form);
      return yield* goOnAs(visit, linked.attempt, linked.email, [keepAttempt(token)]);
    }),
  ),
];

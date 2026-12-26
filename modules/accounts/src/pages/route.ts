import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { Call, type Database, type Events, type Limits, type Settings } from "@repo/module/runtime";
import { html, show, type PageRoute, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http/HttpClient";

import type { AccountDeletion, AccountSections, GuestMoves } from "../hooks.ts";
import { forVisitors } from "../texts/index.ts";

/** What the pages of this module need from others. */
export type PageServices =
  | Database
  | Events
  | Limits
  | Email
  | Files
  | Settings
  | HttpClient
  | GuestMoves
  | AccountDeletion
  | AccountSections;

/** A route that only a site with accounts has. */
export const accountRoute = <Services>(
  method: PageRoute<Services>["method"],
  path: PageRoute<Services>["path"],
  answer: PageRoute<Services>["answer"],
): PageRoute<Services> => ({
  method,
  path,
  answer: Effect.fnUntraced(function* (visit: Visit, form: FormData) {
    if ((yield* Call).release.definition.accounts) return yield* answer(visit, form);
    const say = forVisitors.in(visit.language);
    const body = html`<p class="lead">${say("noneWhy")}</p>`;
    return yield* show(visit, { title: say("none"), status: 404, body });
  }),
});

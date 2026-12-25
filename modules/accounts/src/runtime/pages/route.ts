import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { html, show, type PageRoute, type Visit } from "@repo/pages";
import { Call, type Database, type Events, type Limits, type Settings } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http/HttpClient";

import type { AccountDeletion, AccountSections, GuestMoves } from "../../hooks.ts";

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

const missing = {
  en: { title: "There is no such page", why: "This website has no accounts." },
  fr: { title: "Cette page n'existe pas", why: "Ce site n'a pas de comptes." },
};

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
    const { title, why } = missing[visit.language.texts];
    const body = html`<h1>${title}</h1>
      <p class="lead">${why}</p>`;
    return yield* show(visit, { title, status: 404, body });
  }),
});

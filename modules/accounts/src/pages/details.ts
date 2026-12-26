import type { Reason, Stored } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import {
  button,
  form as formTo,
  formParts,
  hidden,
  html,
  inBold,
  show,
  type Visit,
  textIn,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { askFor, hasFiles, readAnswers, withLimits } from "../fields/asking.ts";
import { type AccountFields, allOf, personFields, splitAbout } from "../fields/kinds.ts";
import { readAnswered, type Faults } from "../fields/values.ts";
import { savePerson } from "../people/change.ts";
import { findPerson } from "../people/rows.ts";
import { whoIsThere } from "../sessions/sessions.ts";
import { goFurther } from "../sign-in/arrive.ts";
import { addressAfter } from "../sign-in/browser.ts";
import { missingFields } from "../sign-in/enter.ts";
import { forVisitors } from "../texts/index.ts";
import { lead, startAgain } from "./code.ts";
import { detailsPath, signOutPath } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

/** Whoever has a session in this browser, and what the site still wants to know about them. */
const findUnfinished = Effect.gen(function* () {
  const accountId = yield* whoIsThere;
  const person = accountId === null ? null : yield* findPerson(accountId);
  if (!person) return null;
  const { definition } = (yield* Call).release;
  const fields = withLimits(missingFields(personFields(definition), allOf(person)));
  return { person, fields, timeZone: definition.timeZone };
}).pipe(Effect.orDie);

type Unfinished = NonNullable<Effect.Success<typeof findUnfinished>>;

interface Tried {
  readonly form: FormData | null;
  readonly faults: Faults;
}

const showDetails = (
  visit: Visit,
  { person, fields, timeZone }: Unfinished,
  returnTo: string,
  { form, faults }: Tried,
) => {
  const { language } = visit;
  const say = forVisitors.in(language);
  const stored: Stored = {};
  const labels = new Map([
    ["name", say("name")],
    ["phone", say("phone")],
  ]);
  const labelled: AccountFields = Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      const label = labels.get(name);
      return [name, label === undefined ? field : { ...field, label }];
    }),
  );
  const asking = { parts: formParts(language), language, timeZone, stored, form, faults };
  const email = person.email ?? "";
  const body = html`<p class="lead">${inBold(say("detailsLead", { email }), email)}</p>
    ${formTo(
      { to: detailsPath, hasFiles: hasFiles(fields) },
      hidden("returnTo", returnTo),
      askFor(labelled, asking),
      button(say("finish")),
    )}
    <div class="others"><a href="${signOutPath}">${say("signOut")}</a></div>`;
  return show(visit, { title: say("detailsTitle"), status: faults.size ? 422 : 200, body });
};

const goOnWith = Effect.fnUntraced(function* (visit: Visit, accountId: string, returnTo: string) {
  return yield* lead(visit, yield* Effect.orDie(goFurther(visit, accountId)), returnTo);
});

export const detailsRoutes = [
  accountRoute<PageServices>(
    "GET",
    detailsPath,
    Effect.fnUntraced(function* (visit) {
      const { href } = yield* addressAfter(visit, visit.url.searchParams.get("returnTo"));
      const unfinished = yield* findUnfinished;
      if (!unfinished) return yield* startAgain(visit, href);
      if (!Object.keys(unfinished.fields).length)
        return yield* goOnWith(visit, unfinished.person.id, href);
      return yield* showDetails(visit, unfinished, href, { form: null, faults: new Map() });
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    detailsPath,
    Effect.fnUntraced(function* (visit, form) {
      const { href } = yield* addressAfter(visit, textIn(form, "returnTo"));
      const unfinished = yield* findUnfinished;
      if (!unfinished) return yield* startAgain(visit, href);
      const { person, fields, timeZone } = unfinished;
      const { values, uploads } = readAnswers(fields, form, { timeZone, stored: {} });
      const { stored, faults } = yield* readAnswered(fields, values, uploads);
      const left = Object.keys(missingFields(fields, stored)).map((name): [string, Reason] => [
        name,
        { is: "required" },
      ]);
      const wrong = new Map([...left, ...faults]);
      if (wrong.size) return yield* showDetails(visit, unfinished, href, { form, faults: wrong });

      const next = splitAbout(stored);
      yield* savePerson(person.id, ({ fields: before }) =>
        Effect.succeed({ ...next.about, fields: { ...before, ...next.fields } }),
      ).pipe(Effect.orDie);
      return yield* goOnWith(visit, person.id, href);
    }),
  ),
];

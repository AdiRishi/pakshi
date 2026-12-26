import type { Reason, Stored } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import {
  button,
  form as formTo,
  formParts,
  goOn,
  hidden,
  html,
  leave,
  show,
  type Visit,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { askFor, hasFiles, readAnswers, withLimits } from "../fields/asking.ts";
import { accountFields } from "../fields/kinds.ts";
import { readAnswered, type Faults } from "../fields/values.ts";
import { savePerson } from "../people/change.ts";
import { findPersonByEmail } from "../people/rows.ts";
import { findAttempt } from "../sign-in/attempt.ts";
import { continueAs, missingFields } from "../sign-in/proof.ts";
import { forVisitors } from "../texts/index.ts";
import { detailsPath, startAgain } from "./code.ts";
import { accountRoute, type PageServices } from "./route.ts";

/** Whoever proved an address in this browser, and what the site still wants to know about them. */
const findUnfinished = Effect.fnUntraced(function* (visit: Visit) {
  const attempt = yield* findAttempt(visit);
  if (!attempt?.proven || attempt.email === null) return null;
  const { definition } = (yield* Call).release;
  const person = yield* Effect.orDie(findPersonByEmail(attempt.email));
  return {
    attempt,
    email: attempt.email,
    person,
    fields: withLimits(missingFields(accountFields(definition), person?.fields ?? {})),
    timeZone: definition.timeZone,
  };
});

type Unfinished = NonNullable<Effect.Success<ReturnType<typeof findUnfinished>>>;

interface Tried {
  readonly form: FormData | null;
  readonly faults: Faults;
}

const showDetails = (
  visit: Visit,
  { attempt, fields, timeZone }: Unfinished,
  { form, faults }: Tried,
) => {
  const { language } = visit;
  const say = forVisitors.in(language);
  const stored: Stored = {};
  const asking = { parts: formParts(language), language, timeZone, stored, form, faults };
  const body = html`<p class="lead">${say("detailsLead")}</p>
    ${formTo(
      { to: detailsPath, hasFiles: hasFiles(fields) },
      hidden("returnTo", attempt.return_to),
      askFor(fields, asking),
      button(say("finish")),
    )}`;
  return show(visit, { title: say("detailsTitle"), status: faults.size ? 422 : 200, body });
};

export const detailsRoutes = [
  accountRoute<PageServices>(
    "GET",
    detailsPath,
    Effect.fnUntraced(function* (visit, form) {
      const unfinished = yield* findUnfinished(visit);
      if (!unfinished) return yield* startAgain(visit, form);
      return yield* showDetails(visit, unfinished, { form: null, faults: new Map() });
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    detailsPath,
    Effect.fnUntraced(function* (visit, form) {
      const unfinished = yield* findUnfinished(visit);
      if (!unfinished) return yield* startAgain(visit, form);
      const { attempt, email, person, fields, timeZone } = unfinished;
      const { values, uploads } = readAnswers(fields, form, {
        timeZone,
        stored: {},
      });
      const { stored, faults } = yield* readAnswered(fields, values, uploads);
      const left = Object.keys(missingFields(fields, stored)).map((name): [string, Reason] => [
        name,
        { is: "required" },
      ]);
      const wrong = new Map([...left, ...faults]);
      if (wrong.size) return yield* showDetails(visit, unfinished, { form, faults: wrong });

      if (person)
        yield* savePerson(person.id, ({ fields: before }) =>
          Effect.succeed({ fields: { ...before, ...stored } }),
        ).pipe(Effect.orDie);
      const proven = { attemptId: attempt.id, email, language: visit.language.tag };
      const next = yield* Effect.orDie(continueAs(proven, stored));
      if (next.is === "signed_in")
        return yield* leave(visit, new URL(attempt.return_to), next.cookies);
      return next.is === "details"
        ? yield* goOn(visit, detailsPath)
        : yield* startAgain(visit, form);
    }),
  ),
];

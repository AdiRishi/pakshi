import { write } from "@repo/definition/texts";
import { signInPage } from "@repo/definition/wire";
import { isAddress } from "@repo/email";
import { Call, Database } from "@repo/module/runtime";
import {
  button,
  cameFrom,
  form as formTo,
  formParts,
  goOn,
  hidden,
  html,
  Html,
  leave,
  notice,
  returnAddress,
  show,
  type Visit,
} from "@repo/pages";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { accountSettings, cleanEmail } from "../people/rows.ts";
import { findSession } from "../sessions/sessions.ts";
import { startAttempt } from "../sign-in/attempt.ts";
import { emailCode } from "../sign-in/code-email.ts";
import { googleOrigin, googlePath } from "../sign-in/google.ts";
import { mayEmail } from "../sign-in/limits.ts";
import { forVisitors } from "../texts/index.ts";
import { accountRoute, type PageServices } from "./route.ts";

/** What a form sent under a name. A file under it counts as nothing. */
export const textIn = (form: FormData, name: string) => {
  const value = form.get(name);
  return Predicate.isString(value) ? value : "";
};

/** The sign-in page, for somebody who comes back to `returnTo`. */
export const signInAddress = (returnTo: string) =>
  `${signInPage}?${new URLSearchParams({ returnTo }).toString()}`;

/**
 * Where somebody goes once they are in: to the page that they came from, or to the one that the site
 * names for those who came from none.
 */
export const addressAfter = Effect.fnUntraced(function* (
  visit: Pick<Visit, "url">,
  asked: string | null,
) {
  const { pages } = (yield* Call).release.definition;
  return returnAddress(visit, asked, pages.afterSignIn);
});

const googleSign = new Html(
  `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>`,
);

interface Tried {
  readonly status?: number;
  readonly email?: string;
  readonly emailError?: string;
  /** What went wrong, if it isn't the address. */
  readonly problem?: string;
}

/** The first page: an email address, or Google. */
export const showSignIn = Effect.fnUntraced(function* (
  visit: Visit,
  returnTo: string,
  { status = 200, email = "", emailError, problem }: Tried = {},
) {
  const { join, signInWith } = yield* Effect.orDie(accountSettings);
  const say = forVisitors.in(visit.language);
  const parts = formParts(visit.language);
  const hasEmail = signInWith.includes("email");
  const hasGoogle = signInWith.includes("google");
  const body = html`${hasEmail && html`<p class="lead">${join === "anyone" ? say("signInLeadNew") : say("signInLead")}</p>`}
  ${problem !== undefined && notice(problem, true)}
  ${
    hasEmail &&
    formTo(
      { to: signInPage },
      hidden("returnTo", returnTo),
      parts.input({
        name: "email",
        label: say("email"),
        value: email,
        error: emailError,
        attributes: {
          type: "email",
          autocomplete: "email",
          autocapitalize: "none",
          spellcheck: "false",
          maxlength: 254,
          // In a frame it would take the page of the site to this place.
          autofocus: !visit.framed,
        },
      }),
      button(say("emailCode")),
    )
  }
  ${hasEmail && hasGoogle && html`<p class="or">${say("or")}</p>`}
  ${
    hasGoogle &&
    formTo(
      { to: googlePath, leaves: true },
      hidden("returnTo", returnTo),
      html`<button${hasEmail && html` class="second"`}>${googleSign}${say("google")}</button>`,
    )
  }`;
  return yield* show(visit, {
    title: say("signIn"),
    status,
    body,
    ...(hasGoogle && { formsLeadTo: [googleOrigin] }),
  });
});

/** Sends a code to an address and goes on to the page that asks for it. */
export const sendCode = Effect.fnUntraced(function* (
  visit: Visit,
  written: string,
  returnTo: string,
) {
  const say = forVisitors.in(visit.language);
  const email = cleanEmail(written);
  if (!isAddress(email))
    return yield* showSignIn(visit, returnTo, {
      status: 422,
      email: written,
      emailError: say("emailWrong"),
    });
  if (!(yield* mayEmail(email, (yield* Call).visitor?.address ?? null)))
    return yield* showSignIn(visit, returnTo, { status: 429, email, problem: say("tooMany") });
  const { save, cookie, ...attempt } = yield* startAttempt(email, returnTo);
  const { batch } = yield* Database;
  yield* Effect.orDie(batch([save]));
  return yield* emailCode(email, attempt, visit.language).pipe(
    Effect.andThen(goOn(visit, `${signInPage}/code`, [cookie])),
    Effect.catchTag("Refusal", ({ message, says = message }) =>
      showSignIn(visit, returnTo, {
        status: 503,
        email,
        problem: write(says, visit.language),
      }),
    ),
  );
});

export const signInRoutes = [
  accountRoute<PageServices>(
    "GET",
    signInPage,
    Effect.fnUntraced(function* (visit) {
      const { href } = yield* addressAfter(
        visit,
        visit.url.searchParams.get("returnTo") ?? cameFrom(visit),
      );
      // They are in already, for example in another window.
      if (yield* Effect.orDie(findSession)) return yield* leave(visit, new URL(href));
      return yield* showSignIn(visit, href);
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    signInPage,
    Effect.fnUntraced(function* (visit, form) {
      const { href } = yield* addressAfter(visit, textIn(form, "returnTo"));
      const { signInWith } = yield* Effect.orDie(accountSettings);
      if (!signInWith.includes("email")) return yield* showSignIn(visit, href);
      return yield* sendCode(visit, textIn(form, "email"), href);
    }),
  ),
];

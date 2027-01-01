import { write } from "@repo/definition/texts";
import { readVisitorCookie, signInPage, challengeToken } from "@repo/definition/wire";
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
  show,
  type Visit,
  textIn,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { accountSettings } from "../people/rows.ts";
import { findSession } from "../sessions/sessions.ts";
import { addressAfter } from "../sign-in/browser.ts";
import { type CodeRequest, sendCode, tooOften } from "../sign-in/code.ts";
import { pendingRegistration } from "../sign-in/enter.ts";
import { googleOrigin, googlePath } from "../sign-in/google.ts";
import { whatWaits } from "../sign-in/waiting.ts";
import { forVisitors } from "../texts/index.ts";
import { codeChallenge } from "./challenge.ts";
import { showCodeForm } from "./code.ts";
import { detailsAddress } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

/** Says what happens after the sign-in with a form that waits, and offers to delete it. */
function showWaiting({ url, headers, language }: Visit, returnTo: string) {
  const waits = whatWaits(new URL(returnTo), readVisitorCookie(headers, "waiting", url), language);
  if (!waits) return false;
  return html`<div class="notice" role="status">
    ${waits.says.map((sentence) => html`<p>${sentence}</p>`)}
    <p>
      <a href="${waits.deleteAt.href}" target="_top">${forVisitors.in(language)("notMine")}</a>
    </p>
  </div>`;
}

const googleSign = new Html(
  `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>
    <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/>
    <path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"/>
    <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/>
  </svg>`,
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
  const challenge = hasEmail ? yield* codeChallenge(visit) : null;
  const hasGoogle = signInWith.includes("google");
  const body = html`${showWaiting(visit, returnTo)}
  ${hasEmail && html`<p class="lead">${join === "anyone" ? say("signInLeadNew") : say("signInLead")}</p>`}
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
      challenge?.mount,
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
    ...(challenge && { embeds: challenge.embeds }),
    ...(hasGoogle && { formsLeadTo: [googleOrigin] }),
  });
});

/** Sends a code to an address and asks for it. */
export const sendAndAsk = Effect.fnUntraced(function* (
  visit: Visit,
  request: CodeRequest,
  returnTo: string,
) {
  const again = (tried: Tried) => showSignIn(visit, returnTo, { email: request.email, ...tried });
  return yield* sendCode(visit, request).pipe(
    Effect.flatMap((sent) => {
      switch (sent.is) {
        case "sent":
          return showCodeForm(visit, sent.email, returnTo, {
            notForAll: sent.notForAll,
            newGuest: sent.newGuest,
          });
        case "no_address":
          return again({ status: 422, emailError: forVisitors.in(visit.language)("emailWrong") });
        case "too_many":
          return again({
            status: 429,
            problem: write(tooOften("tooMany", sent.minutes), visit.language),
          });
      }
    }),
    Effect.catchTag("Refusal", ({ code, message, says = message }) =>
      again({ status: code === "invalid" ? 422 : 503, problem: write(says, visit.language) }),
    ),
    Effect.orDie,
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
      if (yield* Effect.orDie(pendingRegistration)) return yield* goOn(visit, detailsAddress(href));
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
      return yield* sendAndAsk(
        visit,
        { source: "email", email: textIn(form, "email"), token: challengeToken(form) },
        href,
      );
    }),
  ),
];

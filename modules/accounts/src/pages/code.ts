import { type Said, write } from "@repo/definition/texts";
import { signInPage } from "@repo/definition/wire";
import {
  button,
  form as formTo,
  formParts,
  goOn,
  hidden,
  html,
  inBold,
  leave,
  show,
  type Visit,
  textIn,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { accountSettings, cleanEmail } from "../people/rows.ts";
import { findSession } from "../sessions/sessions.ts";
import { arrive, type goFurther, guestCookie } from "../sign-in/arrive.ts";
import { addressAfter } from "../sign-in/browser.ts";
import { tooOften, useCode } from "../sign-in/code.ts";
import { codeMinutes, readCode } from "../sign-in/digits.ts";
import { forVisitors } from "../texts/index.ts";
import { codeChallenge } from "./challenge.ts";
import { codePath, detailsAddress, signInAddress } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { showSignIn } from "./sign-in.ts";

/** The input for a code from an email. */
export const codeInput = (visit: Visit, isWrong: boolean) => {
  const say = forVisitors.in(visit.language);
  return formParts(visit.language).input({
    name: "code",
    label: say("code"),
    help: say("codeHelp"),
    error: isWrong ? say("codeWrong") : undefined,
    attributes: {
      class: "code",
      autocomplete: "one-time-code",
      inputmode: "numeric",
      // The two groups would change places on a page from right to left.
      dir: "ltr",
      maxlength: 20,
      autofocus: true,
    },
  });
};

/** Asks for the code that went to an address. */
export const showCodeForm = Effect.fnUntraced(function* (
  visit: Visit,
  email: string,
  returnTo: string,
  {
    isWrong = false,
    notForAll = null,
    newGuest = null,
  }: {
    readonly isWrong?: boolean;
    readonly notForAll?: Said | null;
    /** The ID that this browser keeps from now on, if it had none. */
    readonly newGuest?: string | null;
  } = {},
) {
  const { signInWith } = yield* Effect.orDie(accountSettings);
  const canResend = signInWith.includes("email");
  const challenge = canResend ? yield* codeChallenge(visit) : null;
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">
      ${
        notForAll
          ? html`${write(notForAll, visit.language)}<br /><strong>${email}</strong>`
          : inBold(say("codeLead", { email, count: codeMinutes }), email)
      }
    </p>
    ${formTo(
      { to: codePath },
      hidden("returnTo", returnTo),
      hidden("email", email),
      codeInput(visit, isWrong),
      button(say("signIn")),
    )}
    <div class="others">
      ${
        canResend &&
        formTo(
          { to: signInPage },
          hidden("returnTo", returnTo),
          hidden("email", email),
          challenge?.mount,
          button(say("another"), "plain"),
        )
      }
      <a href="${signInAddress(returnTo)}">${say("otherAddress")}</a>
    </div>`;
  return yield* show(visit, {
    ...(challenge && { embeds: challenge.embeds }),
    title: say("codeTitle"),
    status: isWrong ? 422 : 200,
    body,
    ...(newGuest !== null && { cookies: [guestCookie(newGuest)] }),
  });
});

/** Leads somebody who has a session where they belong, with the cookies for their browser. */
export const lead = Effect.fnUntraced(function* (
  visit: Visit,
  { next, cookies }: Effect.Success<ReturnType<typeof goFurther>>,
  returnTo: string,
) {
  switch (next) {
    case "details":
      return yield* goOn(visit, detailsAddress(returnTo), cookies);
    case "over":
      return yield* startAgain(visit, returnTo);
    case "signed_in":
      return yield* leave(visit, new URL(returnTo), cookies);
  }
});

/** For somebody whose sign-in can't go on. In another window they may be signed in by now. */
export const startAgain = Effect.fnUntraced(function* (visit: Visit, returnTo: string | null) {
  const address = yield* addressAfter(visit, returnTo);
  if (yield* Effect.orDie(findSession)) return yield* leave(visit, address);
  const say = forVisitors.in(visit.language);
  return yield* showSignIn(visit, address.href, { status: 410, problem: say("over") });
});

export const codeRoutes = [
  accountRoute<PageServices>("GET", codePath, (visit) => startAgain(visit, null)),
  accountRoute<PageServices>(
    "POST",
    codePath,
    Effect.fnUntraced(function* (visit, form) {
      const { href } = yield* addressAfter(visit, textIn(form, "returnTo"));
      const email = cleanEmail(textIn(form, "email"));
      const used = yield* Effect.orDie(useCode(visit, email, readCode(textIn(form, "code"))));
      switch (used.is) {
        case "right":
          return yield* lead(
            visit,
            yield* Effect.orDie(arrive(visit, used.accountId, used.cookies)),
            href,
          );
        case "wrong":
          return yield* showCodeForm(visit, email, href, { isWrong: true });
        case "too_many": {
          const problem = write(tooOften("tooManyWrong", used.minutes), visit.language);
          return yield* showSignIn(visit, href, { status: 429, email, problem });
        }
      }
    }),
  ),
];

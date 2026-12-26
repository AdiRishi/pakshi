import { markOf, signInPage } from "@repo/definition/wire";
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

import { cleanEmail } from "../people/rows.ts";
import { endSession, findSession } from "../sessions/sessions.ts";
import { useCode } from "../sign-in/code.ts";
import { codeMinutes, readCode } from "../sign-in/digits.ts";
import { enter } from "../sign-in/enter.ts";
import { forVisitors } from "../texts/index.ts";
import { codePath, detailsAddress, signInAddress } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { addressAfter, showSignIn, tooOften } from "./sign-in.ts";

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
export const showCodeForm = (visit: Visit, email: string, returnTo: string, isWrong = false) => {
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">
      ${inBold(say("codeLead", { email, count: codeMinutes }), email)}
    </p>
    ${formTo(
      { to: codePath },
      hidden("returnTo", returnTo),
      hidden("email", email),
      codeInput(visit, isWrong),
      button(say("signIn")),
    )}
    <div class="others">
      ${formTo(
        { to: signInPage },
        hidden("returnTo", returnTo),
        hidden("email", email),
        button(say("another"), "plain"),
      )}
      <a href="${signInAddress(returnTo)}">${say("otherAddress")}</a>
    </div>`;
  return show(visit, { title: say("codeTitle"), status: isWrong ? 422 : 200, body });
};

/** Better Auth has made a session for somebody. They go where they belong, with its cookies. */
export const arrive = Effect.fnUntraced(function* (
  visit: Visit,
  accountId: string,
  returnTo: string,
  cookies: readonly string[],
) {
  // The session that this browser had before can be that of somebody else.
  yield* Effect.orDie(endSession);
  return yield* goFurther(visit, accountId, returnTo, cookies);
});

/** Lets somebody in who has a session, once the site knows about them what it needs. */
export const goFurther = Effect.fnUntraced(function* (
  visit: Visit,
  accountId: string,
  returnTo: string,
  cookies: readonly string[] = [],
) {
  const next = yield* Effect.orDie(enter(accountId, visit.language.tag));
  if (next === "details") return yield* goOn(visit, detailsAddress(returnTo), cookies);
  if (next === "over") return yield* startAgain(visit, returnTo);
  // The next one at this computer may be somebody else, and then nothing goes on by itself.
  const last = yield* Effect.promise(() => markOf(accountId));
  return yield* leave(visit, new URL(returnTo), [
    ...cookies,
    { kept: "last", value: last, seconds: 400 * 86_400 },
  ]);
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
          return yield* arrive(visit, used.accountId, href, used.cookies);
        case "wrong":
          return yield* showCodeForm(visit, email, href, true);
        case "too_many": {
          const problem = tooOften(visit, "tooManyWrong", used.minutes);
          return yield* showSignIn(visit, href, { status: 429, email, problem });
        }
      }
    }),
  ),
];

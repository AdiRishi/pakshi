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
  type NewCookie,
  type Visit,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { findSession } from "../sessions/sessions.ts";
import {
  codeMinutes,
  findAttempt,
  hasTriesLeft,
  readCode,
  tryCode,
  type Attempt,
} from "../sign-in/attempt.ts";
import { continueAs } from "../sign-in/proof.ts";
import { forVisitors } from "../texts/index.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { addressAfter, showSignIn, signInAddress, textIn } from "./sign-in.ts";

const codePath = `${signInPage}/code` as const;
export const detailsPath = `${signInPage}/details` as const;

const showCodeForm = (visit: Visit, { email, return_to }: Attempt, isWrong: boolean) => {
  const say = forVisitors.in(visit.language);
  const parts = formParts(visit.language);
  const body = html`<p class="lead">
      ${inBold(say("codeLead", { email: email ?? "", count: codeMinutes }), email ?? "")}
    </p>
    ${formTo(
      { to: codePath },
      hidden("returnTo", return_to),
      parts.input({
        name: "code",
        label: say("code"),
        help: say("codeHelp"),
        error: isWrong ? say("codeWrong") : undefined,
        attributes: {
          class: "code",
          autocomplete: "one-time-code",
          inputmode: "numeric",
          maxlength: 20,
          autofocus: true,
        },
      }),
      button(say("signIn")),
    )}
    <div class="others">
      ${formTo(
        { to: signInPage },
        hidden("returnTo", return_to),
        hidden("email", email ?? ""),
        button(say("another"), "plain"),
      )}
      <a href="${signInAddress(return_to)}">${say("otherAddress")}</a>
    </div>`;
  return show(visit, { title: say("codeTitle"), status: isWrong ? 422 : 200, body });
};

/** Goes where somebody belongs after they have shown that an address is theirs. */
export const goOnAs = Effect.fnUntraced(function* (
  visit: Visit,
  { id, return_to }: Pick<Attempt, "id" | "return_to">,
  email: string,
  cookies: readonly NewCookie[] = [],
) {
  const say = forVisitors.in(visit.language);
  const next = yield* Effect.orDie(
    continueAs({ attemptId: id, email, language: visit.language.tag }),
  );
  switch (next.is) {
    case "signed_in":
      return yield* leave(visit, new URL(return_to), next.cookies);
    case "details":
      return yield* goOn(visit, detailsPath, cookies);
    case "not_invited":
      return yield* showSignIn(visit, return_to, {
        status: 403,
        problem: say("notInvited", { email }),
      });
    case "over":
      return yield* showSignIn(visit, return_to, { status: 410, problem: say("over") });
  }
});

/**
 * For somebody whose attempt is gone. In another window they may be signed in by now. The form still
 * knows where they came from.
 */
export const startAgain = Effect.fnUntraced(function* (visit: Visit, form: FormData) {
  const address = yield* addressAfter(visit, textIn(form, "returnTo"));
  if (yield* Effect.orDie(findSession)) return yield* leave(visit, address);
  const say = forVisitors.in(visit.language);
  return yield* showSignIn(visit, address.href, { status: 410, problem: say("over") });
});

export const codeRoutes = [
  accountRoute<PageServices>(
    "GET",
    codePath,
    Effect.fnUntraced(function* (visit, form) {
      const attempt = yield* findAttempt(visit);
      if (!attempt?.code) return yield* startAgain(visit, form);
      return yield* showCodeForm(visit, attempt, false);
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    codePath,
    Effect.fnUntraced(function* (visit, form) {
      const say = forVisitors.in(visit.language);
      const tried = yield* tryCode(visit, readCode(textIn(form, "code")));
      if (!tried) {
        const usedUp = yield* findAttempt(visit);
        if (!usedUp?.code) return yield* startAgain(visit, form);
        return yield* showSignIn(visit, usedUp.return_to, {
          status: 429,
          email: usedUp.email ?? "",
          problem: say("usedUp"),
        });
      }
      const { attempt, isRight } = tried;
      if (isRight && attempt.email !== null) return yield* goOnAs(visit, attempt, attempt.email);
      if (hasTriesLeft(attempt)) return yield* showCodeForm(visit, attempt, true);
      return yield* showSignIn(visit, attempt.return_to, {
        status: 429,
        email: attempt.email ?? "",
        problem: say("usedUp"),
      });
    }),
  ),
];

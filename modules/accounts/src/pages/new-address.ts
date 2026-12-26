import { write } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { Call } from "@repo/module/runtime";
import {
  button,
  form as formTo,
  formParts,
  goOn,
  hidden,
  html,
  inBold,
  notice,
  show,
  type Visit,
  textIn,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { canSignIn } from "../people/may-sign-in.ts";
import { accountSettings, cleanEmail } from "../people/rows.ts";
import { tooOften } from "../sign-in/code.ts";
import { codeMinutes, readCode } from "../sign-in/digits.ts";
import { codesFor } from "../sign-in/limits.ts";
import { changeAddress, emailNewAddress } from "../sign-in/new-address.ts";
import { findClosed, minutesUntilNetwork, openCode } from "../sign-in/open-codes.ts";
import { forVisitors } from "../texts/index.ts";
import { codeInput } from "./code.ts";
import { forOwner, isRecent, signInAgain } from "./owner.ts";
import { accountPath, newAddressPath } from "./paths.ts";

const checkPath = `${newAddressPath}/code` as const;

const back = (visit: Visit) =>
  html`<div class="others">
    <a href="${accountPath}">${forVisitors.in(visit.language)("newAddressNo")}</a>
  </div>`;

interface Tried {
  readonly status?: number;
  readonly value?: string;
  readonly error?: string;
  /** What went wrong, if it isn't the address. */
  readonly problem?: string;
}

const askForAddress = (visit: Visit, { status = 200, value = "", error, problem }: Tried = {}) => {
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">${say("newAddressLead")}</p>
    ${problem !== undefined && notice(problem, true)}
    ${formTo(
      { to: newAddressPath },
      formParts(visit.language).input({
        name: "email",
        label: say("newAddress"),
        value,
        error,
        attributes: {
          type: "email",
          autocomplete: "email",
          autocapitalize: "none",
          spellcheck: "false",
          maxlength: 254,
          autofocus: !visit.framed,
        },
      }),
      button(say("emailCode")),
    )}
    ${back(visit)}`;
  return show(visit, { title: say("newAddressTitle"), status, body });
};

const askForCode = (visit: Visit, email: string, isWrong = false) => {
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">
      ${inBold(say("codeLead", { email, count: codeMinutes }), email)}
    </p>
    ${formTo(
      { to: checkPath },
      hidden("email", email),
      codeInput(visit, isWrong),
      button(say("newAddressYes")),
    )}
    <div class="others">
      ${formTo({ to: newAddressPath }, hidden("email", email), button(say("another"), "plain"))}
      <a href="${accountPath}">${say("newAddressNo")}</a>
    </div>`;
  return show(visit, { title: say("codeTitle"), status: isWrong ? 422 : 200, body });
};

/** A site where people come only with Google may send no emails. */
const canChange = Effect.map(Effect.orDie(accountSettings), ({ signInWith }) =>
  signInWith.includes("email"),
);

export const newAddressRoutes = [
  forOwner(
    "GET",
    newAddressPath,
    Effect.fnUntraced(function* (visit, account) {
      if (!(yield* canChange)) return yield* goOn(visit, accountPath);
      if (yield* isRecent(account)) return yield* askForAddress(visit);
      const say = forVisitors.in(visit.language);
      const body = html`<p class="lead">${say("newAddressAgainWhy")}</p>
        ${formTo({ to: newAddressPath }, button(say("goOn")))} ${back(visit)}`;
      return yield* show(visit, { title: say("deleteAgain"), body });
    }),
    newAddressPath,
  ),
  forOwner(
    "POST",
    newAddressPath,
    Effect.fnUntraced(function* (visit, account, form) {
      if (!(yield* canChange)) return yield* goOn(visit, accountPath);
      if (!(yield* isRecent(account))) return yield* signInAgain(visit, newAddressPath);
      const say = forVisitors.in(visit.language);
      const written = textIn(form, "email");
      const email = cleanEmail(written);
      if (!isEmailAddress(email))
        return yield* askForAddress(visit, {
          status: 422,
          value: written,
          error: say("emailWrong"),
        });
      if (email === account.email) return yield* goOn(visit, accountPath);
      if (!(yield* Effect.orDie(canSignIn({ ...account, email }))))
        return yield* askForAddress(visit, {
          status: 422,
          value: email,
          error: say("newAddressClosed"),
        });
      const { visitor } = yield* Call;
      const codes = codesFor(email, { address: visitor?.address ?? null, browser: null });
      const minutes =
        (yield* minutesUntilNetwork) ??
        (yield* findClosed({ inBrowser: false }))?.minutes ??
        (yield* codes.takeFromHere) ??
        (yield* codes.takeFromAll) ??
        (yield* openCode(email, visitor?.guest ?? account.id))?.minutes ??
        null;
      if (minutes !== null) {
        const problem = write(tooOften("tooMany", minutes), visit.language);
        return yield* askForAddress(visit, { status: 429, value: email, problem });
      }
      return yield* emailNewAddress(visit, account, email).pipe(
        Effect.andThen(askForCode(visit, email)),
        Effect.catchTag("Refusal", ({ message, says = message }) =>
          askForAddress(visit, {
            status: 503,
            value: email,
            problem: write(says, visit.language),
          }),
        ),
        Effect.orDie,
      );
    }),
    newAddressPath,
  ),
  forOwner(
    "POST",
    checkPath,
    Effect.fnUntraced(function* (visit, account, form) {
      const say = forVisitors.in(visit.language);
      const email = cleanEmail(textIn(form, "email"));
      const code = readCode(textIn(form, "code"));
      const changed = yield* Effect.orDie(changeAddress(visit, account, email, code));
      switch (changed.is) {
        case "right":
          return yield* goOn(visit, `${accountPath}?saved`, changed.cookies);
        case "over":
          return yield* goOn(visit, accountPath);
        case "wrong":
          return yield* askForCode(visit, email, true);
        case "taken":
          return yield* askForAddress(visit, {
            status: 409,
            value: email,
            error: say(changed.hasAccount ? "newAddressTaken" : "newAddressKnown"),
          });
        case "too_many": {
          const problem = write(tooOften("tooManyWrong", changed.minutes), visit.language);
          return yield* askForAddress(visit, { status: 429, value: email, problem });
        }
      }
    }),
    newAddressPath,
  ),
];

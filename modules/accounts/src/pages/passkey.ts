import { write } from "@repo/definition/texts";
import { Call } from "@repo/module/runtime";
import { answerScript, textIn, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { findSignedIn } from "../people/rows.ts";
import { endSession, noSession } from "../sessions/sessions.ts";
import { arrive } from "../sign-in/arrive.ts";
import { addressAfter, ownSignInPage, pathOf } from "../sign-in/browser.ts";
import { tooOften } from "../sign-in/code.ts";
import { mayUsePasskey, newPasskeys } from "../sign-in/limits.ts";
import {
  addPasskey,
  askForNewPasskey,
  askForPasskey,
  hasTooMany,
  usePasskey,
} from "../sign-in/passkeys.ts";
import { forget, remember } from "../sign-in/progress.ts";
import { forVisitors } from "../texts/index.ts";
import { isRecent } from "./owner.ts";
import { detailsAddress, newPasskeyPath, passkeyPath } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

/*
 * Two addresses for the hooks of `pakshi/react`. Each is asked twice: for the question that the browser
 * puts to its owner, and with the answer. Only a script can do that, so they answer with JSON.
 */

const credential = {
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
};
const Used = Schema.fromJsonString(
  Schema.Struct({
    ...credential,
    response: Schema.Struct({
      clientDataJSON: Schema.String,
      authenticatorData: Schema.String,
      signature: Schema.String,
    }),
  }),
);
const Made = Schema.fromJsonString(
  Schema.Struct({
    ...credential,
    response: Schema.Struct({
      clientDataJSON: Schema.String,
      authenticatorData: Schema.String,
      transports: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  }),
);
const readUsed = Schema.decodeUnknownOption(Used);
const readMade = Schema.decodeUnknownOption(Made);

/** With this in it, the browser has asked its owner already. */
const hasAnswer = (form: FormData) => form.has("answer");
/**
 * What the owner did, unless it is longer than any that a phone gives. The longest ID and a large key
 * need about 6,000 characters. What is in it is saved and goes out again with each question.
 */
const longestAnswer = 10_000;
function answerIn(form: FormData) {
  const answer = textIn(form, "answer");
  return answer.length > longestAnswer ? "" : answer;
}

/**
 * Leads to the page for signing in. It ends an old session, because that page leads on whoever still has
 * one, and says why.
 */
const signInFirst = Effect.fnUntraced(function* (visit: Visit, asked: string, isOld: boolean) {
  const page = yield* ownSignInPage(visit, yield* addressAfter(visit, asked));
  if (!isOld) return yield* answerScript(visit, { to: pathOf(page) });
  yield* Effect.orDie(endSession);
  const problem = forVisitors.in(visit.language)("passkeyAgainWhy");
  return yield* answerScript(
    visit,
    { to: pathOf(page) },
    { cookies: [noSession, remember({ problem })] },
  );
});

const mayBegin = Effect.flatMap(Call, ({ visitor }) => mayUsePasskey(visitor?.address ?? null));

export const passkeyRoutes = [
  accountRoute<PageServices>(
    "POST",
    passkeyPath,
    Effect.fnUntraced(function* (visit, form) {
      const failed = forVisitors.in(visit.language)("passkeyFailed");
      if (!hasAnswer(form)) {
        if (!(yield* mayBegin)) return yield* answerScript(visit, { failed }, { status: 429 });
        const { options, cookies } = yield* Effect.orDie(askForPasskey(visit));
        return yield* answerScript(visit, { options, failed }, { cookies });
      }
      const answer = Option.getOrNull(readUsed(answerIn(form)));
      const used =
        answer &&
        (yield* Effect.orDie(usePasskey(visit, { ...answer, clientExtensionResults: {} })));
      if (!used) return yield* answerScript(visit, { failed }, { status: 422 });
      const returnTo = yield* addressAfter(visit, textIn(form, "returnTo"));
      const { next, cookies } = yield* Effect.orDie(arrive(visit, used.accountId, used.cookies));
      if (next === "over") return yield* answerScript(visit, { failed }, { status: 422 });
      const to = next === "details" ? detailsAddress(returnTo.href) : pathOf(returnTo);
      return yield* answerScript(visit, { to }, { cookies: [...cookies, forget] });
    }),
  ),
  accountRoute<PageServices>(
    "POST",
    newPasskeyPath,
    Effect.fnUntraced(function* (visit, form) {
      const say = forVisitors.in(visit.language);
      const failed = say("passkeyNotAdded");
      const account = yield* Effect.orDie(findSignedIn);
      // A passkey opens the account for good, so nobody adds one on a phone that lies around.
      const isRecentEnough = account && (yield* isRecent(account, hasAnswer(form) ? 5 : 0));
      if (!account || !isRecentEnough)
        return yield* signInFirst(visit, textIn(form, "returnTo"), account !== null);
      if (yield* Effect.orDie(hasTooMany(account.id)))
        return yield* answerScript(visit, { failed: say("passkeyTooMany") }, { status: 422 });
      const tooMany = (minutes: number) => {
        const said = write(tooOften("passkeyTooOften", minutes), visit.language);
        return answerScript(visit, { failed: said }, { status: 429 });
      };
      if (!hasAnswer(form)) {
        const minutes = yield* newPasskeys(account.id).minutesLeft;
        if (minutes !== null) return yield* tooMany(minutes);
        if (!(yield* mayBegin)) return yield* answerScript(visit, { failed }, { status: 429 });
        const { options, cookies } = yield* Effect.orDie(askForNewPasskey(visit));
        const words = { failed, there: say("passkeyThere") };
        return yield* answerScript(visit, { options, ...words }, { cookies });
      }
      const answer = Option.getOrNull(readMade(answerIn(form)));
      if (!answer) return yield* answerScript(visit, { failed }, { status: 422 });
      const added = yield* Effect.orDie(
        addPasskey(visit, account, { ...answer, clientExtensionResults: {} }),
      );
      switch (added.is) {
        case "right":
          return yield* answerScript(visit, { isAdded: true });
        case "wrong":
          return yield* answerScript(visit, { failed }, { status: 422 });
        case "too_many":
          return yield* tooMany(added.minutes);
      }
    }),
  ),
];

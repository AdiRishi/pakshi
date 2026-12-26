import type { AuthRefused } from "@repo/better-auth";
import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { codeEmail, strangerEmail } from "../emails.ts";
import { accountSettings, findAccountByEmail } from "../people/rows.ts";
import { Auth } from "./auth.ts";
import { codeMinutes } from "./digits.ts";
import { guessing } from "./limits.ts";

/** Whether somebody with this address can sign in here at all, once they have proven it. */
const mayComeIn = Effect.fnUntraced(function* (email: string) {
  const { join } = yield* accountSettings;
  return join === "anyone" || (yield* findAccountByEmail(email)) !== null;
});

/** A code for an address, and until when it works. `null` if nobody can sign in with it. */
export const codeFor = Effect.fnUntraced(function* (
  visit: Pick<Visit, "url" | "headers">,
  email: string,
) {
  if (!(yield* mayComeIn(email))) return null;
  const { ask } = yield* Auth;
  const { code } = yield* ask(visit, (api, headers) =>
    api.sendVerificationOTP({ body: { email, type: "sign-in" }, headers }),
  );
  if (code === null) return null;
  return { code, expiresAt: (yield* Clock.currentTimeMillis) + codeMinutes * 60_000 };
});

/**
 * Sends the code. On a site for invited people, a stranger gets an email without one. The page says
 * the same to both, so it tells nobody who has an account.
 */
export const emailCode = Effect.fnUntraced(function* (visit: Visit, to: string) {
  const { name: site } = (yield* Call).release.definition;
  const made = yield* codeFor(visit, to);
  const { tell } = yield* Email;
  const reader: Reader = visit.language;
  const now = yield* Clock.currentTimeMillis;
  const until = made?.expiresAt ?? now + codeMinutes * 60_000;
  const sending = { to, reader, secret: { until } };
  yield* made
    ? tell(codeEmail, { site, code: made.code }, sending)
    : tell(strangerEmail, { site }, sending);
});

const whyNot = ({ code }: AuthRefused) =>
  Effect.succeed({
    is:
      code === "OTP_EXPIRED"
        ? ("over" as const)
        : code === "TOO_MANY_ATTEMPTS"
          ? ("used_up" as const)
          : ("wrong" as const),
  });

/**
 * Signs a browser in with a code. It can come from any browser, because somebody can ask for it on a
 * computer and read it on a phone.
 */
export const useCode = Effect.fnUntraced(function* (visit: Visit, email: string, code: string) {
  const guess = guessing(email, (yield* Call).visitor?.address ?? null);
  if (!(yield* guess.isAllowed)) return { is: "used_up" } as const;
  if (!(yield* mayComeIn(email))) return { is: "wrong" } as const;
  const { ask } = yield* Auth;
  const asked = yield* ask(visit, (api, headers) =>
    api.signInEmailOTP({ body: { email, otp: code }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", whyNot));
  if ("is" in asked) return asked;
  yield* guess.wasRight;
  const { user } = asked.answer.response;
  const cookies = asked.answer.headers.getSetCookie();
  return { is: "right", accountId: user.id, cookies } as const;
});

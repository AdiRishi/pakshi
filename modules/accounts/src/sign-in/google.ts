import { signInPage } from "@repo/definition/wire";
import { Call, log, note, Settings } from "@repo/module/runtime";
import type { Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { Auth } from "./auth.ts";
import { authPath } from "./better-auth.ts";
import type { OfBrowser } from "./browser.ts";

export const googlePath = `${signInPage}/google` as const;
/** Better Auth decides where Google sends somebody back to. */
export const googleReturnPath = `${authPath}/callback/google` as const;
export const googleOrigin = "https://accounts.google.com";

const settings = Effect.gen(function* () {
  const { get } = yield* Settings;
  return {
    clientId: Redacted.value(yield* get("GOOGLE_CLIENT_ID")),
    clientSecret: Redacted.value(yield* get("GOOGLE_CLIENT_SECRET")),
  };
});

/** Google's page, where the visitor chooses an account, and the cookies for their way back. */
export const goToGoogle = Effect.fnUntraced(function* (browser: OfBrowser, returnTo: string) {
  const { ask } = yield* Auth;
  const { answer } = yield* ask(
    browser,
    (api, headers) =>
      api.signInSocial({
        body: {
          provider: "google",
          callbackURL: returnTo,
          errorCallbackURL: returnTo,
          disableRedirect: true,
        },
        headers,
        returnHeaders: true,
      }),
    { google: yield* settings },
  );
  const { url } = answer.response;
  if (url === undefined) return yield* Effect.die(new Error("Better Auth has no page of Google."));
  return { address: new URL(url), cookies: answer.headers.getSetCookie() };
});

/** Why it didn't work, as Google or Better Auth say it. Anybody can write another one into the address. */
const reasons = new Set([
  "access_denied",
  "email_not_found",
  "invalid_callback_request",
  "invalid_code",
  "no_code",
  "oauth_provider_not_found",
  "state_mismatch",
  "state_not_found",
  "state_security_mismatch",
  "unable_to_get_user_info",
  "unable_to_link_account",
]);

/**
 * What came of it. `returnTo` is missing if the answer belongs to another browser. Google may name an
 * address that it isn't certain about, and then its owner has to prove it with a code.
 */
export const backFromGoogle = Effect.fnUntraced(function* (visit: Visit) {
  const { ask } = yield* Auth;
  const { answer, accountId, google } = yield* ask(
    visit,
    (api, headers) =>
      api.callbackOAuth({
        method: "GET",
        params: { id: "google" },
        query: Object.fromEntries(visit.url.searchParams),
        headers,
        asResponse: true,
      }),
    { google: yield* settings },
  );
  const leadsTo = new URL(answer.headers.get("Location") ?? "/", visit.url);
  const error = leadsTo.searchParams.get("error");
  leadsTo.searchParams.delete("error");
  leadsTo.searchParams.delete("error_description");
  const isOver = leadsTo.pathname === `${authPath}/error`;
  const cookies = answer.headers.getSetCookie();
  if (accountId === null && error !== null) {
    yield* note({ code: reasons.has(error) ? error : "other" });
    yield* log.warning("Google didn't sign somebody in");
  }
  const { join } = (yield* Call).release.definition.accounts ?? {};
  return {
    accountId,
    cookies,
    email: google?.email ?? null,
    needsCode: accountId === null && google?.isCertain === false,
    isStranger: accountId === null && google?.isCertain === true && join === "invited",
    returnTo: isOver ? null : leadsTo.href,
  };
});

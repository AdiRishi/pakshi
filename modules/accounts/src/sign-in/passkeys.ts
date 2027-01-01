import type { Reader } from "@repo/definition/texts";
import { epochMillis } from "@repo/definition/time";
import { Email } from "@repo/email";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { passkeyEmail } from "../emails.ts";
import type { SignedInRow } from "../people/rows.ts";
import { timeText } from "../sessions/sessions.ts";
import { Auth } from "./auth.ts";
import { forLibrary, namesItself, type NewCredential } from "./authenticator.ts";
import type { UsedPasskey } from "./better-auth.ts";
import type { OfBrowser } from "./browser.ts";
import { describeDevice, madeIn } from "./device.ts";
import { newPasskeys } from "./limits.ts";

/** Every opened sign-in page writes a question, and most are never answered. */
const forgetOldQuestions = Effect.gen(function* () {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_codes
    WHERE expires_at <= ${timeText(yield* Clock.currentTimeMillis)}`;
});

/** What the browser asks its owner with. The cookie holds which question it was, and works once. */
export const askForPasskey = Effect.fnUntraced(function* (browser: OfBrowser) {
  yield* forgetOldQuestions;
  const { ask } = yield* Auth;
  const { answer } = yield* ask(browser, (api, headers) =>
    api.generatePasskeyAuthenticationOptions({ headers, returnHeaders: true }),
  );
  return { options: JSON.stringify(answer.response), cookies: answer.headers.getSetCookie() };
});

/** Signs a browser in with what came back, or gives `null`. */
export const usePasskey = Effect.fnUntraced(function* (browser: OfBrowser, response: UsedPasskey) {
  const { ask } = yield* Auth;
  const asked = yield* ask(browser, (api, headers) =>
    api.verifyPasskeyAuthentication({ body: { response }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", () => Effect.succeed(null)));
  if (!asked || asked.accountId === null) return null;
  return { accountId: asked.accountId, cookies: asked.answer.headers.getSetCookie() };
});

/** The same two steps for somebody who is signed in and wants a passkey on this phone or computer. */
export const askForNewPasskey = Effect.fnUntraced(function* (browser: OfBrowser) {
  yield* forgetOldQuestions;
  const { ask } = yield* Auth;
  const { answer } = yield* ask(browser, (api, headers) =>
    api.generatePasskeyRegistrationOptions({ headers, returnHeaders: true }),
  );
  return { options: JSON.stringify(answer.response), cookies: answer.headers.getSetCookie() };
});

/** Nobody has more phones and computers, and each new passkey sends an email. */
const mostPasskeys = 20;
export const hasTooMany = Effect.fnUntraced(function* (accountId: string) {
  return (yield* listPasskeys(accountId)).length >= mostPasskeys;
});

export const addPasskey = Effect.fnUntraced(function* (
  browser: OfBrowser,
  { id, email }: SignedInRow,
  credential: NewCredential,
) {
  const { sql } = yield* Database;
  const minutes = yield* newPasskeys(id).take;
  if (minutes !== null) return { is: "too_many", minutes } as const;
  if (!namesItself(credential)) return { is: "wrong" } as const;
  const taken = yield* sql`SELECT 1 FROM accounts_passkeys WHERE credential_id = ${credential.id}`;
  if (taken.length) return { is: "wrong" } as const;
  const { ask } = yield* Auth;
  const body = { response: forLibrary(credential), name: describeDevice(browser) };
  const isAdded = yield* ask(browser, (api, headers) =>
    api.verifyPasskeyRegistration({ body, headers, returnHeaders: true }),
  ).pipe(
    Effect.as(true),
    Effect.catchTag("AuthRefused", () => Effect.succeed(false)),
  );
  if (!isAdded) return { is: "wrong" } as const;
  yield* tellOwner(email, browser.language);
  return { is: "right" } as const;
});

/** Somebody else can have used their phone or their mailbox for it. */
const tellOwner = Effect.fnUntraced(function* (to: string, reader: Reader) {
  const { name: site } = (yield* Call).release.definition;
  yield* (yield* Email).tell(passkeyEmail, { site }, { to, reader, secret: false });
});

const readPasskeys = rowsOf(
  Schema.Struct({ id: Schema.String, made: Schema.String, created_at: Schema.String }),
);

/** All of them, also those that only work at another address of the site. */
export const listPasskeys = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const rows = yield* readPasskeys(sql`SELECT id, made, created_at FROM accounts_passkeys
    WHERE account_id = ${accountId} ORDER BY created_at, id`);
  return rows.map(({ id, made, created_at }) => ({
    id,
    ...madeIn(made),
    createdAt: epochMillis(created_at),
  }));
});

const readCount = rowsOf(Schema.Struct({ people: Schema.Int }));
/** For whoever gives the site another address. */
export const countPasskeyOwners = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [counted] = yield* readCount(
    sql`SELECT count(DISTINCT account_id) AS people FROM accounts_passkeys`,
  );
  return counted?.people ?? 0;
});

export const removePasskey = Effect.fnUntraced(function* (accountId: string, id: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_passkeys WHERE id = ${id} AND account_id = ${accountId}`;
});

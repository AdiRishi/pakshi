import type { Reader } from "@repo/definition/texts";
import { Email } from "@repo/email";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { passkeyEmail } from "../emails.ts";
import type { SignedInRow } from "../people/rows.ts";
import { Auth } from "./auth.ts";
import type { MadePasskey, UsedPasskey } from "./better-auth.ts";
import type { OfBrowser } from "./browser.ts";

/** What the browser asks its owner with. The cookie holds which question it was, and works once. */
export const askForPasskey = Effect.fnUntraced(function* (browser: OfBrowser) {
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
  const { ask } = yield* Auth;
  const { answer } = yield* ask(browser, (api, headers) =>
    api.generatePasskeyRegistrationOptions({ headers, returnHeaders: true }),
  );
  return { options: JSON.stringify(answer.response), cookies: answer.headers.getSetCookie() };
});

export const addPasskey = Effect.fnUntraced(function* (
  browser: OfBrowser,
  { id, email }: SignedInRow,
  response: MadePasskey,
) {
  const { ask } = yield* Auth;
  const asked = yield* ask(browser, (api, headers) =>
    api.verifyPasskeyRegistration({ body: { response }, headers, returnHeaders: true }),
  ).pipe(Effect.catchTag("AuthRefused", () => Effect.succeed(null)));
  if (!asked) return false;
  const { sql } = yield* Database;
  yield* sql`UPDATE accounts_passkeys SET host = ${browser.url.hostname}
    WHERE id = ${asked.answer.response.id} AND account_id = ${id}`;
  yield* tellOwner(email, browser.language);
  return true;
});

/** Somebody else can have used their phone or their mailbox for it. */
const tellOwner = Effect.fnUntraced(function* (to: string, reader: Reader) {
  const { name: site } = (yield* Call).release.definition;
  yield* (yield* Email).tell(passkeyEmail, { site }, { to, reader, secret: false });
});

const readPasskeys = rowsOf(Schema.Struct({ id: Schema.String, created_at: Schema.String }));

/** Those that work at this address. After a move to another domain, the old ones open nothing. */
export const listPasskeys = Effect.fnUntraced(function* (accountId: string, host: string) {
  const { sql } = yield* Database;
  const rows = yield* readPasskeys(sql`SELECT id, created_at FROM accounts_passkeys
    WHERE account_id = ${accountId} AND host = ${host} ORDER BY created_at, id`);
  return rows.map(({ id, created_at }) => ({ id, createdAt: Date.parse(created_at) }));
});

export const removePasskey = Effect.fnUntraced(function* (accountId: string, id: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_passkeys WHERE id = ${id} AND account_id = ${accountId}`;
});

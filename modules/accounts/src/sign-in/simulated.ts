import { visitorCookieName } from "@repo/definition/wire";
import { Database, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findAccount, noAccount, pakshiSignIn } from "../people/rows.ts";
import { Auth } from "./auth.ts";
import { letIn } from "./let-in.ts";

/** For tests: signs in without a code, and gives the value of the browser's cookie. */
export const simulatedSession = Effect.fnUntraced(function* (accountId: string) {
  yield* pakshiSignIn;
  const account = yield* findAccount(accountId);
  if (!account) return yield* noAccount(accountId);
  const url = new URL((yield* Site).address);
  const { ask } = yield* Auth;
  const { answer } = yield* Effect.orDie(
    ask({ url, headers: new Headers() }, (api) =>
      api.openSession({ body: { userId: accountId }, returnHeaders: true }),
    ),
  );
  yield* (yield* Database).transaction(letIn(account, null));
  const start = `${visitorCookieName("session", url)}=`;
  const cookie = answer.headers.getSetCookie().find((one) => one.startsWith(start)) ?? "";
  return cookie.slice(start.length).split(";", 1)[0] ?? "";
});

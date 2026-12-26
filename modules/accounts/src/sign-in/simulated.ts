import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findAccount, noAccount } from "../people/rows.ts";
import { startSession } from "../sessions/sessions.ts";
import { letIn } from "./let-in.ts";

/** For tests: signs in without a code, and gives the value of the browser's cookie. */
export const simulatedSession = Effect.fnUntraced(function* (accountId: string) {
  const account = yield* findAccount(accountId);
  if (!account) return yield* noAccount(accountId);
  const { statements } = yield* letIn(account, account, {});
  const session = yield* startSession(accountId);
  yield* (yield* Database).batch([...statements, ...session.statements]);
  return session.cookie.value;
});

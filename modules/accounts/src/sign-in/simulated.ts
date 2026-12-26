import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findAccount, noAccount } from "../people/rows.ts";
import { startSession } from "../sessions/sessions.ts";
import { letIn } from "./let-in.ts";

/** For tests: signs in without a code, and gives the value of the browser's cookie. */
export const simulatedSession = Effect.fnUntraced(function* (accountId: string) {
  const { transaction } = yield* Database;
  const { value } = yield* transaction(
    Effect.gen(function* () {
      const account = yield* findAccount(accountId);
      if (!account) return yield* noAccount(accountId);
      yield* letIn(account, account, {});
      return yield* startSession(accountId);
    }),
  );
  return value;
});

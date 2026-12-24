import type { Database } from "@pakshi/runtime";
import type { TwoStepChoice } from "@repo/auth-contract/site";
import { and, eq, inArray } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { twoFactors, users } from "./tables.js";

/**
 * Removes the second factor for visitors who cannot pass it any more. They sign in with their
 * first factor afterwards, and a trigger ends their sessions.
 */
export function turnOffTwoStep({ db, batch }: Database["Service"]) {
  return Effect.fnUntraced(function* (choice: TwoStepChoice) {
    const chosen = "email" in choice ? eq(users.email, choice.email.toLowerCase()) : undefined;
    const [, changed] = yield* batch([
      db
        .delete(twoFactors)
        .where(inArray(twoFactors.userId, db.select({ id: users.id }).from(users).where(chosen))),
      db
        .update(users)
        .set({ twoFactorEnabled: false })
        .where(and(eq(users.twoFactorEnabled, true), chosen))
        .returning({ id: users.id }),
    ]);
    return { visitors: changed.length };
  });
}

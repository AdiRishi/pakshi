import { Caller, Database, Site } from "@pakshi/runtime";
import type { TwoStepChoice, VisitorChange } from "@repo/auth-contract/site";
import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { history, twoFactors, users, verifications } from "./tables.js";

const day = 24 * 60 * 60 * 1000;
const yearAgo = (now: number) => new Date(now - 365 * day).toISOString();

export interface Visitor {
  readonly id: string;
  readonly email: string;
}

/** False only once the account is gone. A failed read fails the caller. */
export function accountExists({ db, run }: Database["Service"]) {
  return (id: string) =>
    run(db.select({ id: users.id }).from(users).where(eq(users.id, id))).pipe(
      Effect.map((found) => found.length > 0),
      Effect.orDie,
    );
}

/** What visitors and staff can do to an account as a whole. */
export const openAccounts = Effect.fnUntraced(function* () {
  const { db, run, batch } = yield* Database;
  const site = yield* Site;

  const find = Effect.fnUntraced(function* (email: string) {
    const [found] = yield* run(db.select().from(users).where(eq(users.email, email.toLowerCase())));
    return found;
  });

  /** Names the staff member and the visitor's ID, and never the visitor's address. */
  const remember = Effect.fnUntraced(function* (
    action: VisitorChange["action"],
    visitor: string | null,
  ) {
    const { staff } = yield* Caller;
    const at = new Date(yield* Clock.currentTimeMillis).toISOString();
    return staff
      ? [
          db
            .insert(history)
            .values({ at, staffId: staff.id, staffEmail: staff.email, action, visitor }),
        ]
      : [];
  });

  /** Deletes the account with everything that signs it in, and tells the site. */
  const remove = Effect.fnUntraced(function* ({ id, email }: Visitor) {
    yield* batch([
      db
        .delete(verifications)
        .where(
          or(
            eq(verifications.value, id),
            inArray(verifications.identifier, [
              `sign-in-otp-${email}`,
              `forget-password-otp-${email}`,
            ]),
          ),
        ),
      db.delete(users).where(eq(users.id, id)),
      ...(yield* remember("deleted", id)),
      ...(yield* site.event("event:visitor.deleted", { id }, id)),
    ]);
  });

  return {
    remove,

    removeByEmail: Effect.fnUntraced(function* ({ email }: { readonly email: string }) {
      const visitor = yield* find(email);
      if (visitor) yield* remove(visitor);
      return { deleted: visitor !== undefined };
    }),

    /**
     * Removes the second factor for visitors who cannot pass it any more. They sign in with
     * their first factor afterwards, and a trigger ends their sessions.
     */
    turnOffTwoStep: Effect.fnUntraced(function* (choice: TwoStepChoice) {
      const visitor = "email" in choice ? yield* find(choice.email) : null;
      if (visitor === undefined || visitor?.twoFactorEnabled === false) return { visitors: 0 };
      const chosen = visitor ? eq(users.id, visitor.id) : undefined;
      const [, changed] = yield* batch([
        db
          .delete(twoFactors)
          .where(inArray(twoFactors.userId, db.select({ id: users.id }).from(users).where(chosen))),
        db
          .update(users)
          .set({ twoFactorEnabled: false })
          .where(and(eq(users.twoFactorEnabled, true), chosen))
          .returning({ id: users.id }),
        ...(yield* remember("two-step-off", visitor && visitor.id)),
      ]);
      return { visitors: changed.length };
    }),

    /** What staff did to visitors' accounts, newest first. */
    history: Effect.fnUntraced(function* () {
      const rows = yield* run(
        db.select().from(history).orderBy(desc(history.at), desc(history.id)).limit(100),
      );
      return rows.map(({ at, staffId, staffEmail, action, visitor }) => ({
        at,
        staff: { id: staffId, email: staffEmail },
        action,
        visitor,
      }));
    }),

    forgetHistory: Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* run(db.delete(history).where(lt(history.at, yearAgo(now))));
    }),
  };
});

import { Caller, Database, Site, type Users } from "@pakshi/runtime";
import type { TwoStepChoice, VisitorChoice } from "@repo/auth-contract/site";
import { and, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { history, rateLimits, twoFactors, users, verifications } from "./tables.js";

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

const hasAddress = (text: string) => sql`instr(${users.email}, ${text.trim().toLowerCase()}) > 0`;

/** For staff pages of other modules, which only keep an ID. */
export function openDirectory({
  db,
  run,
}: Database["Service"]): Pick<Users["Service"], "find" | "addressed"> {
  const account = { id: users.id, email: users.email };
  return {
    find: (which) => {
      const found = db.select(account).from(users).orderBy(users.email);
      const query =
        "ids" in which
          ? found.where(
              sql`${users.id} IN (SELECT value FROM json_each(${JSON.stringify(which.ids)}))`,
            )
          : found.where(hasAddress(which.search)).limit(50);
      return run(query).pipe(Effect.orDie);
    },
    addressed: (text) => sql`SELECT id FROM ${users} WHERE ${hasAddress(text)}`,
  };
}

type Statement = Parameters<Database["Service"]["batch"]>[0][number];

/** What visitors and staff can do to an account as a whole. */
export const openAccounts = Effect.fnUntraced(function* () {
  const database = yield* Database;
  const { db, run, batch } = database;
  const site = yield* Site;

  const find = Effect.fnUntraced(function* (which: SQL | undefined) {
    const [found] = yield* run(db.select().from(users).where(which).limit(1));
    return found;
  });

  /**
   * Makes a change with its entry in the history, or neither when it applies to no account any
   * more. The entry names the staff member, or nobody when the visitor made the change. It has
   * the visitor's ID and never their address.
   */
  const change = Effect.fnUntraced(function* (
    action: (typeof history.$inferInsert)["action"],
    { visitor, applies }: { readonly visitor: string | null; readonly applies: SQL | undefined },
    statements: readonly Statement[],
  ) {
    const { staff } = yield* Caller;
    const now = new Date(yield* Clock.currentTimeMillis).toISOString();
    // Without an account this is null, which the column refuses, so the batch saves nothing.
    const at = sql<string>`(SELECT ${now} FROM ${users} WHERE ${applies} LIMIT 1)`;
    const entry = { at, staffId: staff?.id, staffEmail: staff?.email, action, visitor };
    return yield* batch([db.insert(history).values(entry), ...statements]).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.flatMap(find(applies), (found) =>
          found ? Effect.fail(error) : Effect.succeed(false),
        ),
      ),
    );
  });

  /**
   * Deletes the account with everything that signs it in, and tells the site. False when the
   * account had already gone.
   */
  const remove = Effect.fnUntraced(function* ({ id, email }: Visitor) {
    const codes = [`sign-in-otp-${email}`, `forget-password-otp-${email}`];
    const account = eq(users.id, id);
    return yield* change("deleted", { visitor: id, applies: account }, [
      db
        .delete(verifications)
        .where(or(eq(verifications.value, id), inArray(verifications.identifier, codes))),
      db.delete(users).where(account),
      ...(yield* site.event("event:visitor.deleted", { visitor: { id } }, id)),
    ]);
  });

  const chosen = (choice: VisitorChoice) =>
    "id" in choice ? eq(users.id, choice.id) : eq(users.email, choice.email.toLowerCase());

  return {
    exists: accountExists(database),
    remove,

    removeChosen: Effect.fnUntraced(function* (choice: VisitorChoice) {
      const visitor = yield* find(chosen(choice));
      return { deleted: visitor !== undefined && (yield* remove(visitor)) };
    }),

    /**
     * Removes the second factor for visitors who cannot pass it any more. They sign in with
     * their first factor afterwards, and a trigger ends their sessions.
     */
    turnOffTwoStep: Effect.fnUntraced(function* (choice: TwoStepChoice) {
      const applies = and(
        eq(users.twoFactorEnabled, true),
        "everyone" in choice ? undefined : chosen(choice),
      );
      const enrolled = yield* run(db.select({ id: users.id }).from(users).where(applies));
      const [first] = enrolled;
      if (!first) return { visitors: 0 };
      const ids = db.select({ id: users.id }).from(users).where(applies);
      const visitor = "everyone" in choice ? null : first.id;
      const changed = yield* change("two-step-off", { visitor, applies }, [
        db.delete(twoFactors).where(inArray(twoFactors.userId, ids)),
        db.update(users).set({ twoFactorEnabled: false }).where(applies),
      ]);
      return { visitors: changed ? enrolled.length : 0 };
    }),

    /** Deletes old entries, and addresses that a request limit no longer needs. */
    cleanUp: Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* batch([
        db.delete(history).where(lt(history.at, yearAgo(now))),
        db.delete(rateLimits).where(lt(rateLimits.expires, now)),
      ]);
    }),
  };
});

export type Accounts = Effect.Success<ReturnType<typeof openAccounts>>;

import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

import { CurrentAccount } from "../current-account.ts";
import { findSession, sessionCondition } from "./sessions.ts";

export const currentAccountServiceLayer = Layer.effect(
  CurrentAccount,
  Effect.gen(function* () {
    const database = yield* Database;
    const id = Effect.map(findSession, (session) => session?.account_id ?? null).pipe(
      Effect.provideService(Database, database),
    );
    return CurrentAccount.of({
      id,
      require: id.pipe(
        Effect.filterOrFail(
          Predicate.isNotNull,
          () => new Refusal({ code: "signed_out", message: "Nobody is signed in." }),
        ),
      ),
      query: Effect.map(
        sessionCondition,
        (mine) =>
          database.sql<object>`SELECT account_id FROM accounts_sessions WHERE ${mine ?? database.sql.literal("0")}`,
      ).pipe(Effect.provideService(Database, database)),
    });
  }),
);

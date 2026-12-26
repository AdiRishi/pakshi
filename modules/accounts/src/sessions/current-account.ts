import { storedOr, textOf } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { CurrentAccount } from "../current-account.ts";
import { accountFields } from "../fields/kinds.ts";
import { StoredFields } from "../fields/values.ts";
import { findSession, sessionCondition } from "./sessions.ts";

const readFields = rowsOf(Schema.Struct({ fields: StoredFields }));

export const currentAccountServiceLayer = Layer.effect(
  CurrentAccount,
  Effect.gen(function* () {
    const database = yield* Database;
    const id = Effect.gen(function* () {
      const { visitor, release } = yield* Call;
      if (release.definition.accounts?.join === "app") return visitor?.session ?? null;
      return (yield* findSession)?.account_id ?? null;
    }).pipe(Effect.provideService(Database, database));
    const chosenIn = Effect.fnUntraced(function* (name: string) {
      const field = accountFields((yield* Call).release.definition)[name];
      const accountId = yield* id;
      if (!field || accountId === null) return null;
      const [account] = yield* readFields(
        database.sql`SELECT fields FROM accounts WHERE id = ${accountId}`,
      );
      return textOf(storedOr(name, field, account?.fields ?? {})) || null;
    });
    return CurrentAccount.of({
      id,
      require: id.pipe(
        Effect.filterOrFail(
          Predicate.isNotNull,
          () => new Refusal({ code: "signed_out", message: "Nobody is signed in." }),
        ),
      ),
      query: Effect.gen(function* () {
        const { visitor, release } = yield* Call;
        if (release.definition.accounts?.join === "app")
          return database.sql<object>`SELECT id FROM accounts WHERE id = ${visitor?.session ?? null} AND user_id IS NOT NULL`;
        const mine = yield* sessionCondition;
        return database.sql<object>`SELECT account_id FROM accounts_sessions WHERE ${mine ?? database.sql.literal("0")}`;
      }).pipe(Effect.provideService(Database, database)),
      chosenIn,
    });
  }),
);

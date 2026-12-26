import { orRefuse } from "@repo/data";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

/** Runs what another module gives for a transaction, in its order. It can refuse all of it. */
export const runTheirs = <E, R>(statements: Effect.Effect<readonly Statement<object>[], E, R>) =>
  Effect.gen(function* () {
    const { batch } = yield* Database;
    yield* batch(yield* statements).pipe(Effect.catchTag("RuleBroken", orRefuse));
  });

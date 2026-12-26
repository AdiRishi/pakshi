import { orRefuse } from "@repo/data";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

/** Runs statements inside a transaction. A rule that one of them breaks becomes its refusal. */
export const carryOut = Effect.fnUntraced(function* (statements: readonly Statement<object>[]) {
  yield* (yield* Database).batch(statements).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

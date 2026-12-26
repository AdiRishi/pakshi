import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Delivery } from "./delivery.ts";

const readLast = rowsOf(Schema.Struct({ at: Schema.NullOr(Schema.Int) }));

/** Whether emails go out. What couldn't is among the failed work, which says why. */
export const standing = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { email } = (yield* Call).release.definition;
  const [last] = yield* readLast(sql`SELECT max(sent_at) AS at FROM email_sent`);
  return {
    state: yield* (yield* Delivery).state,
    from: email?.from ?? null,
    lastSentAt: last?.at ?? null,
  };
});

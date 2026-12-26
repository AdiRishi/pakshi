import type { Files } from "@repo/files";
import {
  type Call,
  Database,
  type Modules,
  Refusal,
  type RuleBroken,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { orRefuse } from "../refusals.ts";
import type { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Step } from "./steps.ts";

/** A query that must find nothing, and what to say if it does. */
interface Check {
  readonly refusal: Refusal;
  readonly broken: Statement<object>;
}
/** The same for what a single query can't tell, or what other modules do. */
interface Look {
  readonly look: Effect.Effect<
    void,
    Refusal | SqlError,
    Database | Files | Modules | Call | Collections
  >;
}
/** One thing that a change does, or something that must be true at this point of it. */
export type Part = Statement<object> | Check | Look;

export const toPart = Effect.map(Database, ({ sql }) => ({ text, values = [], refusal }: Step) => {
  const statement = sql.unsafe<object>(text, values);
  return refusal ? { refusal, broken: statement } : statement;
});

/** Another record can only have the same ID if somebody sent the same batch twice. */
const explain = (broken: RuleBroken) =>
  broken.kind === "unique" && broken.rule.endsWith(".id")
    ? Effect.fail(
        new Refusal({
          code: "duplicate",
          message: "There is a record with this ID already, so this was saved before.",
          says: forStaff.said("savedBefore"),
          fields: ["id"],
        }),
      )
    : orRefuse(broken);

/** Does all of it in this order, or refuses. Whoever asks has opened the transaction. */
export const carryOut = Effect.fnUntraced(
  function* (parts: readonly Part[]) {
    // Only a batch says which rule of a table stopped a write.
    const { batch } = yield* Database;
    let writes: Statement<object>[] = [];
    for (const part of parts) {
      if (!("refusal" in part || "look" in part)) {
        writes.push(part);
        continue;
      }
      if (writes.length) yield* batch(writes);
      writes = [];
      if ("look" in part) yield* part.look;
      else if ((yield* part.broken).length) return yield* part.refusal;
    }
    if (writes.length) yield* batch(writes);
  },
  Effect.catchTag("RuleBroken", explain),
);

/** The same in a transaction of its own. */
export const saveAll = (parts: readonly Part[]) => transaction(carryOut(parts));

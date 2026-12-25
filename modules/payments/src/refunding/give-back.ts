import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Cause } from "../books/rows.ts";
import { carryOut, planOrRefuse } from "./carry-out.ts";
import { readFacts } from "./facts.ts";

/** Gives back everything that is left of a payment whose time never begins. */
export const giveBack = Effect.fnUntraced(function* (id: string, cause: Cause) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return null;
  const facts = yield* readFacts({ payment });
  const plan = yield* Effect.orDie(
    planOrRefuse(
      { target: { payment: id }, amount: null, currency: null, keep: true, anyway: true },
      facts,
    ),
  );
  const request = yield* nameFor("refund", "never_began", id);
  return yield* carryOut(facts, plan, { request, cause, target: id, once: null, asked: null });
});

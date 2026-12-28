import type { CourierQuestion } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CourierUnclear, Couriers } from "./service.ts";

/** Asks a courier and reads the answer. One that nobody can read says nothing about what happened. */
export const askCourier = Effect.fn("couriers.ask")(function* <Answer>(
  courier: string,
  question: CourierQuestion,
  answer: Schema.Codec<Answer, unknown>,
) {
  yield* Effect.annotateCurrentSpan({ courier, operation: question.ask });
  const { ask } = yield* Couriers;
  const said = yield* ask(courier, question);
  return yield* Schema.decodeEffect(answer)(said).pipe(
    Effect.mapError(
      ({ message }) =>
        new CourierUnclear({
          message: `Nobody can read the answer to ${question.ask}. ${message}`,
        }),
    ),
  );
});

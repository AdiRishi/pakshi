import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, onlyRefusals } from "../calls/failure.ts";
import { decodeInput } from "../calls/input.ts";
import type { Refusal } from "../refusal.ts";
import type { AboutOperation, AnyOperation } from "./operation.ts";

/** Something that can be asked by its name, with the code that does it. */
export interface Runnable<Services> {
  /** Such as "access.give". */
  readonly name: string;
  readonly run: (input: Json) => Effect.Effect<Json, Refusal, Services | Call>;
}
/** The same for another module, whose values don't become JSON on the way. */
type RunValues<Services> = (input: never) => Effect.Effect<unknown, Refusal, Services | Call>;
export interface RunnableOperation<Services> extends Runnable<Services> {
  readonly about: AboutOperation;
  /** What somebody sends, and what they get. */
  readonly schemas: Pick<AnyOperation, "input" | "output">;
  readonly runValues: RunValues<Services>;
  /** For what is done to many at once: finds out about all of them what each would ask by itself. */
  readonly ahead?: (inputs: readonly Json[]) => Effect.Effect<void, Refusal, Services | Call>;
}

/** Checks what somebody sent, does it, and writes the answer as JSON. */
export const runnable = <Input, Output, Services>(
  name: string,
  {
    input,
    output,
  }: {
    readonly input: Schema.Codec<Input, unknown>;
    readonly output: Schema.Codec<Output, unknown>;
  },
  handler: (input: Input) => Effect.Effect<Output, Failure, Services | Call>,
): Runnable<Services> => {
  const decode = decodeInput(input);
  const encode = Schema.encodeEffect(Schema.toCodecJson(output));
  return {
    name,
    run: Effect.fnUntraced(function* (sent: Json) {
      const done = yield* onlyRefusals(handler(yield* decode(sent)));
      return yield* Effect.orDie(encode(done));
    }),
  };
};

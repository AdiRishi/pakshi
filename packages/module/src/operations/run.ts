import { strictly } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, onlyRefusals } from "../calls/failure.ts";
import { checkValues, decodeInput, invalidInput } from "../calls/input.ts";
import type { Refusal } from "../refusal.ts";
import type { AboutOperation, AnyOperation } from "./operation.ts";

/** Something that can be asked by its name, with the code that does it. */
export interface Runnable<Services, E = never> {
  /** Such as "access.give". */
  readonly name: string;
  readonly run: (input: Json) => Effect.Effect<Json, Refusal | E, Services | Call>;
}

export type Schemas = Pick<AnyOperation, "input" | "output">;
export type Input = Schemas["input"]["Type"];

/** An in-process call carries the caller's codecs in case the module lives across the JSON boundary. */
export class ModuleInput {
  readonly #schemas: Schemas;
  readonly value: unknown;

  constructor(value: Input, schemas: Schemas) {
    this.value = value;
    this.#schemas = schemas;
  }

  viaJson<Services>(run: Runnable<Services>["run"]) {
    const { input, output } = this.#schemas;
    const encode = Schema.encodeUnknownEffect(Schema.toCodecJson(input), strictly);
    const decode = Schema.decodeEffect(Schema.toCodecJson(output));
    return encode(this.value).pipe(
      Effect.mapError(invalidInput),
      Effect.flatMap(run),
      Effect.flatMap((answer) => Effect.orDie(decode(answer))),
    );
  }
}

export type RunValues<Services> = (
  input: ModuleInput,
) => Effect.Effect<unknown, Refusal, Services | Call>;
export interface RunnableOperation<Services> extends Runnable<Services> {
  readonly about: AboutOperation;
  /** What somebody sends, and what they get. */
  readonly schemas: Schemas;
  readonly runValues: RunValues<Services>;
  /** Only an installed module's staff action needs review in Studio. */
  readonly review?: (input: Json) => Effect.Effect<void, Refusal>;
}

export const checkedHandler = <A extends Input, Services>(
  schema: Schema.Codec<A, unknown>,
  handler: (input: A) => Effect.Effect<unknown, Failure, Services | Call>,
): RunValues<Services> => {
  const check = checkValues(schema);
  return ({ value }) => onlyRefusals(Effect.flatMap(check(value), handler));
};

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
  const decode = decodeInput(Schema.toCodecJson(input));
  const encode = Schema.encodeEffect(Schema.toCodecJson(output));
  return {
    name,
    run: Effect.fnUntraced(function* (sent: Json) {
      const done = yield* onlyRefusals(handler(yield* decode(sent)));
      return yield* Effect.orDie(encode(done));
    }),
  };
};

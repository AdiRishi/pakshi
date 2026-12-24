import type { Caller, Invocation, Operation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** TEMPORARY. Results are plain data that the feature has already checked. */
export function unported<Input, Result>(
  input: Schema.Decoder<Input>,
  run: (input: Input) => Effect.Effect<Result, Error, Caller | Invocation>,
): Operation {
  const decode = Schema.decodeUnknownEffect(input);
  return {
    run: (value) =>
      Effect.map(Effect.flatMap(decode(value), run), (result) =>
        readJson(JSON.stringify(result ?? null)),
      ),
  };
}

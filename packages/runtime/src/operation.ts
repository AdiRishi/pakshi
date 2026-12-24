import type { Json } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { InvocationServices } from "./invocation.js";

const strict = { onExcessProperty: "error" } as const;

export class InvalidInput extends Schema.TaggedError<
  InvalidInput,
  { readonly brand: unique symbol }
>()("InvalidInput", {
  message: Schema.String,
}) {}

export interface Operation<Input extends Json = never, Output extends Json = Json> {
  readonly run: (input: Json) => Effect.Effect<Output, Error, InvocationServices>;
  /** Only present in types, so a client can infer what to send and what comes back. */
  readonly input?: (input: Input) => void;
  readonly output?: Output;
}

/**
 * Describes one call. Return expected outcomes, such as a full class, in the output.
 * A failure reaches the caller as an unexplained error and is logged.
 */
export function operation<Input, Sent extends Json, Output, Returned extends Json>(
  input: Schema.Codec<Input, Sent>,
  output: Schema.Codec<Output, Returned>,
  run: (input: Input) => Effect.Effect<Output, Error, InvocationServices>,
): Operation<Sent, Returned> {
  const decode = Schema.decodeUnknownEffect(input, strict);
  const encode = Schema.encodeEffect(output);
  return {
    run: (value) =>
      decode(value).pipe(
        Effect.mapError(({ message }) => new InvalidInput({ message })),
        Effect.flatMap(run),
        Effect.flatMap(encode),
      ),
  };
}

export interface StaffOperation<
  Permission extends string = string,
  Input extends Json = never,
  Output extends Json = Json,
> extends Operation<Input, Output> {
  readonly permission: Permission;
}

export function staffOperation<
  const Permission extends string,
  Input,
  Sent extends Json,
  Output,
  Returned extends Json,
>({
  permission,
  input,
  output,
  run,
}: {
  readonly permission: Permission;
  readonly input: Schema.Codec<Input, Sent>;
  readonly output: Schema.Codec<Output, Returned>;
  readonly run: (input: Input) => Effect.Effect<Output, Error, InvocationServices>;
}): StaffOperation<Permission, Sent, Returned> {
  return { ...operation(input, output, run), permission };
}

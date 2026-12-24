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

/** One permission, or several of which a member needs any one. */
export type Allowed<Permission extends string> = Permission | readonly Permission[];

export interface StaffOperation<
  Permission extends string = string,
  Input extends Json = never,
  Output extends Json = Json,
> extends Operation<Input, Output> {
  readonly permission: Allowed<Permission>;
}

/** Answers a whole request, such as an upload, a download or a webhook. */
export type RequestHandler = (
  request: Request,
) => Effect.Effect<Response, Error, InvocationServices>;

/**
 * A staff request that is not JSON, such as an upload or a download. The Runtime sandboxes the
 * response, so a page it returns cannot run scripts or send forms.
 */
export interface StaffRequest<Permission extends string = string> {
  readonly permission: Allowed<Permission>;
  readonly run: RequestHandler;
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
  readonly permission: Allowed<Permission>;
  readonly input: Schema.Codec<Input, Sent>;
  readonly output: Schema.Codec<Output, Returned>;
  readonly run: (input: Input) => Effect.Effect<Output, Error, InvocationServices>;
}): StaffOperation<Permission, Sent, Returned> {
  return { ...operation(input, output, run), permission };
}

/** Checks the permission's name against the module's own, as `staffOperation` does. */
export function staffRequest<const Permission extends string>(
  request: StaffRequest<Permission>,
): StaffRequest<Permission> {
  return request;
}

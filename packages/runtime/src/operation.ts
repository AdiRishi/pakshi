import type { Json } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { decodeInput, InvalidInput } from "./input.js";
import { Caller, type InvocationServices } from "./invocation.js";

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
  const decode = decodeInput(input);
  const encode = Schema.encodeEffect(output);
  return {
    run: (value) => decode(value).pipe(Effect.flatMap(run), Effect.flatMap(encode)),
  };
}

/**
 * The member of staff who makes this call in person. A deployment token also has every
 * permission, but nobody can say who used it. Use this where a person must answer for the change.
 */
export const personInStudio = Effect.gen(function* () {
  const { staff } = yield* Caller;
  if (!staff || /^operator(?::|$)/u.test(staff.id))
    return yield* new InvalidInput({
      message: "Sign in to Studio to do this. A deployment token cannot.",
    });
  return staff;
});

/** One permission, or several of which a member needs any one. `null` allows every member. */
export type Allowed<Permission extends string> = Permission | readonly Permission[] | null;

/** The permissions that a declaration names. */
export type Named<Permission extends Allowed<string>> = Permission extends readonly (infer Name)[]
  ? Name & string
  : Permission & string;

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

interface StaffDefinition<Input, Sent extends Json, Output, Returned extends Json, Permission> {
  readonly permission: Permission;
  readonly input: Schema.Codec<Input, Sent>;
  readonly output: Schema.Codec<Output, Returned>;
  readonly run: (input: Input) => Effect.Effect<Output, Error, InvocationServices>;
}

export function staffOperation<
  Input,
  Sent extends Json,
  Output,
  Returned extends Json,
  const Permission extends Allowed<string>,
>(
  definition: StaffDefinition<Input, Sent, Output, Returned, Permission>,
): StaffOperation<Named<Permission>, Sent, Returned>;
export function staffOperation<Input, Sent extends Json, Output, Returned extends Json>({
  permission,
  input,
  output,
  run,
}: StaffDefinition<Input, Sent, Output, Returned, Allowed<string>>): StaffOperation<
  string,
  Sent,
  Returned
> {
  return { ...operation(input, output, run), permission };
}

/** Checks the permission's name against the module's own, as `staffOperation` does. */
export function staffRequest<const Permission extends Allowed<string>>(
  request: Pick<StaffRequest, "run"> & { readonly permission: Permission },
): StaffRequest<Named<Permission>>;
export function staffRequest(request: StaffRequest): StaffRequest {
  return request;
}

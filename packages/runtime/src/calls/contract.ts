import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";
import type { Call } from "./call.ts";

/** Says that a handler can use `Call`. The dispatcher provides it. */
export class InCall extends RpcMiddleware.Service<InCall, { provides: Call }>()(
  "@repo/runtime/InCall",
) {}

/** One thing that the site, a member of staff or the queue can ask a module for. */
export const call = <
  const Tag extends `${string}.${string}`,
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
>(
  tag: Tag,
  { input, output }: { readonly input: Input; readonly output: Output },
) => Rpc.make(tag, { payload: input, success: output, error: Refusal });

/** The calls of one module. Its handlers are a layer: `group.toLayer(...)`. */
export const calls = <const Calls extends readonly Rpc.Any[]>(...all: Calls) =>
  RpcGroup.make(...all).middleware(InCall);

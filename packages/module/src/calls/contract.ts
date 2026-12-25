import type { Area, Permission } from "@repo/definition";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";
import type { Call } from "./call.ts";

/** Says that a handler can use `Call`. The dispatcher provides it. */
export class InCall extends RpcMiddleware.Service<InCall, { provides: Call }>()(
  "@repo/module/InCall",
) {}

/** What a member of staff needs before a call runs for them. */
export interface StaffNeeds {
  /** `own` is for what only concerns the person who asks, and every role has it. */
  readonly area: Area | "own";
  /** They must have signed in with a code as well. */
  readonly secondStep?: true;
}

/** For every call that gives money back, and for a button of the site that does. */
export const givesMoneyBack = { area: "money", secondStep: true } as const;

export const needsOf = (permission: Permission): StaffNeeds =>
  permission === "refunds" ? givesMoneyBack : { area: permission };

const Needs = Context.Service<StaffNeeds>("@repo/module/StaffNeeds");

/** `undefined` for a call that isn't for staff. */
export const staffNeedsOf = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrUndefined(Context.getOption(annotations, Needs));

/** Which calls change nothing. The others don't run while staff preview a draft. */
const Reads = Context.Service<boolean>("@repo/module/Reads");

export const isReading = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrElse(Context.getOption(annotations, Reads), () => false);

/**
 * One thing that the site, a member of staff or the queue can ask a module for. A call for staff
 * says in `staff` what it needs. One of the site says it too if a button in Studio may only do it for
 * some of them. One of the site that changes nothing says `reads`.
 */
export const call = <
  const Tag extends `${string}.${string}`,
  Input extends Schema.Struct.Fields,
  Output extends Schema.Top,
>(
  tag: Tag,
  {
    input,
    output,
    staff,
    reads = false,
  }: {
    readonly input: Input;
    readonly output: Output;
    readonly staff?: StaffNeeds;
    readonly reads?: boolean;
  },
) => {
  const made = Rpc.make(tag, { payload: input, success: output, error: Refusal }).annotate(
    Reads,
    reads,
  );
  return staff ? made.annotate(Needs, staff) : made;
};

/** The calls of one module. Its handlers are a layer: `group.toLayer(...)`. */
export const calls = <const Calls extends readonly Rpc.Any[]>(...all: Calls) =>
  RpcGroup.make(...all).middleware(InCall);

/** The calls that a contract describes, for whoever asks them. */
export type CallsOf<Group extends { readonly requests: ReadonlyMap<string, unknown> }> =
  Group["requests"] extends ReadonlyMap<string, infer One> ? One : never;

interface Described {
  readonly _tag: string;
  readonly payloadSchema: { readonly Encoded: unknown };
  readonly successSchema: { readonly Encoded: unknown };
}
type Named<Calls, Tag> = Extract<Calls, { readonly _tag: Tag }>;

export type Tag<Calls> = Calls extends Described ? Calls["_tag"] : never;
export type Input<Calls, Name> =
  Named<Calls, Name> extends Described ? Named<Calls, Name>["payloadSchema"]["Encoded"] : never;
export type Output<Calls, Name> =
  Named<Calls, Name> extends Described ? Named<Calls, Name>["successSchema"]["Encoded"] : never;

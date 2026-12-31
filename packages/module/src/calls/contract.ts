import {
  type ModulePermission,
  type Needs,
  type PartPermission,
  permissionOn,
  type Verb,
} from "@repo/definition";
import type { Json, WireRefusal } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

import type { Logging } from "../activity/thing.ts";
import type { Many } from "../lists/selection.ts";
import { Refusal } from "../refusal.ts";
import type { Call } from "./call.ts";

/** Says that a handler can use `Call`. The dispatcher provides it. */
export class InCall extends RpcMiddleware.Service<InCall, { provides: Call }>()(
  "@repo/module/InCall",
) {}

/** What a member of staff needs before a call runs for them. */
export interface StaffNeeds {
  /**
   * `{ collection: "edit" }` is the permission for the collection that the input names. "any staff" is
   * for what only concerns the person who asks, and for a call that looks at their permissions itself.
   */
  readonly can: "any staff" | PartPermission | ModulePermission | { readonly collection: Verb };
}

const readCollection = Schema.decodeUnknownOption(Schema.Struct({ collection: Schema.String }));

export const collectionIn = (input: Json) =>
  Option.getOrElse(readCollection(input), () => ({ collection: "" })).collection;

/** What this input needs. It doesn't say whether there is such a collection. */
export function neededFor({ can }: StaffNeeds, input: Json): Needs {
  if (Predicate.isString(can)) return can;
  return permissionOn(collectionIn(input), can.collection);
}

/** The permissions behind what somebody needs, who must have all of them. */
export const permissionsOf = (needs: Needs) =>
  needs === "any staff" ? [] : Predicate.isString(needs) ? [needs] : needs;

const Needs = Context.Service<StaffNeeds>("@repo/module/StaffNeeds");

/** `undefined` for a call that isn't for staff. */
export const staffNeedsOf = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrUndefined(Context.getOption(annotations, Needs));

/** Which calls change nothing. So such a call can also be asked a second time. */
const Reads = Context.Service<boolean>("@repo/module/Reads");

export const isReading = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrElse(Context.getOption(annotations, Reads), () => false);

const WorksInPreview = Context.Service<boolean>("@repo/module/WorksInPreview");

export const worksInPreview = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrElse(Context.getOption(annotations, WorksInPreview), () => false);

const Logs = Context.Service<Logging>("@repo/module/Logs");

/** What the activity log keeps of a call that staff ask. */
export const loggingOf = ({ annotations }: Pick<Rpc.Any, "annotations">): Logging =>
  Option.getOrElse(Context.getOption(annotations, Logs), () => ({ log: "change" }));

const Manys = Context.Service<Many>("@repo/module/Many");

/** How staff do a call to many at once. `undefined` if they can't. */
export const manyOf = ({ annotations }: Pick<Rpc.Any, "annotations">) =>
  Option.getOrUndefined(Context.getOption(annotations, Manys));

/**
 * The types of a contract reach the site's own. With this name they don't lead to the entry for code
 * of the Runtime, and to all of Effect behind it.
 */
export interface RefusalSchema extends Schema.Codec<Refusal, WireRefusal> {}
const error: RefusalSchema = Refusal;

/**
 * One thing that the site, a member of staff or a job can ask a module for. A call for staff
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
    inPreview = reads,
    log = reads ? "never" : "change",
    thing,
    many,
  }: {
    readonly input: Input;
    readonly output: Output;
    readonly staff?: StaffNeeds;
    readonly reads?: boolean;
    /**
     * It changes something, and a page has to open in a preview all the same. The handler sees to it
     * that nothing changes there.
     */
    readonly inPreview?: boolean;
    /** As in `operation`. */
    readonly log?: Logging["log"];
    readonly thing?: string;
    readonly many?: Many;
  },
) => {
  const described = Rpc.make(tag, { payload: input, success: output, error })
    .annotate(Reads, reads)
    .annotate(WorksInPreview, inPreview)
    .annotate(Logs, { log, ...(thing !== undefined && { thing }) });
  const made = many ? described.annotate(Manys, many) : described;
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

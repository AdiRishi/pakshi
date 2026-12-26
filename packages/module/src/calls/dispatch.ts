import { describeIssue, strictly } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { RuleBroken } from "../database/database.ts";
import { doneOnce } from "../lists/selection.ts";
import { inOneGo } from "../operations/in-one-go.ts";
import type { Runnable, RunnableOperation } from "../operations/run.ts";
import { Refusal, staffRefusal } from "../refusal.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Call } from "./call.ts";

/** What the other side gets. `failed` is for people to read, and the cause is in the log. */
export type Answer =
  | { readonly ok: Json }
  | { readonly refused: typeof Refusal.Encoded }
  | { readonly failed: string };

type CallInput = Schema.Struct.Type<Schema.Struct.Fields>;
/** A call as `call()` makes it, which needs no services to read or write its values. */
interface AnyCall extends Rpc.Any {
  readonly payloadSchema: Schema.Codec<CallInput, unknown>;
  readonly successSchema: Schema.Codec<unknown, unknown>;
}
export interface AnyCalls {
  readonly requests: ReadonlyMap<string, AnyCall>;
}
type Run = (input: CallInput) => Effect.Effect<unknown, Refusal, Call>;

/** Checks what somebody sent and refuses properties that the schema doesn't have. */
export const decodeInput = <Input>(schema: Schema.Codec<Input, unknown>) => {
  const decode = Schema.decodeUnknownEffect(schema, strictly);
  return (value: Json | File) =>
    decode(value).pipe(
      Effect.mapError(
        ({ issue }) => new Refusal({ code: "invalid", message: describeIssue(issue) }),
      ),
    );
};

const doneAlready = () => staffRefusal("condition", forStaff.said("doneAlready"));

/** What the other side reads when something was refused or broke. */
export const answerFailure = (cause: Cause.Cause<unknown>): Effect.Effect<Answer> => {
  const error = Cause.squash(cause);
  if (Schema.is(Refusal)(error))
    return Effect.succeed({ refused: Schema.encodeSync(Refusal)(error) });
  // Two windows did it at the same moment, and this one was slower. Nothing broke.
  if (error instanceof RuleBroken && error.rule === doneOnce)
    return Effect.succeed({ refused: Schema.encodeSync(Refusal)(doneAlready()) });
  return Effect.logError("A call failed", cause).pipe(
    Effect.as({ failed: "Pakshi could not do this. The reason is in the Runtime's log." }),
  );
};

/** Turns every outcome into something that the other side can read. */
export const answering = <R>(work: Effect.Effect<Json, Refusal, R>) =>
  work.pipe(
    Effect.map((ok): Answer => ({ ok })),
    Effect.catchCause(answerFailure),
  );

/**
 * An operation that changes something saves all of it or nothing, and nobody reads or writes in
 * between. One that only reads needs no transaction. One that waits can't have one around it, and
 * opens its own. A job is no operation: it waits for whatever it likes.
 */
const partOf = (name: string) => ({ module: name.split(".")[0] ?? name, doing: name });
const asItSays = <Services>({ run, ...one }: Runnable<Services> | RunnableOperation<Services>) =>
  "about" in one && !one.about.reads && !one.about.waits
    ? (input: Json) => inOneGo(partOf(one.name), run(input))
    : run;

/**
 * Finds operations, jobs and calls by name, and runs them, for one of the doors or the queue. So it
 * leaves out the operations that are only for other modules. Effect's own RpcServer isn't used, because
 * its format can change with Effect, while a site that is live keeps the format it was built with.
 */
export const dispatcherOf = <Services = never>(
  groups: readonly AnyCalls[],
  runnables: readonly (Runnable<Services> | RunnableOperation<Services>)[] = [],
) => {
  const known = new Map(groups.flatMap(({ requests }) => [...requests]));
  const named = new Map(
    runnables
      .filter((one) => !("about" in one && one.about.who.modules))
      .map((one) => [one.name, asItSays(one)]),
  );

  /** `group.toLayer` puts each handler into the context, under the key of its call. */
  const handlerOf = ({ key, _tag }: AnyCall) =>
    Effect.contextWith((services: Context.Context<never>) => {
      // SAFETY: Only `toLayer` writes under this key, and it checked the handler's type.
      const found = services.mapUnsafe.get(key) as
        | { readonly handler: Run; readonly context: Context.Context<never> }
        | undefined;
      return found ? Effect.succeed(found) : Effect.die(new Error(`${_tag} has no handler.`));
    });

  const find = Effect.fnUntraced(function* (tag: string, payload: Json) {
    const operation = named.get(tag);
    if (operation) return yield* operation(payload);
    const call = known.get(tag);
    if (!call)
      return yield* new Refusal({ code: "invalid", message: `There is no call "${tag}".` });
    const input = yield* decodeInput(call.payloadSchema)(payload);
    const { handler, context } = yield* handlerOf(call);
    const output = yield* handler(input).pipe(Effect.provide(context));
    return yield* Schema.encodeUnknownEffect(Schema.toCodecJson(call.successSchema))(output).pipe(
      Effect.orDie,
    );
  });

  /** Fails with a `Refusal`, and dies with anything that nobody expected. */
  const run = (tag: string, payload: Json) => Effect.withSpan(find(tag, payload), tag);

  /** The same, for a caller who needs an answer in any case. */
  const answer = (tag: string, payload: Json) =>
    answering(run(tag, payload)).pipe(Effect.annotateLogs({ call: tag }));

  return { run, answer, has: (tag: string) => known.has(tag) || named.has(tag) };
};

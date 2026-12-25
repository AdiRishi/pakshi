import type { Json } from "@repo/definition";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

import { Refusal } from "../refusal.ts";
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

const accepted = (ast: SchemaAST.AST) => {
  const names = SchemaAST.isObjects(ast) ? ast.propertySignatures.map(({ name }) => name) : [];
  return names.length ? `Accepted: ${names.join(", ")}.` : "None are accepted here.";
};
const listProblems = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey"
      ? `Unknown property. ${accepted(issue.ast)}`
      : SchemaIssue.defaultLeafHook(issue),
});

/** One line for each problem, with the path of the property. */
export const describeIssue = (issue: SchemaIssue.Issue) =>
  listProblems(issue)
    .issues.map(({ path = [], message }) => {
      const place = path.map((key) => String(key instanceof Object ? key.key : key)).join(".");
      return place ? `${place}: ${message}` : message;
    })
    .join("\n");

/** Checks what somebody sent and refuses properties that the schema doesn't have. */
export const decodeInput = <Input>(schema: Schema.Codec<Input, unknown>) => {
  const decode = Schema.decodeUnknownEffect(schema, { onExcessProperty: "error", errors: "all" });
  return (value: Json | File) =>
    decode(value).pipe(
      Effect.mapError(
        ({ issue }) => new Refusal({ code: "invalid", message: describeIssue(issue) }),
      ),
    );
};

/** Turns every outcome into something that the other side can read. */
export const answering = <R>(work: Effect.Effect<Json, Refusal, R>) =>
  work.pipe(
    Effect.exit,
    Effect.flatMap((exit): Effect.Effect<Answer> => {
      if (Exit.isSuccess(exit)) return Effect.succeed({ ok: exit.value });
      const error = Cause.squash(exit.cause);
      if (Schema.is(Refusal)(error))
        return Effect.succeed({ refused: Schema.encodeSync(Refusal)(error) });
      return Effect.logError("A call failed", exit.cause).pipe(
        Effect.as({ failed: "Pakshi could not do this. The reason is in the Runtime's log." }),
      );
    }),
  );

/**
 * Finds calls by name and runs them. Effect's own RpcServer isn't used, because it keeps one fiber
 * alive between requests, and a Worker may only do I/O for a request inside that request.
 */
export const dispatcherOf = (groups: readonly AnyCalls[]) => {
  const known = new Map(groups.flatMap(({ requests }) => [...requests]));

  /** `group.toLayer` puts each handler into the context, under the key of its call. */
  const handlerOf = ({ key, _tag }: AnyCall) =>
    Effect.contextWith((services: Context.Context<never>) => {
      // SAFETY: Only `toLayer` writes under this key, and it checked the handler's type.
      const found = services.mapUnsafe.get(key) as
        | { readonly handler: Run; readonly context: Context.Context<never> }
        | undefined;
      return found ? Effect.succeed(found) : Effect.die(new Error(`${_tag} has no handler.`));
    });

  /** Fails with a `Refusal`, and dies with anything that nobody expected. */
  const run = Effect.fnUntraced(function* (tag: string, payload: Json) {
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

  /** The same, for a caller who needs an answer in any case. */
  const answer = (tag: string, payload: Json) =>
    answering(run(tag, payload)).pipe(Effect.annotateLogs({ call: tag }), Effect.withSpan(tag));

  return { run, answer, has: (tag: string) => known.has(tag) };
};

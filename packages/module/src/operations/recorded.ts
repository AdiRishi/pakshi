import type { Said } from "@repo/definition/texts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { transaction } from "../database/database.ts";
import { Refusal, staffRefusal } from "../refusal.ts";

/** What `recorded` found out while an operation ran. */
export interface Recording {
  outcome?: "saved" | "repeated";
}
export const Recording = Context.Reference<Recording | null>("@repo/module/Recording", {
  defaultValue: () => null,
});
const note = (outcome: Recording["outcome"] & string) =>
  Effect.map(Recording, (recording) => {
    if (recording) recording.outcome = outcome;
  });

/**
 * The rows of a module that prove what one decision saved. Compare what the person decided, in an
 * order that you choose, with the revision that they saw. Leave out who asks, their language, a code
 * from their app and the time.
 */
export interface Evidence<E, R> {
  /** Whether something was saved under this key, and whether it was the same decision. */
  readonly find: Effect.Effect<"same" | "other" | undefined, E, R>;
  /** Writes the proof, before the work. Leave it out if the work itself writes it. */
  readonly save?: Effect.Effect<unknown, E, R>;
  /** What staff read if an earlier submission of this decision was saved with other content. */
  readonly other: Said;
}

interface Known<Output, E, R, E2, R2> {
  readonly evidence: Evidence<E, R>;
  /** The first answer again, out of what was saved. A colleague may have changed the thing since. */
  readonly repeat: Effect.Effect<Output, E2, R2>;
}
interface Decision<Output, E, R, E2, R2, E3, R3> extends Known<Output, E, R, E2, R2> {
  /** Checks that what they saw still holds, and does it. */
  readonly perform: Effect.Effect<Output, E3, R3>;
}

/** The evidence was read, and this refusal leaves it as it was. */
const nothingSaved = <E>(error: E | Refusal) => {
  if (!Schema.is(Refusal)(error) || error.earlier) return error;
  const { _tag: _, ...refusal } = Schema.encodeSync(Refusal)(error);
  return new Refusal({ ...refusal, earlier: "none" });
};

const repeated = Effect.fnUntraced(function* <Output, E, R, E2, R2>({
  evidence,
  repeat,
}: Known<Output, E, R, E2, R2>) {
  const found = yield* evidence.find;
  if (found === undefined) return Option.none<Output>();
  if (found === "other")
    return yield* staffRefusal("condition", evidence.other, { earlier: "saved" });
  const answer = yield* repeat;
  yield* note("repeated");
  return Option.some(answer);
});

/**
 * Does what somebody decided a single time, however often it is sent. The proof and the work are saved
 * together or not at all. Check who asks and what they may do before this, because it also answers
 * what was done long ago. Check what they saw in `perform`, because their own save has changed it.
 */
export const recorded = <Output, E, R, E2, R2, E3, R3>(
  decision: Decision<Output, E, R, E2, R2, E3, R3>,
) =>
  transaction(
    Effect.gen(function* () {
      const before = yield* repeated(decision);
      if (Option.isSome(before)) return before.value;
      const { evidence, perform } = decision;
      if (evidence.save) yield* evidence.save;
      const done = yield* Effect.mapError(perform, nothingSaved);
      yield* note("saved");
      return done;
    }),
  );

interface DecisionAfter<Prepared, Output, E, R, E2, R2, E3, R3, E4, R4> extends Known<
  Output,
  E,
  R,
  E2,
  R2
> {
  /** What has to wait, such as asking a bank. It changes nothing. */
  readonly prepare: Effect.Effect<Prepared, E3, R3>;
  readonly perform: (prepared: Prepared) => Effect.Effect<Output, E4, R4>;
}
/** The same for work that waits before its transaction. Another request can be faster meanwhile. */
export const recordedAfter = Effect.fnUntraced(function* <
  Prepared,
  Output,
  E,
  R,
  E2,
  R2,
  E3,
  R3,
  E4,
  R4,
>({
  prepare,
  perform,
  ...decision
}: DecisionAfter<Prepared, Output, E, R, E2, R2, E3, R3, E4, R4>) {
  const before = yield* repeated(decision);
  if (Option.isSome(before)) return before.value;
  const prepared = yield* Effect.result(prepare);
  if (Result.isSuccess(prepared))
    return yield* recorded({ ...decision, perform: perform(prepared.success) });
  // Their own request can have been faster, and then what they saw is no longer there.
  const meanwhile = yield* repeated(decision);
  if (Option.isSome(meanwhile)) return meanwhile.value;
  return yield* Effect.fail(nothingSaved(prepared.failure));
});

/** Holds an operation to what its contract says in `recorded`. */
export const keeping =
  <Input extends object, Output, E, R>(
    operation: string,
    key: string,
    handler: (input: Input) => Effect.Effect<Output, E, R>,
  ) =>
  (input: Input): Effect.Effect<Output, E, R> =>
    Effect.gen(function* () {
      const around = yield* Recording;
      const recording: Recording = {};
      const done = yield* Effect.provideService(handler(input), Recording, recording);
      const isNamed = Object.entries(input).some(
        ([name, value]) => name === key && value !== undefined,
      );
      if (isNamed && !recording.outcome)
        return yield* Effect.die(
          new Error(
            `${operation} says that "${key}" names a recorded decision, but it kept no proof. Do its work in \`recorded\`.`,
          ),
        );
      if (around && recording.outcome === "repeated") around.outcome = "repeated";
      return done;
    });

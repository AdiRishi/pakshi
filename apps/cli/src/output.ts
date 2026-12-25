import { Flag, GlobalFlag } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { QuitError } from "effect/Terminal";

export const AsJson = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Print one JSON object instead of sentences"),
  ),
});

/** What a command answers: sentences for a person, and the same as data for a program. */
export interface Answer {
  readonly text: string;
  readonly data: Schema.Json;
}

/** Every error of a command says in its message what happened and what to do. */
export interface KnownError {
  readonly _tag: string;
  readonly message: string;
}

/** Prints the answer of a command, or its error. The code of a command is loaded when it runs. */
export const answerWith =
  <Input, E extends KnownError, R>(
    load: () => Promise<(input: Input) => Effect.Effect<Answer, E, R>>,
  ) =>
  (input: Input) =>
    Effect.promise(load).pipe(
      Effect.flatMap((run) => run(input)),
      Effect.flatMap(
        Effect.fnUntraced(function* ({ text, data }) {
          yield* Console.log((yield* AsJson) ? JSON.stringify(data) : text);
        }),
      ),
      Effect.catchIf(
        (error) => !(error instanceof QuitError),
        Effect.fnUntraced(function* ({ _tag, message }) {
          if (yield* AsJson) yield* Console.log(JSON.stringify({ error: { code: _tag, message } }));
          else yield* Console.error(message);
          yield* Effect.sync(() => {
            process.exitCode = 1;
          });
        }),
      ),
    );

import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import type { Refusal } from "../refusal.ts";

/** What some work belongs to, for the words of a failure. */
export interface Part {
  /** The module that does it. */
  readonly module: string;
  /** The operation or the hook, such as "files.use". */
  readonly doing: string;
}

/** A mistake in one module, for whoever reads the log of another one that asked for its help. */
export class ModuleFailed extends Schema.TaggedError<
  ModuleFailed,
  { readonly brand: unique symbol }
>("@repo/module/ModuleFailed")("ModuleFailed", {
  module: Schema.String,
  doing: Schema.String,
  /** It tried to wait where nothing can. */
  hasWaited: Schema.Boolean,
  cause: Schema.Defect(),
}) {
  override get message() {
    return this.hasWaited
      ? `${this.module} had to wait in ${this.doing}, which runs in a transaction. Wait before the transaction starts. An operation can also say waits: true.`
      : `${this.module} failed in ${this.doing}.`;
  }
}

/** Says which module made a mistake. If several asked each other, the innermost is named. */
export const blaming = <A, E, R>(part: Part, work: Effect.Effect<A, E, R>) =>
  Effect.catchDefect(work, (cause) =>
    Effect.die(
      Schema.is(ModuleFailed)(cause)
        ? cause
        : new ModuleFailed({ ...part, hasWaited: false, cause }),
    ),
  );

/** Saves all that some work writes, or nothing of it, and nobody reads or writes in between. */
export const inOneGo = <A, R>(part: Part, work: Effect.Effect<A, Refusal, R>) =>
  Effect.flatMap(Database, ({ transaction }) => transaction(work)).pipe(
    Effect.catchDefect((cause) =>
      Effect.die(
        Cause.isAsyncFiberError(cause)
          ? new ModuleFailed({ ...part, hasWaited: true, cause })
          : cause,
      ),
    ),
  );

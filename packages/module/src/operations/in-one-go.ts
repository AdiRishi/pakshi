import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { transaction } from "../database/database.ts";
import type { Refusal } from "../refusal.ts";
import { ModuleFailed, type Part } from "./module-failed.ts";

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
  transaction(work).pipe(
    Effect.catchDefect((cause) =>
      Effect.die(
        Cause.isAsyncFiberError(cause)
          ? new ModuleFailed({ ...part, hasWaited: true, cause })
          : cause,
      ),
    ),
  );

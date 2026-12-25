import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { RuleBroken } from "../database/database.ts";
import type { Refusal } from "../refusal.ts";
import type { Call } from "./call.ts";

type Failure = Refusal | RuleBroken | SqlError | Schema.SchemaError;

/**
 * Makes the handlers of a module's calls, with the services that they need. A failure of the
 * database is nothing that a caller can expect, and a broken rule that no write explained is a
 * mistake of ours. The dispatcher logs both.
 */
export const inModule = <Services>() =>
  Effect.map(
    Effect.context<Services>(),
    (services) =>
      <Input, Output>(run: (input: Input) => Effect.Effect<Output, Failure, Services | Call>) =>
      (input: Input) =>
        run(input).pipe(
          Effect.catchTags({
            SqlError: Effect.die,
            RuleBroken: Effect.die,
            SchemaError: Effect.die,
          }),
          Effect.provideContext(services),
        ),
  );

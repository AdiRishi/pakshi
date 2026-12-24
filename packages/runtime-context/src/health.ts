import { HealthProblem } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { LoadedModules } from "./modules.ts";

const checkProblems = Schema.decodeUnknownEffect(Schema.Array(HealthProblem));

function failedCheck(module: string, cause: Cause.Cause<unknown>): Studio.HealthProblem {
  const error = Cause.squash(cause);
  const reason = error instanceof Error ? error.message : String(error);
  const message = `${module} could not check itself. ${reason}`.trim();
  return { module, for: "operator", message };
}

/** Asks every module what needs a person. A check that fails is itself a problem. */
export const checkHealth = (modules: LoadedModules) =>
  Effect.map(
    Effect.forEach(
      modules,
      ([module, { handlers }]) =>
        (handlers.health ?? Effect.succeed([])).pipe(
          Effect.flatMap((problems) =>
            checkProblems(problems.map((problem) => ({ module, ...problem }))),
          ),
          // A module can also fail in ways that its types don't show.
          Effect.catchCause((cause) => Effect.succeed([failedCheck(module, cause)])),
        ),
      { concurrency: "unbounded" },
    ),
    (found) => found.flat(),
  );

/** Staff learn that something is wrong, but not which setting of the host it is about. */
export const withoutSettings = (problem: Studio.HealthProblem): Studio.HealthProblem =>
  problem.for === "operator" ? { module: problem.module, for: "operator" } : problem;

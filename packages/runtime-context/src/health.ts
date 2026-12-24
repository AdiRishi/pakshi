import type { HealthProblem } from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";

import type { LoadedModules } from "./modules.ts";

/** Asks every module what needs a person. A check that fails is itself a problem. */
export const checkHealth = (modules: LoadedModules) =>
  Effect.map(
    Effect.forEach(
      modules,
      ([module, { handlers }]) =>
        (handlers.health ?? Effect.succeed([])).pipe(
          Effect.map((problems) =>
            problems.map((problem): HealthProblem => ({ module, ...problem })),
          ),
          Effect.catch(({ message }) =>
            Effect.succeed<HealthProblem[]>([
              { module, for: "operator", message: `${module} could not check itself. ${message}` },
            ]),
          ),
        ),
      { concurrency: "unbounded" },
    ),
    (found) => found.flat(),
  );

/** Staff learn that something is wrong, but not which setting of the host it is about. */
export const withoutSettings = (problem: HealthProblem): HealthProblem =>
  problem.for === "operator" ? { module: problem.module, for: "operator" } : problem;

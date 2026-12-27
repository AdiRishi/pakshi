import * as Effect from "effect/Effect";

import { describeProblems, readProblems, readWorker } from "../existing-app.ts";
import type { Answer } from "../output.ts";

/** Checks the app's configuration and site definition without starting its Worker. */
export const check = Effect.gen(function* () {
  const app = yield* readWorker;
  const { problems, mode, howToStart } = yield* readProblems(app);
  if (problems.length)
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
  const nextStep = problems.length
    ? "Fix these problems and run `npx pakshi check` again."
    : `${howToStart} Verify /pakshi/release and the app's own routes.`;
  const result = problems.length ? describeProblems(problems) : "Static checks passed.";
  return {
    text: `${result}\nThe Worker and its Runtime binding were not tested. ${nextStep}`,
    data: {
      mode,
      status: problems.length ? "failed" : "passed",
      smokeTested: false,
      nextStep,
      problems: problems.map((problem) => ({ ...problem })),
    },
  } satisfies Answer;
});

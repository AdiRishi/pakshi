import * as Effect from "effect/Effect";

import { describeProblems, readProblems } from "../existing-app.ts";
import type { Answer } from "../output.ts";

/** Says what an app still lacks, and changes nothing. */
export const check = Effect.gen(function* () {
  const { problems } = yield* readProblems;
  if (!problems.length)
    return {
      text: "The app has everything that Pakshi needs. Start it as you always do, and Studio's address stands in the terminal.",
      data: { problems: [] },
    } satisfies Answer;
  yield* Effect.sync(() => {
    process.exitCode = 1;
  });
  return {
    text: `This is still missing:\n\n${describeProblems(problems)}`,
    data: { problems: problems.map((problem) => ({ ...problem })) },
  } satisfies Answer;
});

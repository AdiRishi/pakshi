import { writeGenerated } from "@repo/local";
import * as Effect from "effect/Effect";

import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

/** For an app that Wrangler builds. In one with Vite, the plugin does it. */
export const generate = Effect.gen(function* () {
  yield* readManifest;
  const problems = yield* Effect.promise(() => writeGenerated(process.cwd()));
  return {
    text: ["Wrote src/pakshi.gen.ts.", ...problems].join("\n"),
    data: { file: "src/pakshi.gen.ts", problems },
  } satisfies Answer;
});

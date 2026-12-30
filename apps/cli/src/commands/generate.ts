import { writeGenerated } from "@repo/local";
import * as Effect from "effect/Effect";

import { describeGenerated, inApp } from "../existing-app.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

/** For an app that Wrangler builds. In one with Vite, the plugin does it. */
export const generate = Effect.gen(function* () {
  yield* readManifest;
  const { generated, problems } = yield* inApp(writeGenerated);
  return {
    text: [describeGenerated(generated), ...problems].join("\n"),
    data: { ...generated, problems },
  } satisfies Answer;
});

import { fileURLToPath } from "node:url";

import {
  checkSender,
  deploySite,
  describePlan,
  planDeployment,
  runtimeBuildOf,
} from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { version } from "../../package.json" with { type: "json" };
import { buildSite } from "../build.ts";
import type { Answer } from "../output.ts";
import { withSite } from "../with-site.ts";

export class RuntimeMissing extends Schema.TaggedError<
  RuntimeMissing,
  { readonly brand: unique symbol }
>("@pakshi/cli/RuntimeMissing")("RuntimeMissing", {}) {
  override get message() {
    return "This copy of @pakshi/cli has no Runtime in it. Nothing was changed. Install the package again.";
  }
}

/** The build of this package puts Pakshi's Runtime beside the code. */
const readRuntime = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const code = yield* fs
    .readFile(fileURLToPath(new URL("./runtime-worker.js", import.meta.url)))
    .pipe(Effect.mapError(() => new RuntimeMissing()));
  return runtimeBuildOf(version, code);
});

export const deploy = ({
  dryRun,
  prebuilt,
}: {
  readonly dryRun: boolean;
  readonly prebuilt: boolean;
}) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: !prebuilt });
      const started = yield* Clock.currentTimeMillis;
      const plan = yield* planDeployment({ name, build, runtime });
      const sender = yield* checkSender(build.definition);
      const warnings = sender === null ? [] : [sender];
      const answer = (text: string, data: { readonly [name: string]: Schema.Json }): Answer => ({
        text: [text, ...warnings].join("\n\n"),
        data: { ...data, warnings },
      });
      if (dryRun) {
        const steps = describePlan(plan);
        const text = steps.length
          ? `A deployment of ${name} would:\n${steps.map((step) => `- ${step}`).join("\n")}`
          : `Release ${plan.unchanged?.release} of ${name} is live, and a deployment would change nothing.`;
        return answer(text, { steps });
      }
      const { release, address, changed } = yield* deploySite(plan);
      const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
      const text = changed
        ? `Release ${release} is live at ${address} after ${seconds.toFixed(1)} seconds.`
        : `Nothing has changed. Release ${release} is live at ${address}.`;
      return answer(text, { release, address, changed, seconds });
    }),
  );

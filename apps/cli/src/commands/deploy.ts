import { checkSender, deploySite, describePlan, planDeployment } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { buildSite } from "../build.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { withSite } from "../with-site.ts";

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

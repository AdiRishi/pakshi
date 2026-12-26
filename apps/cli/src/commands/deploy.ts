import {
  deploySite,
  describeLeftBehind,
  describePlan,
  findWarnings,
  planDeployment,
} from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { buildSite } from "../build.ts";
import { deployOnCloud, planOnCloud } from "../cloud/deploy.ts";
import { confirmLeftBehind } from "../confirm.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { isSpreading } from "../spreading.ts";
import { withSiteOrProject } from "../with-site.ts";

export const deploy = ({
  dryRun,
  prebuilt,
  confirm,
}: {
  readonly dryRun: boolean;
  readonly prebuilt: boolean;
  readonly confirm: string | null;
}) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name, visitors = null }) {
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: !prebuilt });
      const plan = yield* planDeployment({ name, visitors, build, runtime });
      const warnings = yield* findWarnings(plan);
      const { required, payments } = plan.secrets;
      const missingSecrets = [...required, ...payments.flatMap(({ keys }) => keys)];
      const answer = (text: string, data: { readonly [name: string]: Schema.Json }): Answer => ({
        text: [text, ...warnings].join("\n\n"),
        data: { ...data, warnings, missingSecrets },
      });
      const leftBehind = describeLeftBehind(plan.leftBehind);
      if (dryRun) {
        const steps = describePlan(plan);
        const text = steps.length
          ? `A deployment of ${name} would:\n${steps.map((step) => `- ${step}`).join("\n")}`
          : `Release ${plan.unchanged?.release} of ${name} is live, and a deployment would change nothing.`;
        return answer([text, ...(leftBehind === null ? [] : [leftBehind])].join("\n\n"), {
          steps,
          leftBehind: plan.leftBehind?.values.map((value) => ({ ...value })) ?? null,
        });
      }
      yield* confirmLeftBehind({ confirm, prebuilt }, name, leftBehind);
      const started = yield* Clock.currentTimeMillis;
      const { release, address, changed, isEverywhere } = yield* deploySite(plan);
      const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
      const text = changed
        ? `Release ${release} is live at ${address} after ${seconds.toFixed(1)} seconds.${isEverywhere ? "" : ` ${isSpreading}`}`
        : `Nothing has changed. Release ${release} is live at ${address}.`;
      return answer(text, { release, address, changed, isEverywhere, seconds });
    }),
    Effect.fnUntraced(function* (project) {
      const build = buildSite({ again: !prebuilt });
      return yield* dryRun
        ? planOnCloud(project, build)
        : deployOnCloud(project, build, { confirm, prebuilt });
    }),
  );

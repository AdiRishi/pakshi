import { Refused } from "@repo/cloud-contract";
import {
  deploySite,
  describeLeftBehind,
  describePlan,
  findWarnings,
  OwnTool,
  packBuild,
  planDeployment,
} from "@repo/deploy";
import { encodeBuild, fingerprint } from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { buildSite } from "../build.ts";
import { deployOnCloud, planOnCloud } from "../cloud/deploy.ts";
import { confirmLeftBehind } from "../confirm.ts";
import { describeDeployed, describeSteps } from "../describe-deployment.ts";
import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { isSpreading } from "../spreading.ts";
import { withSiteOrProject } from "../with-site.ts";

export const deploy = ({
  dryRun,
  prebuilt,
  reviewed,
  confirm,
}: {
  readonly dryRun: boolean;
  readonly prebuilt: boolean;
  readonly reviewed: string | null;
  readonly confirm: string | null;
}) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({
      name,
      visitors = null,
      services = {},
      visitsWorker = null,
      ownTool,
    }) {
      if (ownTool) return yield* new OwnTool({ site: name });
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: !prebuilt && reviewed === null });
      const { build: id } = yield* encodeBuild(packBuild(build).manifest);
      const review = fingerprint([id, runtime.version, runtime.fingerprint]);
      if (reviewed !== null && reviewed !== review)
        return yield* new Refused({
          reason:
            "The compiled site, Runtime or Studio differs from the reviewed files. Restore the reviewed output and CLI version, or run `npx pakshi deploy --prebuilt --dry-run` and review this build again.",
        });
      const plan = yield* planDeployment({
        name,
        visitors,
        build,
        runtime,
        services,
        visitsWorker,
      });
      const warnings = yield* findWarnings(plan);
      const { required, payments } = plan.secrets;
      const missingSecrets = [...required, ...payments.flatMap(({ keys }) => keys)];
      const answer = (text: string, data: { readonly [name: string]: Schema.Json }): Answer => ({
        text: [text, ...warnings].join("\n\n"),
        data: { ...data, review, warnings, missingSecrets },
      });
      const leftBehind = describeLeftBehind(plan.leftBehind);
      if (dryRun) {
        const steps = describePlan(plan);
        const text = [
          describeSteps(name, steps, plan.unchanged?.release),
          `After review, deploy these files with \`npx pakshi deploy --reviewed ${review}\`.`,
        ].join("\n\n");
        return answer([text, ...(leftBehind === null ? [] : [leftBehind])].join("\n\n"), {
          steps,
          leftBehind: plan.leftBehind?.values.map((value) => ({ ...value })) ?? null,
        });
      }
      yield* confirmLeftBehind({ confirm, prebuilt, reviewed }, name, leftBehind);
      const started = yield* Clock.currentTimeMillis;
      const { release, address, studio, changed, isEverywhere } = yield* deploySite(plan);
      const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
      const text = describeDeployed({ name, release, address, changed, seconds });
      const live = changed && !isEverywhere ? `${text} ${isSpreading}` : text;
      const setup = plan.isNew
        ? `\n\nStudio is at ${studio}. Invite the first owner with \`npx pakshi owner <email>\`.`
        : "";
      return answer(live + setup, {
        release,
        address,
        studio,
        changed,
        isEverywhere,
        seconds,
      });
    }),
    Effect.fnUntraced(function* (project) {
      if (project.grant?.access === "preview")
        return yield* new Refused({
          reason: `This login can only build and preview ${project.name}. Deploying to production needs separate approval.`,
        });
      if (reviewed !== null)
        return yield* new Refused({
          reason:
            "The --reviewed flag is for standalone sites. Publish the selected preview on the project's page in Pakshi Cloud.",
        });
      const build = buildSite({ again: !prebuilt });
      return yield* dryRun
        ? planOnCloud(project, build)
        : deployOnCloud(project, build, { confirm, prebuilt });
    }),
  );

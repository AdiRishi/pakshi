import { waitEverywhere } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { tellOnline } from "../account/directory.ts";
import { checkLease } from "../lease.ts";
import { Later, ProjectRefused } from "../outcome.ts";
import { type Project, siteAddress } from "../platform.ts";
import { deployRelease, uploadRuntime } from "./deploy-release.ts";
import { type Found, lookAt } from "./look.ts";
import { openDeployment } from "./open-deployment.ts";
import { isUpload, uploadOf } from "./runtime-script.ts";
import type { Step, WantedOnline } from "./step.ts";

/**
 * A first deployment needs three: one uploads the release, one makes it live and one finds that all
 * is there. A request of a run that died can still arrive, and then it needs another one.
 */
const mostRounds = 5;

/**
 * Brings a project online with a build and a version of the Runtime, or finds that it is. It keeps
 * nothing that Cloudflare doesn't know, so a run that stops anywhere can be started again.
 */
export const bringOnline = Effect.fn("bringOnline")(function* (
  project: Project,
  want: WantedOnline,
  step: Step,
  atFirst: Found,
) {
  const deployment = yield* openDeployment(project, want, step, atFirst);
  const { runtime, runtimeSettings, siteSettings, open, payments } = deployment;
  const next = open(runtime.version);

  const worker = uploadOf(runtimeSettings.label);
  for (let round = 0; round <= mostRounds; round += 1) {
    const found = round === 0 ? atFirst : yield* lookAt(project);
    const { site } = found;
    const isDeployed =
      site?.build === want.build &&
      site.runtime === want.runtime &&
      site.settings === siteSettings.settings &&
      site.worker === worker;
    if (!site || !isDeployed) {
      yield* deployRelease(deployment, found);
      continue;
    }
    if (!isUpload(found.runtime, runtimeSettings.label)) {
      yield* uploadRuntime(deployment, found);
      continue;
    }
    const status = yield* next.status;
    if (status.worker !== worker)
      return yield* new Later({ reason: "Waiting for the Runtime of the live release to answer." });
    if (status.live !== site.release) {
      yield* step(
        "Making the release live",
        Effect.andThen(checkLease(project), open().activate(site.release)),
      ).pipe(
        Effect.catchTags({
          DefinitionRefused: (error) =>
            new ProjectRefused({
              isTried: true,
              reason: `Visitors already get build ${site.build}. ${error.activationMessage}`,
            }),
          NoAnswer: () => new Later({ reason: "Waiting to confirm activation of the live build." }),
        }),
      );
      continue;
    }
    yield* step("Letting its workflows go on", tellOnline(project.name));
    const isEverywhere =
      !!atFirst.site ||
      (yield* step(
        "Waiting until the site is there everywhere",
        waitEverywhere(yield* siteAddress(project), site.release),
      ));
    return {
      state: "online",
      release: site.release,
      payments,
      /** `false` if some visitors may still see for a minute that there is no site. */
      isEverywhere,
    } as const;
  }
  return yield* new Later({ reason: "Something else keeps changing this project." });
});

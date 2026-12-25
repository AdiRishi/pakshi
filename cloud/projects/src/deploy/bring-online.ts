import { createDatabase, findDatabase, waitEverywhere } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { startClock } from "../account/directory.ts";
import { readRuntime } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { namesOf, type Project, siteAddress } from "../platform.ts";
import { listSecrets } from "../secrets.ts";
import { checkBuild } from "./check-build.ts";
import { deployRelease } from "./deploy-release.ts";
import { lookAt } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { runtimeSettings } from "./runtime-script.ts";
import { Later, type Step, type WantedOnline } from "./step.ts";

/** One is enough, and each run that works at the same time can need one more. */
const mostRounds = 5;

/**
 * Brings a project online with a build and a version of the Runtime, or finds that it is. It keeps
 * nothing that Cloudflare doesn't know: a run that stops anywhere can be started again, and two can
 * work at the same time.
 */
export const bringOnline = Effect.fn("bringOnline")(function* (
  project: Project,
  want: WantedOnline,
  step: Step,
) {
  const [manifest, runtime, atFirst] = yield* Effect.all(
    [readBuild(project, want.build), readRuntime(want.runtime), lookAt(project)],
    { concurrency: "unbounded" },
  );
  yield* checkBuild(project, manifest, runtime, atFirst.site);
  const names = yield* namesOf(project);
  const [known, knownSearch, secrets] = yield* Effect.all(
    [findDatabase(names.database), findDatabase(names.searchDatabase), listSecrets(project)],
    { concurrency: "unbounded" },
  );
  const database = known ?? (yield* step("Creating the database", createDatabase(names.database)));
  // A project keeps its search, because an earlier build can come back.
  const searchDatabase =
    knownSearch ??
    (manifest.definition.search
      ? yield* step("Creating the search", createDatabase(names.searchDatabase))
      : null);
  const settings = yield* runtimeSettings(project, {
    version: runtime.version,
    database,
    searchDatabase,
    domain: want.domain,
    secrets: secrets.runtime,
  });
  const open = yield* openRuntime(project, database);
  const live = open(settings.label, { live: true });

  let found = atFirst;
  for (let round = 0; round <= mostRounds; round += 1) {
    const { site } = found;
    const isDeployed =
      site?.build === want.build &&
      site.runtime === want.runtime &&
      found.runtime?.settings === settings.label.settings;
    if (!site || !isDeployed)
      yield* deployRelease(
        {
          project,
          want,
          manifest,
          runtime,
          settings,
          hasSearch: searchDatabase !== null,
          open,
          step,
        },
        found,
      );
    else if ((yield* live.status).live !== site.release)
      yield* step(`Making release ${site.release} live`, live.activate(site.release));
    else {
      yield* step("Starting the clock", startClock(project.name));
      if (!atFirst.site)
        yield* step(
          "Waiting until the site is there everywhere",
          waitEverywhere(yield* siteAddress(project), site.release),
        );
      return { release: site.release };
    }
    // Another run may have been faster, so this one looks again after everything that it does.
    found = yield* lookAt(project);
  }
  return yield* new Later({ reason: "Something else changes this project at the same time." });
});

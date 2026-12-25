import { createDatabase, findMissingSecrets, waitEverywhere } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { startClock } from "../account/directory.ts";
import { readRuntime } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { hasDomain } from "../claims.ts";
import { Later, Refused } from "../outcome.ts";
import { findDatabases, namesOf, type Project, siteAddress } from "../platform.ts";
import { lastChange, listSecrets } from "../secrets.ts";
import { checkBuild } from "./check-build.ts";
import { deployRelease } from "./deploy-release.ts";
import { type Found, lookAt, refuseUsedName } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { runtimeSettingsOf } from "./runtime-script.ts";
import { siteSettingsOf } from "./site-script.ts";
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
  yield* refuseUsedName(project, atFirst.tags);
  // Links in emails lead there, with which people sign in.
  if (want.domain !== null && !(yield* hasDomain(project, want.domain)))
    return yield* new Refused({
      reason: `${want.domain} isn't connected to this project. Connect it first, or choose another main domain.`,
    });
  const [manifest, runtime, secrets, secretsChange] = yield* Effect.all(
    [
      readBuild(project, want.build),
      readRuntime(want.runtime),
      listSecrets(project),
      lastChange(project),
    ],
    { concurrency: "unbounded" },
  );
  const { required, payments } = findMissingSecrets(manifest.definition, secrets);
  yield* checkBuild(project, manifest, runtime, atFirst.site, required);
  const names = yield* namesOf(project);
  const known = yield* findDatabases(project);
  const database =
    known.database ?? (yield* step("Creating the database", createDatabase(names.database)));
  // A project keeps its search, because an earlier build can come back.
  const searchDatabase =
    known.searchDatabase ??
    (manifest.definition.search
      ? yield* step("Creating the search", createDatabase(names.searchDatabase))
      : null);
  const runtimeSettings = yield* runtimeSettingsOf(project, {
    version: runtime.version,
    database,
    searchDatabase,
    domain: want.domain,
    secretsChange,
  });
  const siteSettings = yield* siteSettingsOf(project, manifest);
  const open = yield* openRuntime(project, database);
  const live = open(runtimeSettings.label, { live: true });

  let found = atFirst;
  for (let round = 0; round <= mostRounds; round += 1) {
    const { site } = found;
    const isDeployed =
      site?.build === want.build &&
      site.runtime === want.runtime &&
      site.settings === siteSettings.settings &&
      found.runtime?.settings === runtimeSettings.label.settings;
    if (!site || !isDeployed)
      yield* deployRelease(
        {
          project,
          want,
          manifest,
          runtime,
          runtimeSettings,
          siteSettings,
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
      const isEverywhere =
        !!atFirst.site ||
        (yield* step(
          "Waiting until the site is there everywhere",
          waitEverywhere(yield* siteAddress(project), site.release),
        ));
      return {
        state: "online",
        release: site.release,
        /** The companies with which nobody can pay yet, each with the names of the missing keys. */
        payments,
        /** `false` if some visitors may still see for a minute that there is no site. */
        isEverywhere,
      } as const;
    }
    found = yield* lookAt(project);
  }
  return yield* new Later({ reason: "Something else keeps changing this project." });
});

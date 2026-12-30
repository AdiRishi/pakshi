import { refuseFormat } from "@repo/definition";
import * as Effect from "effect/Effect";

import { partsOfVersion } from "./build/runtime-build.ts";
import { listLiveVersions, listVersions } from "./cloudflare/workers.ts";
import { report } from "./progress.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { DefinitionRefused, NoSuchRelease } from "./site/errors.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";
import { copyVersion } from "./site/versions/copy-version.ts";
import { readLabel, writeLabel } from "./site/versions/label.ts";
import { checkScopePin } from "./site/versions/staff-scope.ts";
import { activateLive, switchTo } from "./site/versions/switch.ts";

/**
 * Goes back to an earlier release, or to the one before the live one. Data stays as it is, because
 * a release only ever adds to the database. The release gets the version of the Runtime again that it
 * had, with its modules by other authors, or the live one if that isn't there any more:
 * `hasOtherModules` says that this one has modules.
 */
export const rollBack = Effect.fn("rollBack")(function* (name: string, wanted: number | null) {
  const { site, runtime, bucket, release: live } = yield* lookAtLiveSite(name);
  const client = yield* openRuntime(runtime, bucket);
  const status = yield* client.status;
  const { releases, runtimes } = status;
  const versionOf = (release: number) => releases.find((one) => one.release === release)?.version;
  if (wanted === live) {
    yield* checkScopePin(status, live);
    yield* activateLive(site, client, live);
    return { release: live, from: live, hasOtherModules: false };
  }

  const [all, wereLive] = yield* Effect.all([listVersions(name), listLiveVersions(name)], {
    concurrency: "unbounded",
  });
  // The newest version of a release comes first, and it has the latest secrets of its time. A
  // version that failed its test was never live, and nobody should go back to it.
  const versions = all
    .filter(({ id }) => wereLive.includes(id))
    .flatMap((version) => {
      const label = readLabel(version);
      if (label?.release === undefined || label.format === undefined) return [];
      return [{ version, label, release: label.release, format: label.format }];
    });
  const available = [...new Set(versions.map(({ release }) => release))]
    .filter((release) => release !== live)
    .toSorted((a, b) => b - a);
  const chosen = wanted ?? available.find((release) => release < live);
  const target = versions.find(({ release }) => release === chosen);
  if (!target) return yield* new NoSuchRelease({ release: wanted, available });

  const { release, format, label } = target;
  const own = versionOf(release);
  yield* checkScopePin(status, release);
  const targetStatus = yield* client.atVersion(own ?? undefined).status;
  yield* checkScopePin(targetStatus, release, status.staffScope?.required, own ?? undefined);
  const refused = refuseFormat(format, targetStatus.accepts);
  if (refused !== null) return yield* new DefinitionRefused({ reason: refused });
  const sameSecrets = label.secrets === site.label.secrets;
  if (!sameSecrets) yield* report(`Giving release ${release} the secrets of today`);
  const version = sameSecrets
    ? target.version
    : yield* copyVersion(name, target.version, {
        secretsOf: site.live,
        change: new Map(),
        tag: writeLabel({ ...label, secrets: site.label.secrets }),
      });
  yield* switchTo(site, { version, release }, client);
  const hasOtherModules = !own && partsOfVersion(runtimes.live).added !== null;
  return { release, from: live, hasOtherModules };
});

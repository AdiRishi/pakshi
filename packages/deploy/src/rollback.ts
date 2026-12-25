import { refuseFormat } from "@repo/definition";
import * as Effect from "effect/Effect";

import { listLiveVersions, listVersions } from "./cloudflare/workers.ts";
import { Progress } from "./progress.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { DefinitionRefused, NoSuchRelease } from "./site/errors.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";
import { copyVersion } from "./site/versions/copy-version.ts";
import { readLabel, writeLabel } from "./site/versions/label.ts";
import { switchTo } from "./site/versions/switch.ts";

/**
 * Goes back to an earlier release, or to the one before the live one. Data stays as it is, because
 * a release only ever adds to the database.
 */
export const rollBack = Effect.fn("rollBack")(function* (name: string, wanted: number | null) {
  const { site, runtime, database, release: live } = yield* lookAtLiveSite(name);
  const report = yield* Progress;
  const client = (yield* openRuntime(runtime, database))(runtime.live);
  if (wanted === live) {
    yield* client.activate(live);
    return { release: live, from: live };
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
  const refused = refuseFormat(format, (yield* client.status).accepts);
  if (refused !== null) return yield* new DefinitionRefused({ reason: refused });
  const sameSecrets = label.secrets === site.label.secrets && label.pair === site.label.pair;
  if (!sameSecrets) yield* report(`Giving release ${release} the secrets of today`);
  const version = sameSecrets
    ? target.version
    : yield* copyVersion(name, target.version, {
        secretsOf: site.live,
        change: new Map(),
        tag: writeLabel({ ...label, secrets: site.label.secrets, pair: site.label.pair }),
      });
  yield* switchTo(site, { version, release }, client);
  return { release, from: live };
});

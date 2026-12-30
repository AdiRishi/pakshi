import { type BuildManifest, filesOf, partsOfVersion } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { deleteObject, listObjects } from "../account/bucket.ts";
import { lookAt } from "../deploy/look.ts";
import { keptBy } from "../deploy/runtime-script.ts";
import { holding } from "../lease.ts";
import { ProjectRefused } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { claimOf, previewIds } from "./previews.ts";
import { buildKey, buildsFolder, fileKey, listFiles, readBuild } from "./store.ts";

interface Offered {
  readonly build: string;
  readonly manifest: BuildManifest;
}

const inventory = (project: Project) =>
  Effect.all([listObjects(buildsFolder(project)), listFiles(project)], {
    concurrency: "unbounded",
  });

/** Builds that nobody has put online, such as those of earlier previews. The newest ones stay. */
const mostOthers = 9;
/** Per project, including the builds pinned by reviews. */
const mostBytes = 2_000_000_000;

const sumOf = (sizes: Iterable<number>) => [...sizes].reduce((sum, size) => sum + size, 0);

/**
 * Deletes the builds that nobody needs any more, and the files that only they have. A project keeps the
 * site, its previous build and all previews, then `needed` in this order, and then the ones offered
 * last, as long as they fit. Returns the size of each file that is left, by its hash.
 */
export const tidyBuilds = Effect.fn("tidyBuilds")(function* (
  project: Project,
  offered: Offered,
  needed: readonly string[],
) {
  const listed = yield* inventory(project);
  const [builds, stored] = listed;
  const coming = [...filesOf(offered.manifest)].filter(([hash]) => !stored.has(hash));
  const bytes = sumOf(stored.values()) + sumOf(coming.map(([, { size }]) => size));
  if (builds.length <= mostOthers && bytes <= mostBytes) return stored;
  // A deployment or preview must not start using a build between the check and deletion.
  // During a deployment only the count limit can wait. Never skip the byte limit.
  return yield* holding(
    project,
    collect(project, offered, needed, listed),
    bytes <= mostBytes ? { contention: { skip: stored } } : {},
  );
});

const collect = Effect.fnUntraced(function* (
  project: Project,
  offered: Offered,
  needed: readonly string[],
  [builds, stored]: Effect.Success<ReturnType<typeof inventory>>,
) {
  const { site, runtime } = yield* lookAt(project);
  const pinned = yield* Effect.forEach(
    yield* previewIds(project),
    (id) => claimOf(project, id).read,
  );
  const inUse = new Set([
    offered.build,
    ...(site ? [site.build] : []),
    ...(site?.previous ? [site.previous.build] : []),
    ...pinned.filter((hash) => hash !== null),
  ]);
  const newestFirst = builds
    .toSorted((a, b) => b.writtenAt - a.writtenAt)
    .map(({ key }) => key.replace(/\.json$/u, ""));
  const first = new Set([...inUse, ...needed]);
  const others = newestFirst.filter((build) => !first.has(build)).slice(0, mostOthers);
  const keptBuilds = new Set<string>();
  const kept = new Map<string, number>();
  for (const build of [...first, ...others]) {
    const manifest =
      build === offered.build
        ? offered.manifest
        : yield* readBuild(project, build).pipe(
            Effect.catchTag("ProjectRefused", (error) =>
              inUse.has(build) ? Effect.fail(error) : Effect.succeed(null),
            ),
          );
    if (!manifest) continue;
    const more = [...filesOf(manifest)].filter(([hash]) => !kept.has(hash));
    if (sumOf(kept.values()) + sumOf(more.map(([, { size }]) => size)) > mostBytes) {
      if (inUse.has(build))
        return yield* new ProjectRefused({ reason: "End a preview to make room for this build." });
      break;
    }
    keptBuilds.add(build);
    for (const [hash, { size }] of more) kept.set(hash, size);
  }
  // The builds go first. If this stops halfway, the next one finds files that nobody needs.
  const deleteAll = (keys: readonly string[]) =>
    Effect.forEach(keys, deleteObject, { concurrency: 16, discard: true });
  yield* deleteAll(
    newestFirst.filter((build) => !keptBuilds.has(build)).map((build) => buildKey(project, build)),
  );
  // A deployment that fails late leaves the Runtime with the modules of a newer build than the live one.
  const modulesInUse = (runtime ? [runtime.runtime, ...keptBy(runtime)] : []).flatMap(
    (version) => partsOfVersion(version).added ?? [],
  );
  const isInUse = (hash: string) =>
    kept.has(hash) || modulesInUse.some((beginning) => hash.startsWith(beginning));
  const [stays, goes] = [new Map<string, number>(), Array<string>()];
  for (const [hash, size] of stored)
    if (isInUse(hash)) stays.set(hash, size);
    else goes.push(fileKey(project, hash));
  yield* deleteAll(goes);
  return stays;
});

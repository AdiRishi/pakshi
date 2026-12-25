import * as Effect from "effect/Effect";

import { findTags } from "../account/scripts.ts";
import { findDeleted } from "../claims.ts";
import { Refused } from "../outcome.ts";
import { Platform, type Project } from "../platform.ts";
import { readOwner, readRuntimeLabel, readSiteLabel, readSiteMark } from "./labels.ts";

/** The four scripts of a project. Each has the project's name, in a namespace of its own. */
export const scriptsOf = ({ name }: Pick<Project, "name">) =>
  Effect.map(Platform, ({ sites, siteCandidates, runtimes, runtimeCandidates }) => ({
    site: { namespace: sites, name },
    siteCandidate: { namespace: siteCandidates, name },
    runtime: { namespace: runtimes, name },
    runtimeCandidate: { namespace: runtimeCandidates, name },
  }));

/** The tags of all four scripts, or `null` for one that isn't there. */
const findAllTags = Effect.fnUntraced(function* (project: Pick<Project, "name">) {
  const { site, siteCandidate, runtime, runtimeCandidate } = yield* scriptsOf(project);
  return yield* Effect.all(
    {
      site: findTags(site),
      siteCandidate: findTags(siteCandidate),
      runtime: findTags(runtime),
      runtimeCandidate: findTags(runtimeCandidate),
    },
    { concurrency: "unbounded" },
  );
});

/**
 * Finds the tags of a project's scripts, and refuses if a script with its name is somebody else's. So
 * everything that changes a script starts with this.
 */
export const findOwnTags = Effect.fn("findOwnTags")(function* (project: Project) {
  const tags = yield* findAllTags(project);
  if (Object.values(tags).some((all) => all && readOwner(all)?.project !== project.id))
    return yield* new Refused({
      reason: `The name "${project.name}" belongs to another project. Choose another one.`,
    });
  return tags;
});

/** What Cloudflare runs for a project now. */
export const lookAt = Effect.fn("lookAt")(function* (project: Project) {
  const tags = yield* findOwnTags(project);
  return {
    tags,
    /** The last release and the end of the data, also of a site that isn't online. */
    mark: tags.site && readSiteMark(tags.site),
    /** `null` for a site that isn't online. */
    site: tags.site && readSiteLabel(tags.site),
    runtime: tags.runtime && readRuntimeLabel(tags.runtime),
  };
});

export type Found = Effect.Success<ReturnType<typeof lookAt>>;

/** The release that visitors of a project get now, or `null` if its site isn't online. */
export const findLive = Effect.fn("findLive")(function* (project: Project) {
  const { site } = yield* lookAt(project);
  return site && { build: site.build, runtime: site.runtime, release: site.release };
});

/** Refuses the name of a deleted project. A project that has a script has its name already. */
export const refuseUsedName = Effect.fnUntraced(function* ({ name }: Project, tags: Found["tags"]) {
  if (Object.values(tags).some((all) => all !== null)) return;
  if (yield* findDeleted(name))
    return yield* new Refused({
      reason: `The project "${name}" was deleted, and nobody can use its name again. Choose another one.`,
    });
});

/** Whether a project has this name, or had it before it was deleted. */
export const isNameTaken = Effect.fn("isNameTaken")(function* (name: string) {
  if (yield* findDeleted(name)) return true;
  return Object.values(yield* findAllTags({ name })).some((tags) => tags !== null);
});

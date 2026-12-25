import * as Effect from "effect/Effect";

import { findTags } from "../account/scripts.ts";
import { Platform, type Project } from "../platform.ts";
import { Refused } from "../refused.ts";
import { readOwner, readRuntimeLabel, readSiteLabel } from "./labels.ts";

/** The four scripts of a project. Each has the project's name, in a namespace of its own. */
export const scriptsOf = ({ name }: Project) =>
  Effect.map(Platform, ({ sites, siteCandidates, runtimes, runtimeCandidates }) => ({
    site: { namespace: sites, name },
    siteCandidate: { namespace: siteCandidates, name },
    runtime: { namespace: runtimes, name },
    runtimeCandidate: { namespace: runtimeCandidates, name },
  }));

/** Finds the tags of all four scripts, or `null` for one that isn't there. */
const findAllTags = (project: Project) =>
  Effect.flatMap(scriptsOf(project), (scripts) =>
    Effect.forEach(Object.values(scripts), findTags, { concurrency: "unbounded" }),
  );

/**
 * Refuses if a script with the project's name is somebody else's. Everything that changes a script
 * asks first, because a script keeps the secrets that it has.
 */
export const checkOwner = Effect.fn("checkOwner")(function* (project: Project) {
  for (const tags of yield* findAllTags(project))
    if (tags && readOwner(tags)?.project !== project.id)
      return yield* new Refused({
        reason: `The name "${project.name}" belongs to another project. Choose another one.`,
      });
});

/** What Cloudflare runs for a project now. */
export const lookAt = Effect.fn("lookAt")(function* (project: Project) {
  const scripts = yield* scriptsOf(project);
  const [site, runtime] = yield* Effect.all([findTags(scripts.site), findTags(scripts.runtime)], {
    concurrency: "unbounded",
  });
  return {
    site: site && readSiteLabel(site),
    runtime: runtime && readRuntimeLabel(runtime),
  };
});

export type Found = Effect.Success<ReturnType<typeof lookAt>>;

/** Whether a script has this name, also one of a project that was deleted halfway. */
export const isNameTaken = Effect.fn("isNameTaken")(function* (name: string) {
  return (yield* findAllTags({ id: "", name })).some((tags) => tags !== null);
});

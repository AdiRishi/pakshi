import { scriptNames } from "@repo/cloud-edge/names";
import * as Effect from "effect/Effect";

import { findTags } from "../account/scripts.ts";
import { findDeleted } from "../claims.ts";
import { ProjectRefused } from "../outcome.ts";
import { Platform, type Project } from "../platform.ts";
import {
  readOwner,
  readRuntimeLabel,
  readSiteLabel,
  readSiteMark,
  type RuntimeLabel,
  type SiteLabel,
  type SiteMark,
} from "./labels.ts";
import { uploadOf } from "./runtime-script.ts";

/**
 * The three scripts of a project, each in a namespace of its own. The Runtime's script also has the
 * site's object, and with it the project's database.
 */
export const scriptsOf = ({ name }: Pick<Project, "name">) =>
  Effect.map(Platform, ({ prefix, sites, siteCandidates, runtimes }) => {
    const site = scriptNames.site(prefix, name);
    return {
      site: { namespace: sites, name: site },
      siteCandidate: { namespace: siteCandidates, name: site },
      runtime: { namespace: runtimes, name: scriptNames.runtime(prefix, name) },
    };
  });

/** The tags of all three scripts, or `null` for one that isn't there. */
const findAllTags = Effect.fnUntraced(function* (project: Pick<Project, "name">) {
  const { site, siteCandidate, runtime } = yield* scriptsOf(project);
  return yield* Effect.all(
    {
      site: findTags(site),
      siteCandidate: findTags(siteCandidate),
      runtime: findTags(runtime),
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
    return yield* new ProjectRefused({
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
    /** `null` also for a script that only keeps secrets until the first deployment. */
    runtime: tags.runtime && readRuntimeLabel(tags.runtime),
  };
});

export type Found = Effect.Success<ReturnType<typeof lookAt>>;

/** What the site's script says about a project, for a record that should say the same. */
export const seenIn = (
  site: SiteLabel | null,
  runtime: RuntimeLabel | null | undefined,
  mark: SiteMark | null,
) => ({
  mismatched: !!site && !!runtime && site.worker !== uploadOf(runtime),
  /** What visitors get. `null` for a site that isn't online. */
  live: site && {
    build: site.build,
    format: site.format,
    runtime: site.runtime,
    release: site.release,
  },
  /** The highest release that visitors ever got, or 0. */
  known: mark?.release ?? 0,
  /** When the data goes, in milliseconds, if somebody has deleted the project. */
  goesAt: mark?.goesAt ?? null,
});
export type Seen = ReturnType<typeof seenIn>;

export const findLive = Effect.fn("findLive")(function* (project: Project) {
  const { site, runtime, mark } = yield* lookAt(project);
  return seenIn(site, runtime, mark);
});

/** Refuses the name of a deleted project. A project that has a script has its name already. */
export const refuseUsedName = Effect.fnUntraced(function* ({ name }: Project, tags: Found["tags"]) {
  if (Object.values(tags).some((all) => all !== null)) return;
  if (yield* findDeleted(name))
    return yield* new ProjectRefused({
      reason: `The project "${name}" was deleted, and nobody can use its name again. Choose another one.`,
    });
});

/** Whether a project has this name, or had it before it was deleted. */
export const isNameTaken = Effect.fn("isNameTaken")(function* (name: string) {
  if (yield* findDeleted(name)) return true;
  return Object.values(yield* findAllTags({ name })).some((tags) => tags !== null);
});

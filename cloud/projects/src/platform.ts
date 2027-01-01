import type { Installation } from "@repo/cloud-contract/installation";
import { addressAt, studioAt } from "@repo/cloud-contract/project-name";
import { embedding } from "@repo/definition/hosting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** One installation of Pakshi Cloud. */
export class Platform extends Context.Service<Platform, Installation>()(
  "@repo/cloud-projects/Platform",
) {}

export interface Project {
  /**
   * Never changes, and nobody else ever gets it. The bucket has this name. It must be random, such as
   * from `crypto.randomUUID()`: a counter would repeat itself after the Cloud site was restored from
   * a backup, and a new project would then find the data of an earlier one.
   */
  readonly id: string;
  /** Checked with `refuseProjectName`. The Workers and the addresses have this name. */
  readonly name: string;
}

const markStart = "pakshi-cloud:";

/**
 * The names of what a project has beside its scripts. Its database has no name: it is in the object
 * of its Runtime's script, and goes with that script.
 */
export const namesOf = ({ id }: Project) =>
  Effect.map(Platform, ({ prefix }) => {
    const data = `${prefix}-${id}`;
    return {
      bucket: data,
      /** Only a project that has had a search has it. */
      searchIndex: `${data}-${embedding.index}`,
      /** Identifies the project in AI Search instance metadata. */
      mark: markStart + data,
    };
  });

/** The start of `bucket` in a mark. */
export const nameInMark = (mark: string) =>
  mark.startsWith(markStart) ? mark.slice(markStart.length) : null;

/** Where the edge always finds the site, also if it has a domain of its own. */
export const siteAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ sitesDomain }) => addressAt(name, sitesDomain));
export const studioAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ sitesDomain }) => studioAt(name, sitesDomain));

export const BucketRemoved = Context.Reference<
  (projectId: string, previewId: string | null) => Promise<void>
>("@repo/cloud-projects/BucketRemoved", { defaultValue: () => async () => {} });

export const releaseBucket = (projectId: string, previewId: string | null) =>
  Effect.flatMap(BucketRemoved, (release) => Effect.promise(() => release(projectId, previewId)));

import { deadQueueEnding, embedding } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

export const SiteName = Schema.String.check(
  // The longest name that follows from it is a queue's, which can have 63 characters.
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,51}[a-z0-9])$/u, {
    message: "Use 2 to 53 lowercase letters, numbers and hyphens, such as my-shop",
  }),
);

/** Everything of a site in its owner's account. */
export const namesOf = (name: string) => ({
  site: name,
  runtime: `${name}-runtime`,
  database: `${name}-data`,
  bucket: `${name}-files`,
  jobs: `${name}-jobs`,
  deadJobs: `${name}-jobs${deadQueueEnding}`,
  /** Only a site with a search has these two. */
  searchDatabase: `${name}-search`,
  searchIndex: `${name}-${embedding.index}`,
  workflows: `${name}-workflows`,
  /** A tag on both Workers. What doesn't have it isn't Pakshi's. */
  mark: `pakshi:${name}`,
});
export type Names = ReturnType<typeof namesOf>;

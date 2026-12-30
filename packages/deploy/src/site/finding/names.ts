import { backupClass, embedding, namesBeside, workflowClass } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

export const SiteName = Schema.String.check(
  // The names that follow from it are up to ten characters longer, and one can have 63.
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,51}[a-z0-9])$/u, {
    message: "Use 2 to 53 lowercase letters, numbers and hyphens, such as my-shop",
  }),
);

/** Everything of a site in its owner's account. */
export const namesOf = (name: string) => ({
  site: name,
  ...namesBeside(name),
  bucket: `${name}-files`,
  backups: `${name}-backups`,
  /** Only a site with a search has it. */
  searchIndex: `${name}-${embedding.index}`,
  /** A tag on both Workers. What doesn't have it isn't Pakshi's. */
  mark: `pakshi:${name}`,
});
export type Names = ReturnType<typeof namesOf>;

export const backupWorkflow = (names: Names) => ({
  workflowName: names.backups,
  scriptName: names.runtime,
  className: backupClass,
});

export const siteWorkflow = (names: Names) => ({
  workflowName: names.workflows,
  scriptName: names.site,
  className: workflowClass,
});

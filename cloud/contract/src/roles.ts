import * as Context from "effect/Context";

/** From the least to the most. Each can do everything that those before it can. */
const roles = ["deployer", "developer", "lead", "administrator"] as const;
/**
 * A `deployer` is a deploy key, and never a person. Whoever can deploy can also read all data of the
 * project, because their code can. An `administrator` looks after the whole installation.
 */
export type Role = (typeof roles)[number];
/** What somebody is in an organization. */
export type OrganizationRole = "developer" | "lead";

export const isAllowed = (role: Role, needed: Role) => roles.indexOf(role) >= roles.indexOf(needed);

/** What a call about a project says of itself. One that says nothing is only for a lead. */
export const NeedsRole = Context.Reference<Role>("@repo/cloud-contract/NeedsRole", {
  defaultValue: () => "lead",
});

import * as Context from "effect/Context";

/** Whoever can deploy can also read all data of the project, because their code can. */
export type Role = "admin" | "developer";

/** An admin can do everything that a developer can. */
export const isAllowed = (role: Role, needed: Role) => role === "admin" || role === needed;

/** What a call about a project says of itself. One that says nothing is only for an admin. */
export const NeedsRole = Context.Reference<Role>("@repo/cloud-contract/NeedsRole", {
  defaultValue: () => "admin",
});

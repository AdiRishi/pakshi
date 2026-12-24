import type { Label } from "@repo/fields/site";

/**
 * TEMPORARY. Permissions that `routes` checks below, for features that have no staff operations
 * of their own yet. Their modules also declare them. Delete each with its routes.
 */
export const permissions = ["workflows.manage", "team.manage"] as const;

export type Permission = (typeof permissions)[number];

/** A module declares its own, such as `data.manage`. */
export interface ModulePermission {
  readonly id: string;
  readonly label: Label;
  readonly help?: Label | undefined;
  /** The ID of another permission that this one is useless without. */
  readonly needs?: string | undefined;
  /** The IDs of permissions that this one gives as well. */
  readonly includes?: readonly string[] | undefined;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  permissions: string[];
  owner: boolean;
}

export interface Session extends Member {
  project: string;
  /** The modules in the site's configuration. */
  modules: readonly string[];
  /** Where the business is. Without one, staff read times where they are. */
  timeZone?: string;
  /** Every permission of this site, whoever holds it. */
  available: readonly ModulePermission[];
}

/** What Studio can know before anyone has signed in. */
export interface Accounts {
  /** On Pakshi Cloud, one account can open the Studios of several projects. */
  readonly host: "site" | "cloud";
  /** Whether somebody who forgot their password can ask for a link by email. */
  readonly recovery: boolean;
}

export interface Invitation {
  id: string;
  email: string;
  permissions: string[];
  expiresAt: number;
}

const routes: [RegExp, Permission[]][] = [
  [
    /^(?:POST \/workflows(?:\/[^/]+\/(?:signals|delete))?|GET \/workflows(?:\/[^/]+)?)$/,
    ["workflows.manage"],
  ],
];

/** What a module declares. The Runtime checks the permission, because it knows the module. */
export function isModuleOperation(request: Request) {
  return new URL(request.url).pathname.startsWith("/api/");
}

/**
 * The permissions to pass on with this request, or `null` if none of them allows it. The Runtime
 * gets all of them, because it checks again.
 */
export function requestGrants(request: Request, grants: readonly string[]) {
  if (isModuleOperation(request)) return grants;
  const operation = `${request.method} ${new URL(request.url).pathname}`;
  const allowed = routes.find(([pattern]) => pattern.test(operation))?.[1];
  return allowed?.some((grant) => grants.includes(grant)) ? grants : null;
}

export function permitsTeam(grants: readonly string[], target: readonly string[]) {
  return grants.includes("team.manage") && target.every((grant) => grants.includes(grant));
}

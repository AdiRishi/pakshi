import type { Label } from "@repo/fields/site";

/**
 * TEMPORARY. Permissions that `routes` checks below, for features that have no staff operations
 * of their own yet. Their modules also declare them. Delete each with its routes.
 */
export const permissions = [
  "commerce.manage",
  "orders.read",
  "orders.manage",
  "workflows.manage",
  "team.manage",
] as const;

export type Permission = (typeof permissions)[number];

/** A module declares its own, such as `data.manage`. */
export interface ModulePermission {
  readonly id: string;
  readonly label: Label;
  readonly help?: Label | undefined;
  /** The ID of another permission that this one is useless without. */
  readonly needs?: string | undefined;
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
  /** Every permission of this site, whoever holds it. */
  available: readonly ModulePermission[];
}

export interface Invitation {
  id: string;
  email: string;
  permissions: string[];
  expiresAt: number;
}

const routes: [RegExp, Permission[]][] = [
  [/^GET \/commerce$/, ["commerce.manage"]],
  [
    /^POST \/commerce\/(?:save-(?:product|variant|price|tax|shipping|discount)|adjust-stock|(?:issue|adjust)-gift-card|(?:stock|gift)-changes)$/,
    ["commerce.manage"],
  ],
  [/^POST \/orders\/(?:list|get)$/, ["orders.read", "orders.manage"]],
  [/^POST \/orders\/(?:update|issue-link)$/, ["orders.manage"]],
  [
    /^(?:POST \/workflows(?:\/[^/]+\/(?:signals|delete))?|GET \/workflows(?:\/[^/]+)?)$/,
    ["workflows.manage"],
  ],
];

/** What a module declares. The Runtime checks the permission, because it knows the module. */
export function isModuleOperation(request: Request) {
  return new URL(request.url).pathname.startsWith("/api/");
}

/** The permissions to pass on with this request, or `null` if none of them allows it. */
export function requestGrants(request: Request, grants: readonly string[]) {
  if (isModuleOperation(request)) return [...grants];
  const operation = `${request.method} ${new URL(request.url).pathname}`;
  const match = routes.find(([pattern]) => pattern.test(operation));
  const allowed = match?.[1].filter((grant) => grants.includes(grant));
  return allowed?.length ? allowed : null;
}

export function permitsTeam(grants: readonly string[], target: readonly string[]) {
  return grants.includes("team.manage") && target.every((grant) => grants.includes(grant));
}

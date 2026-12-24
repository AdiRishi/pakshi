/** Permissions of the features that are not modules yet, and of the team page. */
export const permissions = [
  "commerce.manage",
  "orders.read",
  "orders.manage",
  "payments.refund",
  "workflows.manage",
  "team.manage",
] as const;

export type Permission = (typeof permissions)[number];

/** A module declares its own, such as `data.manage`. */
export interface ModulePermission {
  id: string;
  label: string;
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
  modules: string[];
  /** Permissions declared by the site's modules, whoever holds them. */
  modulePermissions: ModulePermission[];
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
  [/^POST \/payments\/(?:list|get|refund|reconcile)$/, ["payments.refund"]],
  [/^(?:POST \/workflows(?:\/[^/]+\/signals)?|GET \/workflows(?:\/[^/]+)?)$/, ["workflows.manage"]],
];

/** What a module declares. The Runtime checks the permission, because it knows the module. */
export function isModuleOperation(request: Request) {
  return new URL(request.url).pathname.startsWith("/api/");
}

/** The permissions a member holds that allow this request. */
export function requestGrants(request: Request, grants: readonly string[]) {
  if (isModuleOperation(request)) return [...grants];
  const operation = `${request.method} ${new URL(request.url).pathname}`;
  const match = routes.find(([pattern]) => pattern.test(operation));
  return match ? match[1].filter((grant) => grants.includes(grant)) : [];
}

export function permitsTeam(grants: readonly string[], target: readonly string[]) {
  return grants.includes("team.manage") && target.every((grant) => grants.includes(grant));
}

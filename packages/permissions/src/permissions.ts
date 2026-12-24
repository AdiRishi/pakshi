export const permissions = [
  "inbox.read",
  "inbox.manage",
  "inbox.delete",
  "forms.edit",
  "forms.publish",
  "content.edit",
  "content.publish",
  "media.manage",
  "records.manage",
  "commerce.manage",
  "orders.read",
  "orders.manage",
  "payments.refund",
  "workflows.manage",
  "team.manage",
] as const;

export type Permission = (typeof permissions)[number];
export const jobPermissions = ["jobs.read", "jobs.run", "jobs.retry"] as const;
export type ModulePermission = Permission | (typeof jobPermissions)[number];

export interface Member {
  id: string;
  name: string;
  email: string;
  permissions: Permission[];
  owner: boolean;
}

export interface Session extends Member {
  project: string;
  modules: string[];
}

export interface Invitation {
  id: string;
  email: string;
  permissions: Permission[];
  expiresAt: number;
}

const multipart =
  /^multipart\/form-data\s*;\s*boundary=(?:"[a-z0-9'()+_,./:=?-]{1,70}"|[a-z0-9'._+-]{1,70})$/iu;

export function mediaUploadType(request: Request) {
  if (request.method !== "POST" || new URL(request.url).pathname !== "/media") return null;
  const type = request.headers.get("Content-Type");
  return type && multipart.test(type) ? type : null;
}

const moduleOperations: [RegExp, ModulePermission[]][] = [
  [/^GET \/jobs$/, ["jobs.read"]],
  [/^POST \/jobs\/trigger$/, ["jobs.run"]],
  [/^POST \/jobs\/[^/]+\/retry$/, ["jobs.retry"]],
  [/^GET \/commerce$/, ["commerce.manage"]],
  [
    /^POST \/commerce\/(?:save-(?:product|variant|price|tax|shipping|discount)|adjust-stock|(?:issue|adjust)-gift-card|(?:stock|gift)-changes)$/,
    ["commerce.manage"],
  ],
  [/^POST \/orders\/(?:list|get)$/, ["orders.read", "orders.manage"]],
  [/^POST \/orders\/(?:update|issue-link)$/, ["orders.manage"]],
  [/^POST \/payments\/(?:list|get|refund|reconcile)$/, ["payments.refund"]],
  [/^(?:POST \/workflows(?:\/[^/]+\/signals)?|GET \/workflows(?:\/[^/]+)?)$/, ["workflows.manage"]],
  [/^(?:GET \/records|(?:GET|POST) \/records\/[^/]+)$/, ["records.manage"]],
  [
    /^GET \/media(?:\/[^/]+(?:\/(?:original|small|large))?)?$/,
    ["media.manage", "content.edit", "content.publish"],
  ],
  [/^(?:POST \/media|PUT \/media\/[^/]+)$/, ["media.manage"]],
  [/^GET \/content(?:\/[^/]+(?:\/[^/]+(?:\/history)?)?)?$/, ["content.edit", "content.publish"]],
  [/^POST \/content\/[^/]+(?:\/[^/]+\/restore)?$/, ["content.edit"]],
  [/^POST \/content\/[^/]+\/[^/]+\/preview$/, ["content.edit", "content.publish"]],
  [/^POST \/content\/[^/]+\/[^/]+\/(?:publish|withdraw|schedule|cancel)$/, ["content.publish"]],
  [
    /^GET \/(?:inbox(?:\/(?:export|unread))?|submissions(?:\/[^/]+)?|attachments\/[^/]+)$/,
    ["inbox.read"],
  ],
  [/^PATCH \/inbox\/[^/]+$/, ["inbox.manage"]],
  [/^POST \/submissions\/[^/]+\/(?:retry|retry-webhook)$/, ["inbox.manage"]],
  [/^DELETE \/submissions\/[^/]+$/, ["inbox.delete"]],
  [/^(?:GET|PUT) \/forms\/[^/]+\/retention$/, ["inbox.delete"]],
  [/^GET \/forms$/, ["inbox.read", "forms.edit", "forms.publish"]],
  [/^GET \/forms\/[^/]+\/draft$/, ["forms.edit", "forms.publish"]],
  [/^PUT \/forms\/[^/]+\/draft$/, ["forms.edit"]],
  [/^POST \/forms\/[^/]+\/publish$/, ["forms.publish"]],
];

export function moduleGrants(request: Request, grants: readonly ModulePermission[], owner = false) {
  const operation = `${request.method} ${new URL(request.url).pathname}`;
  const match = moduleOperations.find(([pattern]) => pattern.test(operation));
  const granted = owner ? [...grants, ...jobPermissions] : grants;
  return match ? match[1].filter((grant) => granted.includes(grant)) : [];
}

export function permitsModule(
  request: Request,
  grants: readonly ModulePermission[],
  owner = false,
) {
  return moduleGrants(request, grants, owner).length > 0;
}

export function permitsTeam(grants: readonly Permission[], target: readonly Permission[]) {
  return grants.includes("team.manage") && target.every((grant) => grants.includes(grant));
}

export const permissions = [
  "inbox.read",
  "inbox.manage",
  "forms.edit",
  "forms.publish",
  "content.edit",
  "content.publish",
  "team.manage",
] as const;

export type Permission = (typeof permissions)[number];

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

const moduleOperations: [RegExp, Permission[]][] = [
  [/^GET \/content(?:\/[^/]+(?:\/[^/]+(?:\/history)?)?)?$/, ["content.edit", "content.publish"]],
  [/^POST \/content\/[^/]+(?:\/[^/]+\/restore)?$/, ["content.edit"]],
  [/^POST \/content\/[^/]+\/[^/]+\/preview$/, ["content.edit", "content.publish"]],
  [/^POST \/content\/[^/]+\/[^/]+\/(?:publish|withdraw|schedule|cancel)$/, ["content.publish"]],
  [/^GET \/(?:inbox|submissions|submissions\/[^/]+)$/, ["inbox.read"]],
  [/^PATCH \/inbox\/[^/]+$/, ["inbox.manage"]],
  [/^POST \/submissions\/[^/]+\/retry$/, ["inbox.manage"]],
  [/^GET \/forms$/, ["inbox.read", "forms.edit", "forms.publish"]],
  [/^GET \/forms\/[^/]+\/draft$/, ["forms.edit", "forms.publish"]],
  [/^PUT \/forms\/[^/]+\/draft$/, ["forms.edit"]],
  [/^POST \/forms\/[^/]+\/publish$/, ["forms.publish"]],
];

export function permitsModule(request: Request, grants: readonly Permission[]) {
  const operation = `${request.method} ${new URL(request.url).pathname}`;
  return moduleOperations.some(
    ([pattern, required]) =>
      pattern.test(operation) && required.some((grant) => grants.includes(grant)),
  );
}

export function permitsTeam(grants: readonly Permission[], target: readonly Permission[]) {
  return grants.includes("team.manage") && target.every((grant) => grants.includes(grant));
}

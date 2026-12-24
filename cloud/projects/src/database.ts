import {
  projectScopeSchema,
  type ProjectActor,
  type ProjectRole,
  type ProjectScope,
  type RegisteredProject,
} from "@repo/cloud-contract";

export class RegistryError extends Error {
  readonly status: 400 | 403 | 409;

  constructor(status: RegistryError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

export function missingScope(scope: ProjectScope, project: string) {
  return new RegistryError(403, `Missing ${scope} permission for ${project}.`);
}

/** A new version of Pakshi Cloud may change a trigger, so installing one replaces it. */
export function replaceTriggers(statements: readonly string[]) {
  return statements.flatMap((sql) => {
    const name = /^CREATE TRIGGER (\w+)/u.exec(sql)?.[1];
    return name ? [`DROP TRIGGER IF EXISTS ${name}`, sql] : [sql];
  });
}

export function token() {
  return crypto.getRandomValues(new Uint8Array(32)).toHex();
}

export async function tokenHash(value: string) {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

export const roleScopes: Record<ProjectRole, ProjectScope[]> = {
  admin: projectScopeSchema.options,
  staff: ["staff"],
  reader: ["source.read"],
  builder: ["source.read", "source.write"],
  publisher: ["source.read", "source.write", "publish", "diagnose"],
};

export interface AccessRequest {
  actor: ProjectActor;
  project: string;
  scope: ProjectScope;
}

async function permission({ actor, project }: AccessRequest) {
  if ("account" in actor)
    return {
      sql: "SELECT account, role, NULL AS scopes FROM cloud_access WHERE project = ? AND account = ?",
      args: [project, actor.account],
    };
  return {
    sql: `SELECT account, role, scopes
      FROM cloud_credential JOIN cloud_access USING (project, organization, account)
      WHERE project = ? AND token_hash = ? AND expires_at > ?`,
    args: [project, await tokenHash(actor.credential), Date.now()],
  };
}

export async function authorize(db: D1Database, input: AccessRequest) {
  const { project, scope } = input;
  const permitted = await permission(input);
  const row = await db
    .prepare(`SELECT organization, revision, account, role, scopes
      FROM cloud_project, (${permitted.sql}) WHERE project = ?`)
    .bind(...permitted.args, project)
    .first<
      Omit<RegisteredProject, "project"> & {
        account: string;
        role: ProjectRole;
        scopes: string | null;
      }
    >();
  if (!row) throw missingScope(scope, project);
  const { organization, revision, account, role } = row;
  const chosen =
    row.scopes === null ? null : projectScopeSchema.array().parse(JSON.parse(row.scopes));
  const scopes = roleScopes[role].filter((value) => !chosen || chosen.includes(value));
  if (!scopes.includes(scope)) throw missingScope(scope, project);
  return { project: { project, organization, revision }, account, role, scopes };
}

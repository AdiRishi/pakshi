import {
  projectScopeSchema,
  registeredPreviewSchema,
  type ProjectActor,
  type ProjectChange,
  type ProjectRole,
  type ProjectScope,
  type RegisteredProject,
} from "@repo/cloud-contract";

export class RegistryError extends Error {
  readonly status: 400 | 403 | 409 | 410;

  constructor(status: RegistryError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

export function conflict() {
  return new RegistryError(409, "The project changed or is unavailable.");
}

export function missingScope(scope: ProjectScope, project: string) {
  return new RegistryError(403, `Missing ${scope} permission for ${project}.`);
}

export function token() {
  return crypto.getRandomValues(new Uint8Array(32)).toHex();
}

export async function tokenHash(value: string) {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
}

export const snapshotFields =
  "project, organization, revision, source, drafts, preview_id, hostname, expires_at";
export const projectFields = snapshotFields + ", published";

export interface ProjectRow {
  project: string;
  organization: string | null;
  revision: number;
  published: number;
  source: string | null;
  drafts: string | null;
  preview_id: string | null;
  hostname: string | null;
  expires_at: number | null;
}

export function snapshot(row: Omit<ProjectRow, "published">) {
  return {
    project: row.project,
    organization: row.organization,
    revision: row.revision,
    source: row.source,
    drafts: row.drafts,
    preview:
      row.preview_id === null
        ? null
        : registeredPreviewSchema.parse({
            id: row.preview_id,
            hostname: row.hostname,
            expiresAt: row.expires_at,
          }),
  };
}

export function projectRecord(row: ProjectRow): RegisteredProject {
  return { ...snapshot(row), published: row.published === 1 };
}

export const roleScopes: Record<ProjectRole | "author", ProjectScope[]> = {
  admin: projectScopeSchema.options,
  staff: ["staff"],
  reader: ["source.read"],
  builder: ["source.read", "source.write", "preview"],
  publisher: ["source.read", "source.write", "preview", "publish"],
  author: ["source.read", "source.write", "preview"],
};

export interface AccessRequest {
  actor: ProjectActor;
  project: string;
  scope: ProjectScope;
}

export function rolesFor(scope: ProjectScope) {
  return Object.entries(roleScopes)
    .filter(([, scopes]) => scopes.includes(scope))
    .map(([role]) => role);
}

export async function permission({ actor, project, scope }: AccessRequest) {
  const roles = JSON.stringify(rolesFor(scope));
  if (!("credential" in actor)) {
    return {
      sql: `SELECT account, role, NULL AS credential, NULL AS scopes, NULL AS credential_expiry
        FROM cloud_access WHERE project = ? AND account = ?
          AND role IN (SELECT value FROM json_each(?))`,
      args: [project, actor.account, roles],
    };
  }
  const credential = await tokenHash(actor.credential);
  const now = Date.now();
  return {
    sql: `SELECT * FROM (
      SELECT a.account, a.role, c.id AS credential, c.scopes, c.expires_at AS credential_expiry
      FROM cloud_credential c JOIN cloud_access a USING (project, organization, account)
      WHERE c.token_hash = ? AND c.project = ? AND c.expires_at > ?
        AND ? IN (SELECT value FROM json_each(c.scopes))
      UNION ALL
      SELECT NULL, 'author', NULL, NULL, NULL FROM cloud_project
      WHERE project = ? AND author_hash = ? AND expires_at > ?
    ) WHERE role IN (SELECT value FROM json_each(?))`,
    args: [credential, project, now, scope, project, credential, now, roles],
  };
}

export async function authorize(db: D1Database, input: AccessRequest) {
  const permitted = await permission(input);
  const row = await db
    .prepare(`SELECT ${projectFields}, account, role, scopes
      FROM cloud_project, (${permitted.sql}) WHERE project = ?`)
    .bind(...permitted.args, input.project)
    .first<
      ProjectRow & { account: string | null; role: keyof typeof roleScopes; scopes: string | null }
    >();
  if (!row) throw missingScope(input.scope, input.project);
  const scopes = row.scopes
    ? projectScopeSchema.array().parse(JSON.parse(row.scopes))
    : [...roleScopes[row.role]];
  return { project: projectRecord(row), account: row.account, role: row.role, scopes };
}

export async function revisionGuard(input: ProjectChange, scope: ProjectScope) {
  const permitted = await permission({ ...input, scope });
  return {
    sql: `project = ? AND revision = ? AND EXISTS (${permitted.sql})`,
    args: [input.project, input.revision, ...permitted.args],
  };
}

export async function changed(
  db: D1Database,
  input: AccessRequest,
  ...statements: D1PreparedStatement[]
) {
  const [write] = await db.batch<ProjectRow>(statements);
  const row = write?.results[0];
  if (!row) {
    await authorize(db, input);
    throw conflict();
  }
  return projectRecord(row);
}

export const mayCreate = `EXISTS (
  SELECT 1 FROM cloud_member WHERE organization = ? AND account = ? AND role <> 'guest'
)`;

export interface Destination {
  account: string;
  organization: string;
}

export async function requireDestination(db: D1Database, { account, organization }: Destination) {
  const member = await db
    .prepare(`SELECT 1 WHERE ${mayCreate}`)
    .bind(organization, account)
    .first();
  if (!member)
    throw new RegistryError(403, `Missing project creation permission for ${organization}.`);
}

export async function assignProject(
  db: D1Database,
  write: D1PreparedStatement,
  destination: Destination & { project: string },
  collaborator?: string,
) {
  const { project, account, organization } = destination;
  const [change] = await db.batch<ProjectRow>([
    write,
    db
      .prepare(`INSERT INTO cloud_grant (project, organization, account, role)
      SELECT ?1, ?2, ?3, 'admin' WHERE changes() = 1
      UNION ALL SELECT ?1, ?2, ?4, 'builder' WHERE changes() = 1 AND ?4 <> ?3`)
      .bind(project, organization, account, collaborator ?? null),
  ]);
  const row = change?.results[0];
  if (row) return projectRecord(row);
  await requireDestination(db, destination);
  throw conflict();
}

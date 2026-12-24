import type { ProjectRole, RegisteredProject } from "@repo/cloud-contract";
import { operatorSchema, projectSchema } from "@repo/domains";

import { credentials } from "./credentials.ts";
import { authorize, RegistryError, type AccessRequest } from "./database.ts";
import { organizationDirectory, type Destination } from "./organizations.ts";

/** Names that visitors would take for a page of Pakshi Cloud itself. */
const reserved = new Set(
  "account accounts admin api app auth billing cloud console dashboard docs help login mail pakshi signin status studio support www".split(
    " ",
  ),
);

export function createProjects(db: D1Database) {
  const directory = organizationDirectory(db);

  function conflict() {
    return new RegistryError(409, "The project changed or is unavailable.");
  }

  async function create({ account, organization, ...input }: Destination & { project: string }) {
    const project = projectSchema.parse(input.project);
    if (reserved.has(project)) throw new RegistryError(409, `${project} is a reserved name.`);
    const [created] = await db.batch<RegisteredProject>([
      db
        .prepare(`INSERT INTO cloud_project (project, organization)
        SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM cloud_member
          WHERE organization = ?2 AND account = ?3 AND role <> 'guest')
        ON CONFLICT DO NOTHING RETURNING project, organization, revision`)
        .bind(project, organization, account),
      db
        .prepare(`INSERT INTO cloud_grant (project, organization, account, role)
        SELECT ?, ?, ?, 'admin' WHERE changes() = 1`)
        .bind(project, organization, account),
    ]);
    const row = created?.results[0];
    if (row) return row;
    const memberships = await directory.organizations(account);
    if (memberships.some((entry) => entry.organization === organization)) throw conflict();
    throw new RegistryError(403, `Missing project creation permission for ${organization}.`);
  }

  async function list(account: string) {
    const { results } = await db
      .prepare(`SELECT project, organization, revision, role
      FROM cloud_access JOIN cloud_project USING (project, organization)
      WHERE account = ? ORDER BY project`)
      .bind(account)
      .all<RegisteredProject & { role: ProjectRole }>();
    return results;
  }

  async function grant(input: {
    account: string;
    project: string;
    revision: number;
    member: string;
    role: ProjectRole | null;
  }) {
    const { account, project, revision, role } = input;
    const member = operatorSchema.parse(input.member);
    const [changed] = await db.batch<RegisteredProject>([
      db
        .prepare(`UPDATE cloud_project SET revision = revision + 1
        WHERE project = ?1 AND revision = ?2 AND EXISTS (
          SELECT 1 FROM cloud_access WHERE project = ?1 AND account = ?3 AND role = 'admin'
        ) RETURNING project, organization, revision`)
        .bind(project, revision, account),
      role === null
        ? db
            .prepare("DELETE FROM cloud_grant WHERE changes() = 1 AND project = ? AND account = ?")
            .bind(project, member)
        : db
            .prepare(`INSERT INTO cloud_grant (project, organization, account, role)
          SELECT project, organization, ?, ? FROM cloud_project WHERE changes() = 1 AND project = ?
          ON CONFLICT(project, account) DO UPDATE SET role = excluded.role`)
            .bind(member, role, project),
    ]);
    const row = changed?.results[0];
    if (row) return row;
    await authorize(db, { actor: { account }, project, scope: "manage" });
    throw conflict();
  }

  return {
    ...directory,
    ...credentials(db),
    create,
    list,
    authorize: (input: AccessRequest) => authorize(db, input),
    grant,
  };
}

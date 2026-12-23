import { artifactRefSchema, type ProjectChange, type ProjectRole } from "@repo/cloud-contract";
import { operatorSchema, projectSchema } from "@repo/domains";

import { credentials } from "./credentials.ts";
import {
  assignProject,
  authorize,
  changed,
  mayCreate,
  projectFields,
  projectRecord,
  revisionGuard,
  snapshotFields,
  snapshot,
  type AccessRequest,
  type Destination,
  type ProjectRow,
} from "./database.ts";
import { organizationDirectory } from "./organizations.ts";

export function createProjects(db: D1Database) {
  function create(input: Destination & { project: string; source?: string; drafts?: string }) {
    const { account, organization } = input;
    const write = db
      .prepare(`INSERT INTO cloud_project (project, organization, source, drafts)
      SELECT ?, ?, ?, ? WHERE ${mayCreate}
      ON CONFLICT DO NOTHING RETURNING ${projectFields}`)
      .bind(
        projectSchema.parse(input.project),
        organization,
        artifactRefSchema.optional().parse(input.source) ?? null,
        artifactRefSchema.optional().parse(input.drafts) ?? null,
        organization,
        account,
      );
    return assignProject(db, write, input);
  }

  async function list(account: string) {
    const result = await db
      .prepare(`SELECT ${projectFields}, role
      FROM cloud_access JOIN cloud_project USING (project, organization)
      WHERE account = ? ORDER BY project`)
      .bind(account)
      .all<ProjectRow & { role: ProjectRole }>();
    return result.results.map((row) => {
      const { project, organization, revision, published, preview } = projectRecord(row);
      return { project, organization, revision, published, preview, role: row.role };
    });
  }

  async function grant(
    input: Omit<ProjectChange, "actor"> & {
      account: string;
      member: string;
      role: ProjectRole | null;
    },
  ) {
    const { project, account, revision, role } = input;
    const member = operatorSchema.parse(input.member);
    const request = { project, actor: { account }, revision, scope: "manage" } as const;
    const guard = await revisionGuard(request, request.scope);
    const write = db
      .prepare(`UPDATE cloud_project SET revision = revision + 1
      WHERE ${guard.sql} RETURNING ${projectFields}`)
      .bind(...guard.args);
    const change =
      role === null
        ? db
            .prepare("DELETE FROM cloud_grant WHERE changes() = 1 AND project = ? AND account = ?")
            .bind(project, member)
        : db
            .prepare(`INSERT INTO cloud_grant (project, organization, account, role)
          SELECT project, organization, ?, ? FROM cloud_project WHERE changes() = 1 AND project = ?
          ON CONFLICT(project, account) DO UPDATE SET role = excluded.role`)
            .bind(member, role, project);
    return changed(db, request, write, change);
  }

  async function update(input: ProjectChange & { source: string }) {
    const guard = await revisionGuard(input, "source.write");
    const write = db
      .prepare(`UPDATE cloud_project SET source = ?, revision = revision + 1
      WHERE ${guard.sql} AND organization IS NOT NULL RETURNING ${projectFields}`)
      .bind(artifactRefSchema.parse(input.source), ...guard.args);
    return changed(db, { ...input, scope: "source.write" }, write);
  }

  async function markPublished(input: ProjectChange) {
    const guard = await revisionGuard(input, "publish");
    const write = db
      .prepare(`UPDATE cloud_project SET published = 1, revision = revision + 1
      WHERE ${guard.sql} RETURNING ${projectFields}`)
      .bind(...guard.args);
    return changed(db, { ...input, scope: "publish" }, write);
  }

  async function pendingCleanup() {
    const result = await db
      .prepare(`SELECT id, reason, ${snapshotFields}
      FROM cloud_cleanup ORDER BY id LIMIT 100`)
      .all<
        Omit<ProjectRow, "published"> & {
          id: number;
          reason: "claim" | "transfer" | "expire" | "stop";
        }
      >();
    return result.results.map(({ id, reason, ...row }) => ({ id, reason, ...snapshot(row) }));
  }

  async function completeCleanup(id: number) {
    await db.prepare("DELETE FROM cloud_cleanup WHERE id = ?").bind(id).run();
  }

  return {
    ...organizationDirectory(db),
    ...credentials(db),
    create,
    list,
    authorize: (input: AccessRequest) => authorize(db, input),
    grant,
    update,
    markPublished,
    pendingCleanup,
    completeCleanup,
  };
}

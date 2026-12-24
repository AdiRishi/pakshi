/** What is left of a project that somebody has deleted. */
export interface DeletedProject {
  readonly project: string;
  /** The account that asked for it, or `operator`. */
  readonly by: string;
  readonly finished: boolean;
}

export async function findDeleted(db: D1Database, project: string) {
  const row = await db
    .prepare(`SELECT deleted_by, erased_at FROM cloud_project
      WHERE project = ? AND deleted_at IS NOT NULL`)
    .bind(project)
    .first<{ deleted_by: string; erased_at: number | null }>();
  return row && { project, by: row.deleted_by, finished: row.erased_at !== null };
}

/**
 * Ends all access to a project. Its row stays, so nobody can have the name and the secrets that are
 * derived from it. Whoever deleted the project keeps their session, to ask how far it is.
 */
export async function closeProject(db: D1Database, project: string, by: string) {
  const access = [
    "staff_invitation",
    "staff_member",
    "cloud_invitation",
    "cloud_credential",
    "cloud_grant",
  ];
  await db.batch([
    db
      .prepare(`UPDATE cloud_project SET deleted_at = ?, deleted_by = ?
        WHERE project = ? AND deleted_at IS NULL`)
      .bind(Date.now(), by, project),
    ...access.map((table) => db.prepare(`DELETE FROM ${table} WHERE project = ?`).bind(project)),
    db
      .prepare(`DELETE FROM cloud_cli_session WHERE project = ?1
        AND account <> (SELECT deleted_by FROM cloud_project WHERE project = ?1)`)
      .bind(project),
  ]);
}

export async function finishDeletion(db: D1Database, project: string) {
  await db
    .prepare("UPDATE cloud_project SET erased_at = ? WHERE project = ? AND deleted_at IS NOT NULL")
    .bind(Date.now(), project)
    .run();
}

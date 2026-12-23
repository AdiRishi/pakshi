import type { ProjectChange } from "@repo/cloud-contract";
import { authorize, conflict, revisionGuard, snapshotFields } from "@repo/projects/database";

export function closePreviews(db: D1Database) {
  async function close(reason: "expire" | "stop", where: string, args: (string | number | null)[]) {
    // Both statements match the same generations inside one batch. Keep the ID reserved
    // after an anonymous project loses its last reference.
    const [queued] = await db.batch([
      db
        .prepare(`INSERT INTO cloud_cleanup (reason, ${snapshotFields})
        SELECT ?, project, organization, revision,
          CASE WHEN organization IS NULL THEN source END,
          CASE WHEN organization IS NULL THEN drafts END,
          preview_id, hostname, expires_at
        FROM cloud_project WHERE ${where}`)
        .bind(reason, ...args),
      db
        .prepare(`UPDATE cloud_project SET
        revision = revision + 1, preview_id = NULL, hostname = NULL, expires_at = NULL,
        author_hash = NULL, invitation_hash = NULL, session_hash = NULL,
        source = CASE WHEN organization IS NOT NULL THEN source END,
        drafts = CASE WHEN organization IS NOT NULL THEN drafts END
        WHERE ${where}`)
        .bind(...args),
    ]);
    return queued?.meta.changes ?? 0;
  }

  async function stop(input: ProjectChange) {
    const guard = await revisionGuard(input, "preview");
    if (!(await close("stop", `${guard.sql} AND expires_at > ?`, [...guard.args, Date.now()]))) {
      await authorize(db, { ...input, scope: "preview" });
      throw conflict();
    }
  }

  async function revoke({ project, previewId }: { project: string; previewId: string }) {
    return (await close("stop", "project = ? AND preview_id = ?", [project, previewId])) === 1;
  }

  function expire() {
    return close("expire", "expires_at <= ?", [Date.now()]);
  }

  return { stop, revoke, expire };
}

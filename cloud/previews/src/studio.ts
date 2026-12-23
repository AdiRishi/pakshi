import { artifactRefSchema, type ProjectChange } from "@repo/cloud-contract";
import {
  assignProject,
  changed,
  conflict,
  mayCreate,
  projectFields,
  projectRecord,
  RegistryError,
  revisionGuard,
  token,
  tokenHash,
  type Destination,
  type ProjectRow,
} from "@repo/projects/database";

export interface StudioSession {
  project: string;
  session: string;
}

const activeSession = "project = ? AND session_hash = ? AND expires_at > ?";

function denied() {
  return new RegistryError(403, "This preview grant is invalid or expired.");
}

export function studio(db: D1Database) {
  async function replaceInvitation({ project, author }: { project: string; author: string }) {
    const invitation = token();
    const result = await db
      .prepare(`UPDATE cloud_project SET invitation_hash = ?, session_hash = NULL
      WHERE project = ? AND author_hash = ? AND expires_at > ?`)
      .bind(await tokenHash(invitation), project, await tokenHash(author), Date.now())
      .run();
    if (!result.meta.changes) throw denied();
    return { invitation };
  }

  async function redeem({ project, invitation }: { project: string; invitation: string }) {
    const session = token();
    const row = await db
      .prepare(`UPDATE cloud_project SET invitation_hash = NULL, session_hash = ?
      WHERE project = ? AND invitation_hash = ? AND expires_at > ? RETURNING expires_at`)
      .bind(await tokenHash(session), project, await tokenHash(invitation), Date.now())
      .first<{ expires_at: number }>();
    if (!row) throw denied();
    return { session, expiresAt: row.expires_at };
  }

  async function authorizeStudio({ project, session }: StudioSession) {
    const row = await db
      .prepare(`SELECT ${projectFields} FROM cloud_project WHERE ${activeSession}`)
      .bind(project, await tokenHash(session), Date.now())
      .first<ProjectRow>();
    if (!row) throw denied();
    return projectRecord(row);
  }

  async function saveDrafts(
    input: (StudioSession | ProjectChange) & { revision: number; drafts: string },
  ) {
    const drafts = artifactRefSchema.parse(input.drafts);
    const save = "UPDATE cloud_project SET drafts = ?, revision = revision + 1";
    if ("session" in input) {
      const row = await db
        .prepare(`${save} WHERE ${activeSession} AND revision = ? RETURNING ${projectFields}`)
        .bind(drafts, input.project, await tokenHash(input.session), Date.now(), input.revision)
        .first<ProjectRow>();
      if (!row) {
        await authorizeStudio(input);
        throw conflict();
      }
      return projectRecord(row);
    }
    const guard = await revisionGuard(input, "staff");
    const write = db
      .prepare(`${save} WHERE ${guard.sql} AND expires_at > ? RETURNING ${projectFields}`)
      .bind(drafts, ...guard.args, Date.now());
    return changed(db, { ...input, scope: "staff" }, write);
  }

  async function claim(input: StudioSession & Destination & { revision: number }) {
    const { project, organization, account, session, revision } = input;
    const write = db
      .prepare(`UPDATE cloud_project SET organization = ?, revision = revision + 1,
        author_hash = NULL, invitation_hash = NULL, session_hash = NULL
      WHERE ${activeSession} AND organization IS NULL AND revision = ? AND ${mayCreate}
      RETURNING ${projectFields}`)
      .bind(
        organization,
        project,
        await tokenHash(session),
        Date.now(),
        revision,
        organization,
        account,
      );
    return assignProject(db, write, input);
  }

  return { replaceInvitation, redeem, authorizeStudio, saveDrafts, claim };
}

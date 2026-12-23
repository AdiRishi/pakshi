import type { ProjectActor, ProjectChange } from "@repo/cloud-contract";
import {
  assignProject,
  authorize,
  conflict,
  mayCreate,
  permission,
  projectFields,
  RegistryError,
  requireDestination,
  rolesFor,
  token,
  tokenHash,
  type Destination,
} from "@repo/projects/database";

interface Recipient extends Destination {
  token: string;
}

interface Offer {
  project: string;
  revision: number;
  organization: string;
  sender: string;
  expiresAt: number;
  hasSource: number;
  hasDrafts: number;
}

const currentOffer = `FROM cloud_transfer t
  JOIN cloud_project p USING (project, organization, revision)
  JOIN cloud_access a ON a.project = t.project AND a.account = t.sender
  WHERE t.token_hash = ? AND t.expires_at > ? AND p.published = 0
    AND a.role IN (SELECT value FROM json_each(?))
    AND t.organization <> ? AND ${mayCreate}`;

function selection(hash: string, { account, organization }: Destination) {
  return [
    hash,
    Date.now(),
    JSON.stringify(rolesFor("transfer")),
    organization,
    organization,
    account,
  ];
}

export function createTransfers(db: D1Database) {
  async function offer(input: ProjectChange & { expiresAt: number }) {
    const { actor, project, revision, expiresAt } = input;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      throw new RegistryError(400, "Choose a future transfer deadline.");
    }
    const access = { actor, project, scope: "transfer" } as const;
    const allowed = await permission(access);
    const id = crypto.randomUUID();
    const secret = token();
    const row = await db
      .prepare(`INSERT INTO cloud_transfer
        (id, project, revision, organization, sender, credential, token_hash, expires_at)
      SELECT ?, project, revision, organization, account, credential, ?,
        min(?, coalesce(credential_expiry, ?))
      FROM cloud_project, (${allowed.sql})
      WHERE project = ? AND revision = ? AND organization IS NOT NULL AND published = 0
      ON CONFLICT(project) DO UPDATE SET id = excluded.id, revision = excluded.revision,
        organization = excluded.organization, sender = excluded.sender, credential = excluded.credential,
        token_hash = excluded.token_hash, expires_at = excluded.expires_at
      RETURNING expires_at`)
      .bind(id, await tokenHash(secret), expiresAt, expiresAt, ...allowed.args, project, revision)
      .first<{ expires_at: number }>();
    if (!row) {
      await authorize(db, access);
      throw conflict();
    }
    return { id, token: secret, expiresAt: row.expires_at };
  }

  async function cancel(input: { actor: ProjectActor; project: string; id: string }) {
    const access = { ...input, scope: "transfer" } as const;
    const allowed = await permission(access);
    const result = await db
      .prepare(`DELETE FROM cloud_transfer
      WHERE project = ? AND id = ? AND EXISTS (${allowed.sql})`)
      .bind(input.project, input.id, ...allowed.args)
      .run();
    if (!result.meta.changes) {
      await authorize(db, access);
      throw conflict();
    }
  }

  async function inspect(input: Recipient) {
    const row = await db
      .prepare(`SELECT t.project, t.revision, t.organization, t.sender, t.expires_at AS expiresAt,
      p.source IS NOT NULL AS hasSource, p.drafts IS NOT NULL AS hasDrafts ${currentOffer}`)
      .bind(...selection(await tokenHash(input.token), input))
      .first<Offer>();
    if (!row) {
      await requireDestination(db, input);
      throw new RegistryError(409, "This transfer is invalid, expired, or no longer current.");
    }
    return { ...row, hasSource: row.hasSource === 1, hasDrafts: row.hasDrafts === 1 };
  }

  async function accept(input: Recipient & { keepDeveloper?: boolean }) {
    const { project, sender } = await inspect(input);
    const write = db
      .prepare(`UPDATE cloud_project SET organization = ?, revision = revision + 1,
        preview_id = NULL, hostname = NULL, expires_at = NULL
      WHERE project = ? AND project = (SELECT t.project ${currentOffer})
      RETURNING ${projectFields}`)
      .bind(input.organization, project, ...selection(await tokenHash(input.token), input));
    return assignProject(
      db,
      write,
      { ...input, project },
      input.keepDeveloper ? sender : undefined,
    );
  }

  return { offer, inspect, cancel, accept };
}

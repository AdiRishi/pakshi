import { artifactRefSchema, type ProjectChange } from "@repo/cloud-contract";
import { hostnameSchema, projectSchema } from "@repo/domains";
import {
  authorize,
  changed,
  conflict,
  missingScope,
  permission,
  projectFields,
  projectRecord,
  RegistryError,
  revisionGuard,
  token,
  tokenHash,
  type ProjectRow,
} from "@repo/projects/database";

import { closePreviews } from "./close.ts";
import { studio } from "./studio.ts";

interface PreviewAddress {
  hostname: string;
  expiresAt?: number;
}

const week = 7 * 24 * 60 * 60 * 1000;

function address(input: PreviewAddress) {
  const now = Date.now();
  const expiresAt = input.expiresAt ?? now + week;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    throw new RegistryError(400, "Choose a future preview expiry.");
  }
  return { hostname: hostnameSchema.parse(input.hostname), expiresAt };
}

const available = `NOT EXISTS (SELECT 1 FROM cloud_cleanup WHERE reason <> 'claim' AND hostname = ?)`;

export function createPreviews(db: D1Database) {
  async function createAnonymous(
    input: PreviewAddress & { project: string; source: string; drafts?: string },
  ) {
    const { hostname, expiresAt } = address(input);
    const author = token();
    const invitation = token();
    const row = await db
      .prepare(`INSERT INTO cloud_project
        (project, source, drafts, preview_id, hostname, expires_at, author_hash, invitation_hash)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${available}
      ON CONFLICT DO NOTHING RETURNING ${projectFields}`)
      .bind(
        projectSchema.parse(input.project),
        artifactRefSchema.parse(input.source),
        artifactRefSchema.optional().parse(input.drafts) ?? null,
        crypto.randomUUID(),
        hostname,
        expiresAt,
        await tokenHash(author),
        await tokenHash(invitation),
        hostname,
      )
      .first<ProjectRow>();
    if (!row) throw conflict();
    return { project: projectRecord(row), author, invitation };
  }

  async function start(input: ProjectChange & PreviewAddress) {
    const { hostname, expiresAt } = address(input);
    const guard = await revisionGuard(input, "preview");
    const write = db
      .prepare(`UPDATE cloud_project SET preview_id = ?, hostname = ?, expires_at = ?,
        revision = revision + 1
      WHERE ${guard.sql} AND organization IS NOT NULL AND preview_id IS NULL AND ${available}
        AND NOT EXISTS (SELECT 1 FROM cloud_project WHERE hostname = ?)
        AND NOT EXISTS (SELECT 1 FROM cloud_cleanup WHERE project = ? AND reason <> 'claim')
      RETURNING ${projectFields}`)
      .bind(
        crypto.randomUUID(),
        hostname,
        expiresAt,
        ...guard.args,
        hostname,
        hostname,
        input.project,
      );
    return changed(db, { ...input, scope: "preview" }, write);
  }

  async function renew(input: ProjectChange & { source: string; drafts: string | null }) {
    const guard = await revisionGuard(input, "preview");
    const source = artifactRefSchema.parse(input.source);
    const update = await permission({ ...input, scope: "source.write" });
    const row = await db
      .prepare(`UPDATE cloud_project SET source = ?, revision = revision + 1
      WHERE ${guard.sql} AND expires_at > ? AND drafts IS ?
        AND (source IS ? OR EXISTS (${update.sql}))
      RETURNING ${projectFields}`)
      .bind(source, ...guard.args, Date.now(), input.drafts, source, ...update.args)
      .first<ProjectRow>();
    if (row) return projectRecord(row);
    const { project, scopes } = await authorize(db, { ...input, scope: "preview" });
    if (project.preview && project.preview.expiresAt <= Date.now()) {
      throw new RegistryError(410, "This preview has expired.");
    }
    if (source !== project.source && !scopes.includes("source.write")) {
      throw missingScope("source.write", input.project);
    }
    throw conflict();
  }

  return { createAnonymous, start, renew, ...studio(db), ...closePreviews(db) };
}

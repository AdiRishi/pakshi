import {
  credentialScopeSchema,
  type CredentialScope,
  type ProjectRole,
} from "@repo/cloud-contract";

import { RegistryError, roleScopes, token, tokenHash } from "./database.ts";

const longestLifetime = 365 * 24 * 60 * 60_000;

export interface CredentialRequest {
  account: string;
  project: string;
}

export function credentials(db: D1Database) {
  async function credentialScopes(credential: string) {
    const row = await db
      .prepare(`SELECT project, organization, scopes, role, expires_at FROM cloud_credential
        JOIN cloud_access USING (project, organization, account)
        WHERE token_hash = ? AND expires_at > ?`)
      .bind(await tokenHash(credential), Date.now())
      .first<{
        project: string;
        organization: string;
        role: ProjectRole;
        scopes: string;
        expires_at: number;
      }>();
    if (!row) return null;
    const { project, organization, role } = row;
    const scopes = credentialScopeSchema
      .array()
      .parse(JSON.parse(row.scopes))
      .filter((scope) => roleScopes[role].includes(scope));
    return { project, organization, scopes, expiresAt: row.expires_at };
  }

  async function issueCredential(
    input: CredentialRequest & { scopes: readonly CredentialScope[]; expiresAt: number },
  ) {
    const { account, project, expiresAt } = input;
    const scopes = credentialScopeSchema.array().min(1).parse(input.scopes);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      throw new RegistryError(400, "Choose a future credential expiry.");
    }
    if (expiresAt > Date.now() + longestLifetime)
      throw new RegistryError(400, "A credential can last for a year at most.");
    const id = crypto.randomUUID();
    const credential = token();
    const result = await db
      .prepare(`INSERT INTO cloud_credential
      (id, project, organization, account, token_hash, scopes, expires_at)
      SELECT ?, project, organization, account, ?, ?3, ?
      FROM cloud_access WHERE project = ? AND account = ? AND NOT EXISTS (
        SELECT value FROM json_each(?3)
        EXCEPT SELECT value FROM json_each(?, '$.' || role)
      )`)
      .bind(
        id,
        await tokenHash(credential),
        JSON.stringify(scopes),
        expiresAt,
        project,
        account,
        JSON.stringify(roleScopes),
      )
      .run();
    if (!result.meta.changes) {
      throw new RegistryError(403, `Missing permission for ${scopes.join(", ")} on ${project}.`);
    }
    return { id, credential, expiresAt, scopes };
  }

  async function revokeCredential({ account, project, id }: CredentialRequest & { id: string }) {
    const result = await db
      .prepare(`DELETE FROM cloud_credential
      WHERE id = ? AND project = ? AND (account = ? OR EXISTS (
        SELECT 1 FROM cloud_access WHERE project = ? AND account = ? AND role = 'admin'
      ))`)
      .bind(id, project, account, project, account)
      .run();
    if (!result.meta.changes)
      throw new RegistryError(403, `Cannot revoke this credential for ${project}.`);
  }

  return { issueCredential, credentialScopes, revokeCredential };
}

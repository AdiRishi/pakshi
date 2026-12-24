import {
  cliTokenSchema,
  credentialScopeSchema,
  type LoginApproval,
  type ProjectRole,
  type SessionScope,
} from "@repo/cloud-contract";
import { createProjects, RegistryError } from "@repo/projects";
import { roleScopes, token, tokenHash } from "@repo/projects/database";
import { directory, type SiteAccess } from "@repo/staff-directory";

import { cliAccount, CloudError, type requireAccount } from "./access.ts";

const loginLifetime = 10 * 60_000;
const sessionLifetime = 7 * 24 * 60 * 60_000;

export async function startLogin(db: D1Database, readOnly: boolean, project?: string) {
  const secret = "pk_cli_" + token();
  const digits = crypto.getRandomValues(new Uint8Array(6)).toHex().toUpperCase();
  const code = digits.slice(0, 6) + "-" + digits.slice(6);
  const now = Date.now();
  const expiresAt = now + loginLifetime;
  const results = await db.batch([
    db.prepare("DELETE FROM cloud_login WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM cloud_cli_session WHERE expires_at <= ?").bind(now),
    db
      .prepare(`INSERT INTO cloud_login SELECT ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM cloud_login) < 1000`)
      .bind(await tokenHash(secret), await tokenHash(code), project ?? null, readOnly, expiresAt),
  ]);
  if (!results[2]?.meta.changes)
    throw new CloudError(429, "Too many pending logins. Try again later.");
  return { token: secret, code, expiresAt };
}

export async function organizations(db: D1Database, account: string) {
  const projects = createProjects(db);
  const [memberships, personal] = await Promise.all([
    projects.organizations(account),
    db
      .prepare("SELECT organization FROM cloud_personal WHERE account = ?")
      .bind(account)
      .first<string>("organization"),
  ]);
  return memberships.map((membership) => ({
    ...membership,
    personal: membership.organization === personal,
  }));
}

function allowed(role: ProjectRole, owner: boolean, readOnly: boolean, staff: boolean) {
  const scopes: SessionScope[] = roleScopes[role].filter(
    (scope) => scope === "source.read" || (!readOnly && (scope !== "staff" || staff)),
  );
  if (!readOnly) {
    if (scopes.some((scope) => credentialScopeSchema.safeParse(scope).success))
      scopes.push("credentials.manage");
    if (owner) scopes.push("organizations.manage");
  }
  return scopes;
}

/** Reads what a site's modules declare. The project's name starts with its environment. */
export type ReadSiteAccess = (project: string) => Promise<SiteAccess>;

async function staffGrants(
  db: D1Database,
  project: string,
  account: string,
  readSite?: ReadSiteAccess,
) {
  const members = await Promise.all(
    ["production", "preview"].map(async (environment) => {
      const name = environment + ":" + project;
      const member = await directory(db, name).session(account);
      // Only an owner holds permissions that are not in the staff database.
      if (!member?.owner || !readSite) return member;
      const site = await readSite(name).catch((cause: Error) => {
        console.error(cause.message);
        throw new CloudError(503, `${project} did not say which permissions it has. Try again.`);
      });
      return directory(db, name, site).session(account);
    }),
  );
  return members.flatMap((member) =>
    member ? [{ id: member.id, project: member.project, permissions: member.permissions }] : [],
  );
}

export async function reviewLogin(db: D1Database, account: string, code: string) {
  const request = await db
    .prepare(`SELECT project, read_only FROM cloud_login
      WHERE code_hash = ? AND expires_at > ?`)
    .bind(await tokenHash(code), Date.now())
    .first<{ project: string | null; read_only: number }>();
  if (!request)
    throw new CloudError(410, "This code is invalid or expired. Run pakshi login again.");
  const readOnly = Boolean(request.read_only);
  const [memberships, visible, staff] = await Promise.all([
    organizations(db, account),
    createProjects(db).list(account),
    db
      .prepare("SELECT project FROM staff_member WHERE user_id = ?")
      .bind(account)
      .all<{ project: string }>(),
  ]);
  const environments = new Set(staff.results.map((member) => member.project));
  const projects = visible.filter(({ project }) => !request.project || request.project === project);
  if (request.project && !projects.length) {
    throw new CloudError(403, `Missing project access for ${request.project}.`);
  }
  const choices = projects.map(({ project, organization, role }) => {
    const owner = memberships.some(
      (entry) => entry.organization === organization && entry.role === "owner",
    );
    const hasStaff =
      environments.has("production:" + project) || environments.has("preview:" + project);
    return {
      project,
      organization,
      role,
      scopes: allowed(role, owner, readOnly, hasStaff),
    };
  });
  const destinations =
    request.project || readOnly
      ? []
      : memberships.map((entry) => {
          const scopes = allowed("admin", entry.role === "owner", false, false);
          scopes.unshift("projects.create");
          return { ...entry, scopes };
        });
  return { readOnly, choices, destinations };
}

export async function approveLogin(
  db: D1Database,
  account: string,
  input: LoginApproval,
  readSite: ReadSiteAccess,
) {
  const { code, project, organization, scopes } = input;
  const { choices, destinations } = await reviewLogin(db, account, code);
  const choice = project
    ? choices.find((entry) => entry.project === project && entry.organization === organization)
    : destinations.find((entry) => entry.organization === organization);
  if (!choice && (project || organization || scopes.length)) {
    throw new CloudError(403, "Choose an available project or organization.");
  }
  for (const scope of scopes) {
    if (!choice?.scopes.includes(scope)) {
      throw new CloudError(403, `Missing ${scope} permission for ${project ?? organization}.`);
    }
  }
  if (
    !project &&
    !scopes.includes("projects.create") &&
    scopes.some((scope) => scope !== "organizations.manage")
  ) {
    throw new CloudError(403, `Missing projects.create permission for ${organization}.`);
  }
  const staff =
    project && scopes.includes("staff") ? await staffGrants(db, project, account, readSite) : [];
  if (scopes.includes("staff") && !staff.length)
    throw new CloudError(403, `Missing environment staff permissions for ${project}.`);
  const digest = await tokenHash(code);
  const now = Date.now();
  const [approved] = await db.batch([
    db
      .prepare(`INSERT INTO cloud_cli_session (token_hash, account, organization, project, scopes, staff, expires_at)
      SELECT token_hash, ?, ?, ?, ?, ?, ? FROM cloud_login WHERE code_hash = ? AND expires_at > ?
      AND (project IS NULL OR project = ?)`)
      .bind(
        account,
        organization,
        project,
        JSON.stringify([...new Set(scopes)]),
        JSON.stringify(staff),
        now + sessionLifetime,
        digest,
        now,
        project,
      ),
    db.prepare("DELETE FROM cloud_login WHERE code_hash = ? AND changes() = 1").bind(digest),
  ]);
  if (!approved?.meta.changes)
    throw new CloudError(410, "This code expired or was already approved.");
}

export async function sessionScopes(db: D1Database, secret: string) {
  const projects = createProjects(db);
  if (!cliTokenSchema.safeParse(secret).success) {
    const access = await projects.credentialScopes(secret);
    if (!access) throw new CloudError(401, "Invalid or expired credential.");
    return access;
  }
  const pending = await db
    .prepare("SELECT 1 FROM cloud_login WHERE token_hash = ? AND expires_at > ?")
    .bind(await tokenHash(secret), Date.now())
    .first();
  if (pending) return null;
  const session = await cliAccount(db, secret);
  const { project, organization, expiresAt, account } = session;
  const owner = (await projects.organizations(account)).some(
    (entry) => entry.organization === organization && entry.role === "owner",
  );
  const access = project
    ? (await projects.list(account)).find((entry) => entry.project === project)
    : null;
  const staff =
    project && session.scopes.includes("staff") ? await staffGrants(db, project, account) : [];
  const hasStaff = staff.some((member) => session.staff.some((grant) => grant.id === member.id));
  const permitted: SessionScope[] = access
    ? allowed(access.role, owner, false, hasStaff)
    : owner
      ? ["organizations.manage"]
      : [];
  if (!project && session.scopes.includes("projects.create")) permitted.push("projects.create");
  const scopes = session.scopes.filter((scope) => permitted.includes(scope));
  return { project, organization, expiresAt, scopes };
}

export async function revokeLogin(db: D1Database, secret: string) {
  if (!cliTokenSchema.safeParse(secret).success)
    throw new CloudError(401, "Expected a CLI session.");
  const digest = await tokenHash(secret);
  await db.batch([
    db.prepare("DELETE FROM cloud_login WHERE token_hash = ?").bind(digest),
    db.prepare("DELETE FROM cloud_cli_session WHERE token_hash = ?").bind(digest),
  ]);
}

export async function createAccountProject(
  db: D1Database,
  session: Awaited<ReturnType<typeof requireAccount>>,
  input: { project: string; organization: string },
) {
  const projects = createProjects(db);
  const destination = { ...input, account: session.account };
  if (session.kind === "browser") return projects.create(destination);
  const reserved = await db
    .prepare(`UPDATE cloud_cli_session SET scopes = '[]'
    WHERE token_hash = ? AND project IS NULL AND organization = ? AND expires_at > ?
      AND 'projects.create' IN (SELECT value FROM json_each(scopes))`)
    .bind(session.hash, input.organization, Date.now())
    .run();
  if (!reserved.meta.changes)
    throw new CloudError(
      409,
      "This project approval is no longer available. Check pakshi projects list.",
    );
  let project;
  try {
    project = await projects.create(destination);
  } catch (error) {
    // A transport error can arrive after the registry committed the project.
    if (error instanceof RegistryError) {
      await db
        .prepare("UPDATE cloud_cli_session SET scopes = ? WHERE token_hash = ? AND project IS NULL")
        .bind(JSON.stringify(session.scopes), session.hash)
        .run();
    }
    throw error;
  }
  await linkCreatedProject(db, session, project.project);
  return project;
}

export async function linkCreatedProject(
  db: D1Database,
  session: Awaited<ReturnType<typeof cliAccount>>,
  project: string,
) {
  await db
    .prepare(`UPDATE cloud_cli_session SET project = ?, scopes = ?
      WHERE token_hash = ? AND project IS NULL AND EXISTS (
        SELECT 1 FROM cloud_access a WHERE a.organization = cloud_cli_session.organization
          AND a.account = cloud_cli_session.account AND a.project = ? AND a.role = 'admin'
      )`)
    .bind(
      project,
      JSON.stringify(session.scopes.filter((scope) => scope !== "projects.create")),
      session.hash,
      project,
    )
    .run();
}

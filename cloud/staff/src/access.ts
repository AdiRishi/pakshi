import {
  cliTokenSchema,
  sessionScopeSchema,
  type ProjectActor,
  type ProjectRole,
  type ProjectScope,
  type SessionScope,
} from "@repo/cloud-contract";
import { createProjects, RegistryError } from "@repo/projects";
import { missingScope, roleScopes, tokenHash } from "@repo/projects/database";
import { makeSignIn } from "@repo/sign-in";
import { directory, sameOrigin } from "@repo/staff-directory";
import { z } from "zod";

export interface CloudBindings {
  STAFF_DB: D1Database;
  STAFF_SECRET: string;
  STAFF_ORIGIN: string;
}

export class CloudError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function cloudError(error: Error) {
  if (error instanceof RegistryError || error instanceof CloudError) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (error.status === 401) headers.set("WWW-Authenticate", "Bearer");
    return new Response(error.message, { status: error.status, headers });
  }
  throw error;
}

export function bearer(request: Request, env: CloudBindings) {
  const { headers } = request;
  if (new URL(request.url).origin !== env.STAFF_ORIGIN) {
    throw new CloudError(403, "Use the Cloud control origin.");
  }
  const authorization = headers.get("Authorization");
  if (authorization === null) {
    if (!sameOrigin(request, env.STAFF_ORIGIN)) throw new CloudError(403, "Invalid origin.");
    return null;
  }
  const credential = /^Bearer (\S+)$/iu.exec(authorization)?.[1];
  if (
    !credential ||
    headers.has("Origin") ||
    headers.has("Sec-Fetch-Site") ||
    headers.has("Cookie")
  ) {
    throw new CloudError(401, "Use a CLI credential without browser cookies.");
  }
  return credential;
}

export function accountDirectory(env: CloudBindings) {
  return {
    db: env.STAFF_DB,
    origin: env.STAFF_ORIGIN,
    secret: z.string().min(32).parse(env.STAFF_SECRET),
  };
}

export function identity(env: CloudBindings): ReturnType<typeof makeSignIn> {
  return makeSignIn(accountDirectory(env));
}

/** The Studio permissions that somebody approved for a CLI session. */
const approvedStaff = z.object({ id: z.string(), permissions: z.array(z.string()) }).nullable();

interface SessionRow {
  account: string;
  project: string | null;
  organization: string | null;
  scopes: string;
  staff: string;
  expires_at: number;
}

export async function cliAccount(db: D1Database, token: string) {
  if (!cliTokenSchema.safeParse(token).success)
    throw new CloudError(401, "Sign in with pakshi login.");
  const hash = await tokenHash(token);
  const row = await db
    .prepare(`SELECT account, project, organization, scopes, staff, expires_at
    FROM cloud_cli_session WHERE token_hash = ? AND expires_at > ?`)
    .bind(hash, Date.now())
    .first<SessionRow>();
  if (!row) throw new CloudError(401, "Sign in with pakshi login.");
  return {
    kind: "cli" as const,
    account: row.account,
    project: row.project,
    organization: row.organization,
    scopes: sessionScopeSchema.array().parse(JSON.parse(row.scopes)),
    staff: approvedStaff.parse(JSON.parse(row.staff)),
    expiresAt: row.expires_at,
    hash,
  };
}

export async function browserAccount(request: Request, env: CloudBindings) {
  const user = await identity(env).getSession(request.headers);
  if (!user) throw new CloudError(401, "Sign in to Pakshi Cloud.");
  return { kind: "browser" as const, account: user.id, email: user.email, name: user.name };
}

export async function requireAccount(
  request: Request,
  env: CloudBindings,
  scope?: Exclude<SessionScope, ProjectScope>,
  organization?: string,
) {
  const token = bearer(request, env);
  const session = token
    ? await cliAccount(env.STAFF_DB, token)
    : await browserAccount(request, env);
  if (
    session.kind === "cli" &&
    scope &&
    (!session.scopes.includes(scope) || (organization && session.organization !== organization))
  ) {
    throw new CloudError(
      403,
      `Missing ${scope} permission for ${organization ?? session.project ?? "this account"}.`,
    );
  }
  const target = organization ?? (session.kind === "cli" ? session.organization : null);
  if (target && (scope === "organizations.manage" || scope === "projects.create")) {
    const memberships = await createProjects(env.STAFF_DB).organizations(session.account);
    const membership = memberships.find((entry) => entry.organization === target);
    if (!membership || (scope === "organizations.manage" && membership.role !== "owner"))
      throw new CloudError(403, `Missing ${scope} permission for ${target}.`);
  }
  return session;
}

export async function authorizeProject(
  request: Request,
  env: CloudBindings,
  project: string,
  scope: ProjectScope,
) {
  const credential = bearer(request, env);
  const projects = createProjects(env.STAFF_DB);
  if (credential && !cliTokenSchema.safeParse(credential).success) {
    const actor = { credential };
    return { actor, ...(await projects.authorize({ actor, project, scope })) };
  }
  const session = credential
    ? await cliAccount(env.STAFF_DB, credential)
    : await browserAccount(request, env);
  return accountAccess(env.STAFF_DB, session, project, scope);
}

async function accountAccess(
  db: D1Database,
  session: Awaited<ReturnType<typeof requireAccount>>,
  project: string,
  scope: ProjectScope,
) {
  if (session.kind === "cli" && (session.project !== project || !session.scopes.includes(scope))) {
    throw missingScope(scope, project);
  }
  const actor: ProjectActor = { account: session.account };
  const access = await createProjects(db).authorize({ actor, project, scope });
  if (session.kind === "browser") return { actor, ...access };
  if (access.project.organization !== session.organization) throw missingScope(scope, project);
  const scopes = access.scopes.filter((value) => session.scopes.includes(value));
  return { actor, ...access, scopes };
}

/** Whether an account's role lets it into the Studio. A Studio invitation gives a role itself. */
export async function staffAccess(
  db: D1Database,
  project: string,
  account: string,
  joining = false,
) {
  const role = await db
    .prepare("SELECT role FROM cloud_access WHERE project = ? AND account = ?")
    .bind(project, account)
    .first<ProjectRole>("role");
  return role === null ? joining : roleScopes[role].includes("staff");
}

export async function cliStaff(request: Request, env: CloudBindings, project: string) {
  const session = await requireAccount(request, env);
  if (session.kind !== "cli") throw new CloudError(401, "Use a CLI session.");
  await accountAccess(env.STAFF_DB, session, project, "staff");
  const member = await directory(env.STAFF_DB, project).session(session.account);
  const approved = session.staff;
  if (!member || approved?.id !== member.id) throw missingScope("staff", project);
  return {
    id: member.id,
    email: member.email,
    // The approved permissions decide, so an owner's session gains none by itself.
    owner: false,
    permissions: approved.permissions.filter(
      (permission) => member.owner || member.permissions.includes(permission),
    ),
  };
}

import {
  accountEmailSchema,
  loginApprovalSchema,
  loginRequestSchema,
  organizationMemberSchema,
  pairingCodeSchema,
  projectMemberSchema,
} from "@repo/cloud-contract";
import { tokenHash } from "@repo/projects/database";
import { checkPassword } from "@repo/staff-directory";
import { z } from "zod";

import { bearer, browserAccount, CloudError, identity, type CloudBindings } from "./access.ts";
import { acceptInvitation, inviteAccount, readInvitation } from "./invitations.ts";
import {
  approveLogin,
  reviewLogin,
  revokeLogin,
  sessionScopes,
  startLogin,
  type ReadSiteAccess,
} from "./login.ts";
import { issuePasswordReset, resetPassword } from "./password.ts";

const invitation = z.strictObject({ email: accountEmailSchema });
const password = z.string().min(12).max(128);
const link = z.strictObject({ token: z.string().regex(/^[0-9a-f]{64}$/u) });
const accept = link.extend({
  // Somebody who has an account gives no name, and no password while signed in to it.
  name: z.string().trim().max(128).default(""),
  password: password.optional(),
});
const credentials = invitation.extend({ password });
const reset = credentials.extend({ token: z.string().min(1).max(128) });
const pairing = z.strictObject({ code: pairingCodeSchema });

export async function cloudInput<S extends z.ZodType>(request: Request, schema: S) {
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    throw new CloudError(415, "Send a JSON request.");
  }
  const result = schema.safeParse(await request.json().catch(() => null));
  if (!result.success) throw new CloudError(400, "Invalid request. Check the supplied values.");
  return result.data;
}

/**
 * Finds somebody whose access an owner or admin may change by address. Cloud doesn't check email
 * addresses, so a guest of one project is nobody to the rest of the organization.
 */
export async function findMember(
  db: D1Database,
  email: string,
  { organization, project }: { organization: string; project?: string },
) {
  return db
    .prepare(`SELECT id FROM staff_user WHERE email = ?1 AND (
      EXISTS (SELECT 1 FROM cloud_member
        WHERE organization = ?2 AND account = id AND role <> 'guest')
      OR EXISTS (SELECT 1 FROM cloud_access WHERE project = ?3 AND account = id))`)
    .bind(email, organization, project ?? null)
    .first<string>("id");
}

async function signIn(request: Request, env: CloudBindings) {
  const input = await cloudInput(request, credentials);
  const login = await checkPassword(env.STAFF_DB, env.STAFF_SECRET, input.email, () =>
    identity(env).signIn(input),
  );
  if (login instanceof Response) return login;
  const { email, name } = login.user;
  return Response.json({ email, name }, { headers: login.headers });
}

async function join(request: Request, env: CloudBindings) {
  const db = env.STAFF_DB;
  const { token, name, password } = await cloudInput(request, accept);
  const { email } = await readInvitation(db, token);
  const auth = identity(env);
  const current = await auth.getSession(request.headers);
  if (current?.email === email) {
    await acceptInvitation(db, token, current.id);
    return Response.json({ email, name: current.name });
  }
  if (!password) throw new CloudError(401, `Sign in as ${email}.`);
  const login = await checkPassword(db, env.STAFF_SECRET, email, () =>
    auth.accept({ email, name, password }),
  );
  if (login instanceof Response) return login;
  await acceptInvitation(db, token, login.user.id);
  return Response.json({ email, name: login.user.name }, { headers: login.headers });
}

export async function accountAuth(
  request: Request,
  env: CloudBindings,
  operator: boolean,
  readSite: ReadSiteAccess,
) {
  const { method, headers } = request;
  const { pathname, origin } = new URL(request.url);
  const db = env.STAFF_DB;
  if (origin !== env.STAFF_ORIGIN) throw new CloudError(403, "Use the Cloud control origin.");
  if (pathname === "/cloud/auth/device" && method === "POST") {
    if (["Authorization", "Origin", "Sec-Fetch-Site", "Cookie"].some((name) => headers.has(name))) {
      throw new CloudError(403, "Start sign-in from the CLI.");
    }
    const { project, readOnly } = await cloudInput(request, loginRequestSchema);
    return Response.json(await startLogin(db, readOnly, project));
  }
  const secret = bearer(request, env);
  if (pathname === "/cloud/auth/invitations" && method === "POST") {
    if (!operator) throw new CloudError(403, "Only the operator of Pakshi Cloud can do this.");
    const { email } = await cloudInput(request, invitation);
    return Response.json(await inviteAccount(db, email));
  }
  if (pathname === "/cloud/auth/password-resets" && method === "POST") {
    if (!operator) throw new CloudError(403, "Only the operator of Pakshi Cloud can do this.");
    const { email } = await cloudInput(request, invitation);
    return Response.json(await issuePasswordReset(env, email));
  }
  if (pathname === "/cloud/auth/session" && method === "DELETE") {
    if (secret) {
      await revokeLogin(db, secret);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 204, headers: await identity(env).signOut(headers) });
  }
  if (pathname === "/cloud/auth/scopes" && method === "GET") {
    if (!secret) throw new CloudError(401, "Use a CLI session.");
    const scopes = await sessionScopes(db, secret);
    return scopes ? Response.json(scopes) : new Response(null, { status: 202 });
  }
  if (secret) throw new CloudError(401, "Use a browser session.");
  if (pathname === "/cloud/auth/session" && method === "POST") return signIn(request, env);
  if (pathname === "/cloud/auth/accept" && method === "POST") return join(request, env);
  if (pathname === "/cloud/auth/password" && method === "PUT") {
    await resetPassword(env, await cloudInput(request, reset));
    return new Response(null, { status: 204 });
  }
  if (pathname === "/cloud/auth/invitation" && method === "POST") {
    const { token } = await cloudInput(request, link);
    return Response.json(await readInvitation(db, token));
  }
  const { account, email, name } = await browserAccount(request, env);
  if (pathname === "/cloud/auth/session" && method === "GET") return Response.json({ email, name });
  if (pathname === "/cloud/auth/review" && method === "POST") {
    const { code } = await cloudInput(request, pairing);
    return Response.json(await reviewLogin(db, account, code));
  }
  if (pathname === "/cloud/auth/approve" && method === "POST") {
    await approveLogin(db, account, await cloudInput(request, loginApprovalSchema), readSite);
    return new Response(null, { status: 204 });
  }
  if (pathname === "/cloud/auth/deny" && method === "POST") {
    const { code } = await cloudInput(request, pairing);
    await db
      .prepare("DELETE FROM cloud_login WHERE code_hash = ?")
      .bind(await tokenHash(code))
      .run();
    return new Response(null, { status: 204 });
  }
  return new Response("Not found", { status: 404 });
}

export async function organizationMembers(db: D1Database, organization: string) {
  const result = await db
    .prepare(`SELECT u.email, m.role FROM cloud_member m JOIN staff_user u ON u.id = m.account
    WHERE m.organization = ? AND m.role <> 'guest' ORDER BY u.email`)
    .bind(organization)
    .all();
  return organizationMemberSchema.array().parse(result.results);
}

export async function projectMembers(db: D1Database, project: string) {
  const result = await db
    .prepare(`SELECT u.email, a.role, nullif(m.role, 'guest') AS organizationRole
    FROM cloud_access a JOIN cloud_member m USING (organization, account)
    JOIN staff_user u ON u.id = a.account WHERE a.project = ? ORDER BY u.email`)
    .bind(project)
    .all();
  return projectMemberSchema.array().parse(result.results);
}

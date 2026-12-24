import {
  accountEmailSchema,
  loginApprovalSchema,
  loginRequestSchema,
  organizationMemberSchema,
  pairingCodeSchema,
  projectMemberSchema,
} from "@repo/cloud-contract";
import { token, tokenHash } from "@repo/projects/database";
import { checkPassword } from "@repo/staff-directory";
import { z } from "zod";

import { bearer, browserAccount, CloudError, identity, type CloudBindings } from "./access.ts";
import {
  approveLogin,
  reviewLogin,
  revokeLogin,
  sessionScopes,
  startLogin,
  type ReadSiteAccess,
} from "./login.ts";
import { initializeCloud } from "./schema.ts";

const invitation = z.strictObject({ email: accountEmailSchema });
const password = z.string().min(12).max(128);
const accept = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{64}$/u),
  name: z.string().trim().min(1).max(128),
  password,
});
const credentials = invitation.extend({ password });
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

export async function findAccount(db: D1Database, email: string) {
  const account = await db
    .prepare("SELECT id FROM staff_user WHERE email = ?")
    .bind(email)
    .first<string>("id");
  if (!account) throw new CloudError(404, "Invite this person to Pakshi Cloud first.");
  return account;
}

async function invite(db: D1Database, email: string) {
  const secret = token();
  const expiresAt = Date.now() + 48 * 60 * 60_000;
  const result = await db
    .prepare(`INSERT INTO cloud_invitation (email, token_hash, expires_at)
      SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM staff_user WHERE email = ?1)
      ON CONFLICT(email) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at`)
    .bind(email, await tokenHash(secret), expiresAt)
    .run();
  if (!result.meta.changes) throw new CloudError(409, "This person already has a Cloud account.");
  return Response.json({ token: secret, expiresAt });
}

async function signIn(request: Request, env: CloudBindings, joining: boolean) {
  const db = env.STAFF_DB;
  const auth = identity(env);
  const input = joining
    ? await cloudInput(request, accept)
    : await cloudInput(request, credentials);
  const email =
    "token" in input
      ? await db
          .prepare(
            `DELETE FROM cloud_invitation WHERE token_hash = ? AND expires_at > ? RETURNING email`,
          )
          .bind(await tokenHash(input.token), Date.now())
          .first<string>("email")
      : input.email;
  if (!email) throw new CloudError(410, "This invitation is invalid or expired.");
  const login = await checkPassword(db, env.STAFF_SECRET, email, () =>
    "name" in input ? auth.accept({ ...input, email }) : auth.signIn(input),
  );
  if (login instanceof Response) return login;
  const { name } = login.user;
  return Response.json({ email, name }, { headers: login.headers });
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
  if (pathname === "/cloud/auth/bootstrap" && method === "POST") {
    if (!operator || !secret) throw new CloudError(403, "Operator and host approval required.");
    const { email } = await cloudInput(request, invitation);
    await initializeCloud(db);
    return invite(db, email);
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
  if (pathname === "/cloud/auth/session" && method === "POST") return signIn(request, env, false);
  if (pathname === "/cloud/auth/accept" && method === "POST") return signIn(request, env, true);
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

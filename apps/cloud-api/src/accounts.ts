import {
  credentialInputSchema,
  grantInputSchema,
  membershipInputSchema,
  projectInputSchema,
  type ControlConfig,
  type RegisteredProject,
} from "@repo/cloud-contract";
import {
  accountAuth,
  authorizeProject,
  cloudInput,
  CloudError,
  findAccount,
  linkCreatedProject,
  organizationMembers,
  organizations,
  projectMembers,
  requireAccount,
  type CloudBindings,
} from "@repo/cloud-staff";
import { operatorSchema, projectSchema } from "@repo/domains";
import { createProjects } from "@repo/projects";
import { z } from "zod";

import { loginPage } from "./login.ts";

function projectInfo({ project, organization, published, revision, preview }: RegisteredProject) {
  return Response.json({ project, organization, published, revision, preview });
}

const organizationInput = z.strictObject({ organization: projectSchema });

export async function accounts(
  request: Request,
  env: CloudBindings,
  config: ControlConfig,
  operator: boolean,
) {
  const { pathname, origin } = new URL(request.url);
  const { method } = request;
  if (origin !== env.STAFF_ORIGIN) throw new CloudError(403, "Use the Cloud control origin.");
  if (pathname === "/cloud/login" && method === "GET") return loginPage();
  if (pathname.startsWith("/cloud/auth/")) return accountAuth(request, env, operator);

  const db = env.STAFF_DB;
  const projects = createProjects(db);
  if (pathname === "/cloud/organizations") {
    if (method === "GET") {
      const { account } = await requireAccount(request, env);
      return Response.json(await organizations(db, account));
    }
    if (method === "POST") {
      const { account } = await requireAccount(request, env, "organizations.manage");
      const { organization } = await cloudInput(request, organizationInput);
      return Response.json(await projects.createOrganization({ account, organization }));
    }
  }
  if (pathname === "/cloud/projects") {
    if (method === "GET") {
      const { account } = await requireAccount(request, env);
      return Response.json(await projects.list(account));
    }
    if (method === "POST") {
      const input = await cloudInput(request, projectInputSchema);
      const session = await requireAccount(request, env, "projects.create", input.organization);
      if (config.projects.some((item) => item.project === input.project))
        throw new CloudError(409, "This project ID is reserved by the host.");
      const project = await projects.create({ account: session.account, ...input });
      if (session.kind === "cli") await linkCreatedProject(db, session, project.project);
      return projectInfo(project);
    }
  }

  const [, , resource, key, action, id, extra] = pathname.split("/");
  if (!key || extra !== undefined) return;
  if (
    resource === "organizations" &&
    action === "members" &&
    !id &&
    (method === "GET" || method === "PUT")
  ) {
    const organization = operatorSchema.safeParse(key);
    if (!organization.success) throw new CloudError(400, "Invalid organization.");
    const { account } = await requireAccount(request, env, "organizations.manage", key);
    if (method === "GET") return Response.json(await organizationMembers(db, key));
    const { role, email } = await cloudInput(request, membershipInputSchema);
    const member = await findAccount(db, email);
    await projects.setMember({ account, organization: key, member, role });
    return new Response(null, { status: 204 });
  }
  if (resource !== "projects") return;
  const project = projectSchema.safeParse(key);
  if (!project.success) throw new CloudError(400, "Invalid project.");
  if (action === "grants" && !id && (method === "GET" || method === "PUT")) {
    const { actor } = await authorizeProject(request, env, key, "manage");
    if (!("account" in actor)) throw new CloudError(403, "Use a project admin account.");
    if (method === "GET") return Response.json(await projectMembers(db, key));
    const { role, email, revision } = await cloudInput(request, grantInputSchema);
    const member = await findAccount(db, email);
    return projectInfo(
      await projects.grant({ account: actor.account, project: key, member, role, revision }),
    );
  }
  if (action === "credentials") {
    const session = await requireAccount(request, env, "credentials.manage");
    if (session.kind === "cli" && session.project !== key)
      throw new CloudError(403, `Missing credentials.manage permission for ${key}.`);
    const account = session.account;
    if (!id && method === "POST") {
      const input = await cloudInput(request, credentialInputSchema);
      if (session.kind === "cli") {
        const denied = input.scopes.find((scope) => !session.scopes.includes(scope));
        if (denied) throw new CloudError(403, `Missing ${denied} permission for ${key}.`);
      }
      return Response.json(await projects.issueCredential({ account, project: key, ...input }));
    }
    if (id && method === "DELETE") {
      if (!z.uuid().safeParse(id).success) throw new CloudError(400, "Invalid credential ID.");
      await projects.revokeCredential({ account, project: key, id });
      return new Response(null, { status: 204 });
    }
  }
}

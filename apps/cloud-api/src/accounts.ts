import {
  credentialInputSchema,
  grantInputSchema,
  membershipInputSchema,
  organizationInvitationSchema,
  projectInputSchema,
  projectInvitationSchema,
} from "@repo/cloud-contract";
import {
  accountAuth,
  authorizeProject,
  cloudInput,
  CloudError,
  createAccountProject,
  findMember,
  inviteToOrganization,
  inviteToProject,
  organizationMembers,
  organizations,
  projectMembers,
  requireAccount,
  withdrawInvitation,
  type CloudBindings,
  type ReadSiteAccess,
} from "@repo/cloud-staff";
import { operatorSchema, projectSchema, siteHostname } from "@repo/domains";
import { createProjects } from "@repo/projects";
import { z } from "zod";

import { loginPage } from "./login.ts";

const notInvited = (command: "projects" | "organizations") =>
  new CloudError(404, `This person hasn't joined yet. Use pakshi ${command} invite.`);

const organizationInput = z.strictObject({ organization: projectSchema });

export async function accounts(
  request: Request,
  env: CloudBindings & { readonly SITE_ADDRESS: string },
  operator: boolean,
  readSite: ReadSiteAccess,
) {
  const { pathname, origin } = new URL(request.url);
  const { method } = request;
  if (origin !== env.STAFF_ORIGIN) throw new CloudError(403, "Use the Cloud control origin.");
  if (pathname === "/cloud/login" && method === "GET") return loginPage();
  if (pathname.startsWith("/cloud/auth/")) return accountAuth(request, env, operator, readSite);

  /** Adds where to find the project's pages and its Studio. */
  const visible = <P extends { project: string }>(entry: P) => ({
    ...entry,
    site: "https://" + siteHostname(env.SITE_ADDRESS, entry.project),
    studio: `${origin}/projects/${entry.project}/staff/studio/`,
  });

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
      return Response.json((await projects.list(account)).map(visible));
    }
    if (method === "POST") {
      const input = await cloudInput(request, projectInputSchema);
      const session = await requireAccount(request, env, "projects.create", input.organization);
      return Response.json(visible(await createAccountProject(db, session, input)));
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
    const withdrawn = role === null && (await withdrawInvitation(db, email, { organization: key }));
    const member = await findMember(db, email, { organization: key });
    if (member) await projects.setMember({ account, organization: key, member, role });
    else if (!withdrawn) throw notInvited("organizations");
    return new Response(null, { status: 204 });
  }
  if (resource === "organizations" && action === "invitations" && !id && method === "POST") {
    const { account } = await requireAccount(request, env, "organizations.manage", key);
    const input = await cloudInput(request, organizationInvitationSchema);
    return Response.json(await inviteToOrganization(db, { account, organization: key, ...input }));
  }
  if (resource !== "projects") return;
  const project = projectSchema.safeParse(key);
  if (!project.success) throw new CloudError(400, "Invalid project.");
  if (action === "grants" && !id && (method === "GET" || method === "PUT")) {
    const { actor, project } = await authorizeProject(request, env, key, "manage");
    if (!("account" in actor)) throw new CloudError(403, "Use a project admin account.");
    if (method === "GET") return Response.json(await projectMembers(db, key));
    const { role, email, revision } = await cloudInput(request, grantInputSchema);
    const withdrawn = role === null && (await withdrawInvitation(db, email, { project: key }));
    const member = await findMember(db, email, project);
    if (!member) {
      if (withdrawn) return Response.json(project);
      throw notInvited("projects");
    }
    return Response.json(
      await projects.grant({ account: actor.account, project: key, member, role, revision }),
    );
  }
  if (action === "invitations" && !id && method === "POST") {
    const { actor } = await authorizeProject(request, env, key, "manage");
    if (!("account" in actor)) throw new CloudError(403, "Use a project admin account.");
    const input = await cloudInput(request, projectInvitationSchema);
    return Response.json(
      await inviteToProject(db, { account: actor.account, project: key, ...input }),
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

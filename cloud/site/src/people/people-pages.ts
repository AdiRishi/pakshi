import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { longestName, site } from "../site";
import { readEmail } from "./email-address";
import {
  changeProjectRole,
  changeRole,
  inviteToOrganization,
  inviteToProject,
  listMembers,
  listProjectMembers,
  removeMember,
  removeProjectMember,
} from "./members";
import {
  findOrganizationOf,
  openOrganizationFor,
  openProjectFor,
  renameOrganization,
} from "./people";

export const openOrganizationPeople = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    const organization = await orNotFound(openOrganizationFor(account.id, input.id, "developer"));
    return {
      me: account.id,
      name: organization.name,
      isAdmin: organization.role === "admin",
      members: await listMembers(organization.id),
    };
  },
});

export const openProjectPeople = query({
  signedIn: true,
  input: { name: field.text() },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const { organizationId, role } = project;
    const [organization, members] = await Promise.all([
      findOrganizationOf(account.id, organizationId),
      listProjectMembers(project),
    ]);
    return {
      me: account.id,
      isAdmin: role === "admin",
      members,
      /** Whoever was invited to this project alone doesn't see who else is there. */
      organization: organization && {
        id: organizationId,
        name: organization.name,
        members: await listMembers(organizationId),
      },
    };
  },
});

/** People belong to an organization, or to one project of it. */
export type Place = { readonly organization: string } | { readonly project: string };
const place = {
  organization: field.text({ optional: true }),
  project: field.text({ optional: true }),
};
const role = field.select({ options: ["admin", "developer"], default: "developer" });

export const invite = action({
  signedIn: true,
  input: { ...place, role, email: field.text({ format: "email" }) },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const invited = { email: readEmail(input.email), role: input.role };
      if (input.project !== null) {
        const project = await openProjectFor(account, input.project, "admin");
        return inviteToProject(project, account.email, invited);
      }
      const organization = await openOrganizationFor(account.id, input.organization ?? "", "admin");
      return inviteToOrganization(organization, account.email, invited);
    }),
});

export const rename = action({
  signedIn: true,
  input: { id: field.text(), name: field.text({ maxLength: longestName }) },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const { id } = await openOrganizationFor(account.id, input.id, "admin");
      await renameOrganization(id, input.name);
    }),
});

export const setRole = action({
  signedIn: true,
  input: { ...place, role, id: field.text() },
  refusals,
  run: ({ input: { organization, project, id, role }, account, refuse }) =>
    orRefuse(refuse, async () => {
      if (project !== null)
        return changeProjectRole((await openProjectFor(account, project, "admin")).id, id, role);
      const own = await openOrganizationFor(account.id, organization ?? "", "admin");
      return changeRole(own.id, id, role);
    }),
});

/** Admins remove others, and everybody can leave. */
export const remove = action({
  signedIn: true,
  input: { ...place, id: field.text() },
  refusals,
  run: async ({ input: { organization, project, id }, account, refuse }) => {
    const isOwn = await orRefuse(refuse, async () => {
      if (project !== null) {
        const own = await site.data.projectMemberships.get({ id });
        const from = await openProjectFor(account, project, own ? "developer" : "admin");
        await removeProjectMember(from.id, id);
        return own !== null;
      }
      const own = await site.data.memberships.get({ id });
      const needed = own ? "developer" : "admin";
      const from = await openOrganizationFor(account.id, organization ?? "", needed);
      await removeMember(from.id, id);
      return own !== null;
    });
    if (isOwn) return go("/projects");
  },
});

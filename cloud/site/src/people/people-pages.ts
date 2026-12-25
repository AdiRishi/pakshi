import { Refused } from "@repo/cloud-contract";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { openForVisitor, orNotFound, problemOf } from "../command/answers";
import { longestName, site } from "../site";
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
import { findOrganizationOf, openOrganizationFor, renameOrganization } from "./people";

/** People belong to an organization, or to one project of it. */
const place = z.union([z.object({ organization: z.string() }), z.object({ project: z.string() })]);
export type Place = z.infer<typeof place>;

const role = z.enum(["admin", "developer"]);

export const openOrganizationPeople = createServerFn()
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { id: me } = await site.accounts.require();
    const organization = await orNotFound(openOrganizationFor(me, data.id, "developer"));
    return {
      me,
      name: organization.name,
      longestName,
      isAdmin: organization.role === "admin",
      members: await listMembers(organization.id),
    };
  });

export const openProjectPeople = createServerFn()
  .validator(z.object({ name: z.string() }))
  .handler(async ({ data }) => {
    const { account, project } = await orNotFound(openForVisitor(data.name));
    const { id, organizationId, role } = project;
    const [organization, members] = await Promise.all([
      findOrganizationOf(account.id, organizationId),
      listProjectMembers(id),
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
  });

async function openOrganization(id: string) {
  const account = await site.accounts.require();
  return { account, organization: await openOrganizationFor(account.id, id, "admin") };
}

export const invite = createServerFn({ method: "POST" })
  .validator(z.object({ place, email: z.string().trim().toLowerCase(), role }))
  .handler(({ data: { place, ...invited } }) =>
    problemOf(async () => {
      if (!z.email().safeParse(invited.email).success)
        throw new Refused({ reason: "This isn't an email address." });
      if ("organization" in place) {
        const { account, organization } = await openOrganization(place.organization);
        return inviteToOrganization(organization, account.email, invited);
      }
      const { account, project } = await openForVisitor(place.project, "admin");
      return inviteToProject(project, account.email, invited);
    }),
  );

export const rename = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string(), name: z.string().trim().min(1).max(longestName) }))
  .handler(({ data: { id, name } }) =>
    problemOf(async () => {
      const { organization } = await openOrganization(id);
      return renameOrganization(organization.id, name);
    }),
  );

export const setRole = createServerFn({ method: "POST" })
  .validator(z.object({ place, id: z.string(), role }))
  .handler(({ data: { place, id, role } }) =>
    problemOf(async () => {
      if ("organization" in place) {
        const { organization } = await openOrganization(place.organization);
        return changeRole(organization.id, id, role);
      }
      const { project } = await openForVisitor(place.project, "admin");
      return changeProjectRole(project.id, id, role);
    }),
  );

/** Admins remove others, and everybody can leave. */
export const remove = createServerFn({ method: "POST" })
  .validator(z.object({ place, id: z.string() }))
  .handler(({ data: { place, id } }) =>
    problemOf(async () => {
      const { id: me } = await site.accounts.require();
      if ("organization" in place) {
        const own = await site.data.memberships.mine.get(id);
        const organization = await openOrganizationFor(
          me,
          place.organization,
          own ? "developer" : "admin",
        );
        return removeMember(organization.id, id);
      }
      const own = await site.data.projectMemberships.mine.get(id);
      const { project } = await openForVisitor(place.project, own ? "developer" : "admin");
      return removeProjectMember(project.id, id);
    }),
  );

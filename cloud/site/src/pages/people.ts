import { sitePermissions } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { organizationRoles } from "@repo/cloud-contract/organization-roles";
import { action, field, go, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { admit, inviteAgain } from "../people/admission";
import { changeSiteGrant, listSiteGrants } from "../people/grants";
import {
  answerInvitation,
  inviteToOrganization,
  manageInvitation,
  sentInvitations,
} from "../people/invitations";
import { listPeople, listRemoved, openPerson } from "../people/list";
import { changeRole, leaveOrganization, listMembers, setAdministrator } from "../people/members";
import { addOrganization, deleteOrganization, renameOrganization } from "../people/organizations";
import { listOrganizations, openAsAdministrator, openOrganizationFor } from "../people/people";
import { removeAddress, removePerson } from "../people/removal";
import { invitationRoles } from "../people/roles";
import { readableSites, listSites } from "../projects/list";
import { listOffers } from "../projects/transfer";
import { tasks, words as permissionWords } from "../screens/people/permission-words";
import { longestName, site } from "../site";
import { languageOf } from "./frame";

const role = field.select({ options: organizationRoles, default: "member" });
const address = field.text({ format: "email" });
const mostSites = 8;

export const openOrganization = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    const organization = await orNotFound(openOrganizationFor(account.id, input.id, "member"));
    const canManage = organization.role !== "member";
    const own = await site.system.data.memberships.get({
      accountId: account.id,
      organizationId: input.id,
    });
    const managedSites =
      own?.role === "owner"
        ? await site.system.data.projects.all({
            where: { organizationId: input.id },
            orderBy: { name: "asc" },
          })
        : [];
    const all = { isWaiting: false, search: null, organization: null, state: null, cursor: null };
    const [members, { newcomers }, { items, total }, offers, invitations] = await Promise.all([
      listMembers(organization.id),
      organization.role === "administrator" ? listPeople() : { newcomers: [] },
      listSites(account.id, [organization], all),
      listOffers(account.id, organization.id),
      canManage ? sentInvitations(organization.id) : [],
    ]);
    return {
      id: organization.id,
      name: organization.name,
      canManage,
      publicRegistration: installationSettings.join === "anyone",
      isAdministrator: organization.role === "administrator",
      members,
      invitations,
      /** Console accounts without an organization. */
      newcomers,
      /** Those that changed last, and how many there are. */
      sites: items
        .slice(0, mostSites)
        .map(({ name, state, attempt }) => ({ name, state, attempt })),
      allSites: total,
      managedSites: managedSites.map(({ name }) => ({ name })),
      /** Sites of other organizations that this one can take over. */
      offers,
    };
  },
});

/** The organizations that somebody is in, or all of them for an administrator, with who and what is in each. */
export const openOrganizations = query({
  signedIn: true,
  run: async ({ account }) => {
    const { organizations } = await listOrganizations(account.id);
    const { ids } = await readableSites(account.id);
    return Promise.all(
      organizations.map(async ({ id, name, role }) => {
        const [members, sites] = await Promise.all([
          listMembers(id),
          site.system.data.projects.count({ where: { organizationId: id, id: { in: ids } } }),
        ]);
        return {
          id,
          name,
          role,
          people: members.length,
          sites,
          /** Without whoever reads it, because their role says that they own it. */
          otherOwners: members.flatMap((member) =>
            member.role === "owner" && (role !== "owner" || member.accountId !== account.id)
              ? [member.name ?? member.email]
              : [],
          ),
        };
      }),
    );
  },
});

export const openSiteGrants = query({
  signedIn: true,
  input: { name: field.text() },
  run: ({ account, input }) => orNotFound(listSiteGrants(account.id, input.name)),
});

export const saveSitePermissions = action({
  signedIn: true,
  input: {
    projectId: field.text(),
    ownership: field.number(),
    membershipId: field.text(),
    changes: field.list({
      max: sitePermissions.length,
      fields: {
        permission: field.select({ options: sitePermissions }),
        grantId: field.text({ optional: true }),
      },
    }),
  },
  refusals,
  run: async ({ account, input: { changes, ...target }, refuse }) => {
    // Stop at the first refusal. The page refresh keeps the remaining edits.
    for (const change of changes) {
      await orRefuse(
        (code, why) => {
          const language = languageOf(account.language);
          const task = tasks[language][change.permission];
          return refuse(code, permissionWords[language].notSaved(task.label, why));
        },
        () => changeSiteGrant(account, { ...target, ...change }),
      );
    }
  },
});

export const addMember = action({
  signedIn: true,
  input: { organization: field.text(), email: address, role },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const organization = await openOrganizationFor(account.id, input.organization, "owner");
      await inviteToOrganization(organization, input.email.toLowerCase(), input.role);
    }),
});

const member = { organization: field.text(), id: field.text() };

export const respond = action({
  signedIn: true,
  input: { id: field.text(), choice: field.select({ options: ["accept", "decline"] }) },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, () => answerInvitation(account, input.id, input.choice)),
});

export const reviseInvitation = action({
  signedIn: true,
  input: { ...member, choice: field.select({ options: ["resend", "revoke"] }) },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const place = await openOrganizationFor(account.id, input.organization, "owner");
      await manageInvitation(place, input.id, input.choice);
    }),
});

export const setRole = action({
  signedIn: true,
  input: { ...member, role },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const organization = await openOrganizationFor(account.id, input.organization, "owner");
      await changeRole(organization, organization, input.id, input.role);
    }),
});

/** Owners take others out, and everybody can leave. */
export const takeOut = action({
  signedIn: true,
  input: member,
  refusals,
  run: async ({ input, account, refuse }) => {
    const own = await site.data.memberships.get({ id: input.id });
    await orRefuse(refuse, async () => {
      const organization = await openOrganizationFor(
        account.id,
        input.organization,
        own ? "member" : "owner",
      );
      await leaveOrganization(organization, organization, input.id);
    });
    if (own) return go("/sites");
  },
});

const name = field.text({ maxLength: longestName });

export const newOrganization = action({
  signedIn: true,
  input: { name },
  refusals,
  run: async ({ input, account, refuse }) => {
    const id = await orRefuse(refuse, () => addOrganization(account, input.name));
    return go(`/organizations/${id}`);
  },
});

// The rest is for administrators.

export const openPeople = query({
  signedIn: true,
  run: async ({ account }) => {
    await orNotFound(openAsAdministrator(account));
    const [{ people }, removed, organizations] = await Promise.all([
      listPeople(),
      listRemoved(),
      site.system.data.organizations.all({ orderBy: { name: "asc" } }),
    ]);
    return {
      join: installationSettings.join,
      hasGoogle: installationSettings.signInWith.some((way) => way !== "email"),
      people,
      removed,
      organizations: organizations.map(({ id, name }) => ({ id, name })),
    };
  },
});

/** One person, with what they may do and where. */
export const openOne = query({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input, account }) => {
    await orNotFound(openAsAdministrator(account));
    const [person, organizations] = await Promise.all([
      openPerson(input.id),
      site.system.data.organizations.all({ orderBy: { name: "asc" } }),
    ]);
    return {
      isMe: input.id === account.id,
      ...person,
      /** Where they can still be invited. */
      otherOrganizations: organizations
        .filter(({ id }) => !person.organizations.some((organization) => organization.id === id))
        .map(({ id, name }) => ({ id, name })),
    };
  },
});

export const inviteAnybody = action({
  signedIn: true,
  input: {
    email: address,
    organization: field.text({ optional: true }),
    /** `none` lets them sign in without inviting them to an organization. */
    role: field.select({ options: invitationRoles }),
  },
  refusals,
  run: ({ input: { email, organization, role }, account, refuse }) => {
    const isInOrganization = role === "member" || role === "owner";
    if (isInOrganization && organization === null)
      return refuse("refused", "Choose the organization that they work in.");
    return orRefuse(refuse, async () => {
      const administrator = await openAsAdministrator(account);
      if (isInOrganization && organization !== null) {
        const place = await openOrganizationFor(account.id, organization, "owner");
        return inviteToOrganization(place, email.toLowerCase(), role);
      }
      await admit(administrator, {
        email: email.toLowerCase(),
        isAdministrator: role === "administrator",
      });
    });
  },
});

/** The same email once more, for somebody who hasn't signed in since the first one. */
export const remind = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => inviteAgain(await openAsAdministrator(account), input.id)),
});

export const chooseAdministrator = action({
  signedIn: true,
  input: { id: field.text(), isOne: field.boolean() },
  refusals,
  run: ({ input: { id, isOne }, account, refuse }) =>
    orRefuse(refuse, async () => setAdministrator(await openAsAdministrator(account), id, isOne)),
});

/** Ends all that somebody can do here and in every Studio, and keeps them out. */
export const removeFromAll = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => removePerson(await openAsAdministrator(account), input.id)),
});

/** The same for an address, also of somebody who has deleted their own account. */
export const removeByAddress = action({
  signedIn: true,
  input: { email: address },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      removeAddress(await openAsAdministrator(account), input.email.toLowerCase()),
    ),
});

export const rename = action({
  signedIn: true,
  input: { id: field.text(), name },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      renameOrganization(await openAsAdministrator(account), input.id, input.name),
    ),
});

export const endOrganization = action({
  signedIn: true,
  input: { id: field.text() },
  refusals,
  run: async ({ input, account, refuse }) => {
    await orRefuse(refuse, async () =>
      deleteOrganization(await openAsAdministrator(account), input.id),
    );
    return go("/organizations");
  },
});

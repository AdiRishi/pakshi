import { projectAccess } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { getRequest } from "@tanstack/react-start/server";
import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { accountConnection, projectConnection } from "../command/connection";
import { allowComputer, disconnect, listComputers, LOGIN_DAYS } from "../command/logins";
import { begin } from "../people/beginning";
import {
  arrive,
  can,
  delegated,
  loginPermission,
  listOrganizations,
  openProjectFor,
  openOrganizationFor,
} from "../people/people";
import { siteNavigation } from "../projects/list";
import { listOffers } from "../projects/transfer";
import { site } from "../site";

type Language = "en" | "fr";

/** The language that somebody has chosen here, or else that of their browser. */
export const languageOf = (chosen: string | null): Language => {
  if (chosen === "en" || chosen === "fr") return chosen;
  const [first = ""] = (getRequest().headers.get("Accept-Language") ?? "").split(",");
  return first.trim().toLowerCase().startsWith("fr") ? "fr" : "en";
};

export const openDoor = query(async () => {
  // A new installation needs its first administrator before its clock runs for the first time.
  await begin();
  const account = await site.accounts.current();
  const signedIn = account !== null && (await arrive(account));
  return {
    consoleName: installationSettings.name,
    isPublic: installationSettings.join === "anyone",
    signedIn,
    language: languageOf(account?.language ?? null),
  };
});

/** What stands around every page. */
export const openFrame = query({
  signedIn: true,
  run: async ({ account }) => {
    const { organizations, owned, isAdministrator } = await listOrganizations(account.id);
    const [navigation, offers] = await Promise.all([
      siteNavigation(account.id, isAdministrator),
      listOffers(account.id),
    ]);
    return {
      consoleName: installationSettings.name,
      address: new URL(site.url("/")).origin,
      id: account.id,
      email: account.email,
      name: account.name,
      language: languageOf(account.language),
      isAdministrator,
      hasOrganizations: organizations.length > 0,
      canCreateOrganization: isAdministrator || installationSettings.join === "anyone",
      canCreateSite: owned.size > 0,
      organizations: organizations.map(({ id, name }) => ({
        id,
        name,
        isOwner: owned.has(id),
      })),
      ...navigation,
      /** Sites that an organization of theirs can accept or decline. */
      offers: offers.length,
    };
  },
});

export const chooseLanguage = action({
  signedIn: true,
  input: { language: field.select({ options: ["en", "fr"] }) },
  run: async ({ input: { language }, account }) => {
    await site.system.accounts.update(account.id, { language });
  },
});

/** Gives the code that the computer asks for. */
export const connect = action({
  signedIn: true,
  input: { request: field.text(), computer: field.text() },
  refusals,
  run: ({ input, refuse }) => {
    const { data: asked } = accountConnection.safeParse(input);
    if (!asked) return refuse("refused", "This link isn’t complete. Copy the whole link again.");
    return orRefuse(refuse, () => allowComputer(asked));
  },
});

export const openProjectConnection = query({
  signedIn: true,
  input: { project: field.text() },
  run: async ({ account, input }) => {
    const project = await orNotFound(openProjectFor(account, input.project, "build"));
    const { name, id, organizationId, ownership } = project;
    const organization = await orNotFound(
      openOrganizationFor(account.id, organizationId, "member"),
    );
    const options = projectAccess.flatMap((access) => {
      if (project.dataGoesAt || !can(project, loginPermission(access))) return [];
      const grants = delegated(project, access);
      const permissions = project.permissions.flatMap(({ permission, id }) =>
        grants.some(({ grantId }) => grantId === id) ? [permission] : [],
      );
      return [{ access, permissions }];
    });
    return {
      site: { project: name, projectId: id, organizationId, ownership },
      organization: organization.name,
      canRead: can(project, "site.read"),
      options,
    };
  },
});

export const connectProject = action({
  signedIn: true,
  input: {
    request: field.text(),
    computer: field.text(),
    project: field.text(),
    projectId: field.text(),
    organizationId: field.text(),
    ownership: field.number(),
    access: field.select({ options: projectAccess, default: "preview" }),
  },
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      const { data: asked } = projectConnection.safeParse(input);
      if (!asked) return refuse("refused", "This link isn’t complete. Copy the whole link again.");
      const { request, computer, project } = asked;
      const { projectId, organizationId, ownership, access } = input;
      const found = await openProjectFor(account, project, loginPermission(access));
      if (
        found.id !== projectId ||
        found.organizationId !== organizationId ||
        found.ownership !== ownership ||
        found.dataGoesAt
      )
        return refuse("refused", "This site has changed. Open the link again.");
      return allowComputer({
        request,
        computer,
        grant: {
          project,
          projectId,
          organizationId,
          ownership,
          access,
          permissions: delegated(found, access),
        },
      });
    }),
});

export const openComputers = query({
  signedIn: true,
  run: async () => ({
    computers: await listComputers(),
    loginDays: LOGIN_DAYS,
  }),
});

export const disconnectComputer = action({
  signedIn: true,
  input: { id: field.text() },
  run: ({ input }) => disconnect(input.id),
});

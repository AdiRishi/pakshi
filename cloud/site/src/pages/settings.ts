import { mostEmailsADay } from "@repo/cloud-contract/limits";
import { action, field, query } from "pakshi";

import { answerOf, readProject, orRefuse, refusals } from "../command/answers";
import { addKey, endKey, listKeys } from "../command/keys";
import { limitOne, readLimits } from "../installation/limits";
import { openForMaintenance, openProjectFor, ownedOrganizations } from "../people/people";
import { connectDomain, listDomains, removeDomain } from "../projects/domains";
import { deleteSecret, listSecrets, renewKey, saveSecrets } from "../projects/secrets";
import { site } from "../site";

const one = { name: field.text() };

export const openDomains = query({
  signedIn: true,
  input: one,
  run: ({ input, account }) =>
    readProject(account, input.name, "domains.read", async (project) => {
      return answerOf(() => listDomains(project));
    }),
});

export const openKeys = query({
  signedIn: true,
  input: one,
  run: ({ input, account }) =>
    readProject(account, input.name, "deployKeys.manage", async (project) => {
      return Promise.all(
        (await listKeys(project.id)).map(async ({ id, name, madeBy, usedAt }) => ({
          id,
          name,
          madeBy: (await site.system.accounts.get({ id: madeBy }))?.email ?? null,
          usedAt,
        })),
      );
    }),
});

export const openSettings = query({
  signedIn: true,
  input: one,
  run: ({ input, account }) =>
    readProject(account, input.name, "site.read", async (project) => {
      const [memberships, limits] = await Promise.all([
        project.role === "owner" ? ownedOrganizations(account.id) : [],
        readLimits(),
      ]);
      return {
        emails: { own: project.emailsADay, forAll: limits.forAll },
        /** Other organizations this person owns. */
        otherOrganizations: memberships.flatMap((organization) =>
          organization.id !== project.organizationId
            ? [{ name: organization.name, isLed: true }]
            : [],
        ),
      };
    }),
});

/** It asks Cloudflare, so it comes a moment after the rest of the page. */
export const readSecrets = query({
  signedIn: true,
  input: one,
  run: ({ input, account }) =>
    readProject(account, input.name, "secrets.read", async (project) => {
      return answerOf(async () => {
        const { site, runtime, missing } = await listSecrets(project);
        return {
          saved: [
            ...site.map((name) => ({ name, reader: "site" as const })),
            ...runtime.map((name) => ({ name, reader: "runtime" as const })),
          ],
          missing,
        };
      });
    }),
});

/** With a value that nobody can read again. */
export const givenSecret = {
  name: field.text(),
  value: field.text({ private: true }),
  reader: field.select({ options: ["site", "runtime"] }),
};
export const mostSecretsAtOnce = 20;

export const saveSecret = action({
  signedIn: true,
  input: { ...one, secrets: field.list({ max: mostSecretsAtOnce, fields: givenSecret }) },
  refusals,
  run: ({ input: { name, secrets }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await saveSecrets(await openProjectFor(account, name, "secrets.set"), secrets);
    }),
});

export const forgetSecret = action({
  signedIn: true,
  input: { ...one, secret: field.text() },
  refusals,
  run: ({ input: { name, secret }, account, refuse }) =>
    orRefuse(refuse, async () =>
      deleteSecret(await openProjectFor(account, name, "secrets.delete"), secret),
    ),
});

/** Without a number, the site has the one for all again. */
export const limitEmails = action({
  signedIn: true,
  input: { ...one, emailsADay: field.number({ optional: true, min: 1, max: mostEmailsADay }) },
  refusals,
  run: ({ input: { name, emailsADay }, account, refuse }) =>
    orRefuse(refuse, async () => limitOne(await openForMaintenance(account, name), emailsADay)),
});

/** Another key for what the site signs, which signs everybody out there. */
export const renewSiteKey = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      renewKey(await openProjectFor(account, input.name, "site.renewKey")),
    ),
});

const domain = { ...one, hostname: field.text({ maxLength: 253 }) };

/** Also for a domain that is there already, to look again how far it is. */
export const connectSiteDomain = action({
  signedIn: true,
  input: { ...domain, main: field.boolean() },
  refusals,
  run: ({ input: { name, hostname, main }, account, refuse }) =>
    orRefuse(refuse, async () => {
      const found = await connectDomain(
        await openProjectFor(account, name, "domains.manage"),
        hostname,
        main,
      );
      return { state: found.state };
    }),
});

export const removeSiteDomain = action({
  signedIn: true,
  input: domain,
  refusals,
  run: ({ input: { name, hostname }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await removeDomain(await openProjectFor(account, name, "domains.manage"), hostname);
    }),
});

/** Gives the key itself, which nobody can read again. */
export const addDeployKey = action({
  signedIn: true,
  input: { ...one, keyName: field.text({ maxLength: 60 }) },
  refusals,
  run: ({ input: { name, keyName }, account, refuse }) =>
    orRefuse(refuse, async () =>
      addKey(await openProjectFor(account, name, "deployKeys.manage"), keyName),
    ),
});

export const stopKey = action({
  signedIn: true,
  input: { ...one, id: field.text() },
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () =>
      endKey(await openProjectFor(account, name, "deployKeys.manage"), id),
    ),
});

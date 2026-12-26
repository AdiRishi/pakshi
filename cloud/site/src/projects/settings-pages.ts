import { action, field, go, query } from "pakshi";

import { answerOf, orNotFound, orRefuse, refusals } from "../command/answers";
import { addKey, endKey, listKeys } from "../command/keys";
import { openProjectFor } from "../people/people";
import { site } from "../site";
import { say } from "../words";
import { connectDomain, listDomains, removeDomain } from "./domains";
import { deleteSecret, listSecrets, saveSecrets } from "./secrets";
import { cancelDeletion, deleteProject } from "./wanted";

const one = { name: field.text() };

export const openDomains = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) =>
    listDomains(await orNotFound(openProjectFor(account, input.name, "developer"))),
});

const domain = { ...one, hostname: field.text({ maxLength: 253 }) };

/** Also for a domain that is there already, to look again how far it is. */
export const connect = action({
  signedIn: true,
  input: { ...domain, main: field.boolean() },
  refusals,
  run: ({ input: { name, hostname, main }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await connectDomain(await openProjectFor(account, name, "admin"), hostname, main);
    }),
});

export const disconnect = action({
  signedIn: true,
  input: domain,
  refusals,
  run: ({ input: { name, hostname }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await removeDomain(await openProjectFor(account, name, "admin"), hostname);
    }),
});

export const openSecrets = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    return answerOf(async () => {
      const { site, runtime, missing } = await listSecrets(project);
      const saved = [
        ...site.map((name) => ({ name, reader: "site" as const })),
        ...runtime.map((name) => ({ name, reader: "runtime" as const })),
      ];
      return { saved, missing };
    });
  },
});

export const save = action({
  signedIn: true,
  input: {
    ...one,
    secrets: field.list({
      max: 20,
      fields: {
        name: field.text(),
        value: field.text({ private: true }),
        reader: field.select({ options: ["site", "runtime"] }),
      },
    }),
  },
  refusals,
  run: ({ input: { name, secrets }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await saveSecrets(await openProjectFor(account, name, "admin"), secrets);
    }),
});

export const forgetSecret = action({
  signedIn: true,
  input: { ...one, secret: field.text() },
  refusals,
  run: ({ input: { name, secret }, account, refuse }) =>
    orRefuse(refuse, async () =>
      deleteSecret(await openProjectFor(account, name, "admin"), secret),
    ),
});

export const openKeys = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    return Promise.all(
      (await listKeys(project.id)).map(async ({ id, name, madeBy, usedAt }) => ({
        id,
        name,
        madeBy: (await site.system.accounts.get({ id: madeBy }))?.email ?? null,
        used: usedAt && say(usedAt),
      })),
    );
  },
});

/** Gives the key itself, which nobody can read again. */
export const newKey = action({
  signedIn: true,
  input: { ...one, keyName: field.text({ maxLength: 60 }) },
  refusals,
  run: ({ input: { name, keyName }, account, refuse }) =>
    orRefuse(refuse, async () =>
      addKey(await openProjectFor(account, name, "admin"), keyName, account.id),
    ),
});

export const stopKey = action({
  signedIn: true,
  input: { ...one, id: field.text() },
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () => endKey((await openProjectFor(account, name, "admin")).id, id)),
});

export const startDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: async ({ input: { name }, account, refuse }) => {
    await orRefuse(refuse, async () =>
      deleteProject(await openProjectFor(account, name, "admin"), account.id),
    );
    return go(`/projects/${name}`);
  },
});

export const undoDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => {
      await cancelDeletion(await openProjectFor(account, input.name, "admin"));
    }),
});

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { answerOf, openForVisitor, orNotFound, problemOf } from "../command/answers";
import { endKey, listKeys, addKey } from "../command/keys";
import { site } from "../site";
import { say } from "../words";
import { connectDomain, listDomains, removeDomain } from "./domains";
import { deleteSecret, listSecrets, saveSecrets } from "./secrets";
import { cancelDeletion, deleteProject } from "./wanted";

const project = z.object({ name: z.string() });

export const openDomains = createServerFn()
  .validator(project)
  .handler(async ({ data }) => listDomains((await orNotFound(openForVisitor(data.name))).project));

const domain = project.extend({ hostname: z.string().max(253) });

/** Also for a domain that is there already, to look again how far it is. */
export const connect = createServerFn({ method: "POST" })
  .validator(domain.extend({ main: z.boolean() }))
  .handler(({ data: { name, hostname, main } }) =>
    problemOf(async () =>
      connectDomain((await openForVisitor(name, "admin")).project, hostname, main),
    ),
  );

export const disconnect = createServerFn({ method: "POST" })
  .validator(domain)
  .handler(({ data: { name, hostname } }) =>
    problemOf(async () => removeDomain((await openForVisitor(name, "admin")).project, hostname)),
  );

export const openSecrets = createServerFn()
  .validator(project)
  .handler(async ({ data }) => {
    const { project } = await orNotFound(openForVisitor(data.name));
    return answerOf(async () => {
      const { site, runtime, missing } = await listSecrets(project);
      const saved = [
        ...site.map((name) => ({ name, reader: "site" as const })),
        ...runtime.map((name) => ({ name, reader: "runtime" as const })),
      ];
      return { saved, missing };
    });
  });

const secret = z.object({
  name: z.string(),
  value: z.string().trim().min(1),
  reader: z.enum(["site", "runtime"]),
});

export const save = createServerFn({ method: "POST" })
  .validator(project.extend({ secrets: z.array(secret).max(20) }))
  .handler(({ data: { name, secrets } }) =>
    problemOf(async () => saveSecrets((await openForVisitor(name, "admin")).project, secrets)),
  );

export const forgetSecret = createServerFn({ method: "POST" })
  .validator(project.extend({ secret: z.string() }))
  .handler(({ data: { name, secret } }) =>
    problemOf(async () => deleteSecret((await openForVisitor(name, "admin")).project, secret)),
  );

export const openKeys = createServerFn()
  .validator(project)
  .handler(async ({ data }) => {
    const { project } = await orNotFound(openForVisitor(data.name));
    return Promise.all(
      (await listKeys(project.id)).map(async ({ id, name, madeBy, usedAt }) => ({
        id,
        name,
        madeBy: (await site.system.accounts.get({ id: madeBy }))?.email ?? null,
        used: usedAt && say(usedAt),
      })),
    );
  });

export const newKey = createServerFn({ method: "POST" })
  .validator(project.extend({ keyName: z.string().trim().min(1).max(60) }))
  .handler(({ data: { name, keyName } }) =>
    answerOf(async () => {
      const { account, project } = await openForVisitor(name, "admin");
      return { key: await addKey(project, keyName, account.id) };
    }),
  );

export const stopKey = createServerFn({ method: "POST" })
  .validator(project.extend({ id: z.string() }))
  .handler(({ data: { name, id } }) =>
    problemOf(async () => endKey((await openForVisitor(name, "admin")).project.id, id)),
  );

export const startDeletion = createServerFn({ method: "POST" })
  .validator(project)
  .handler(({ data }) =>
    problemOf(async () => {
      const { account, project } = await openForVisitor(data.name, "admin");
      return deleteProject(project, account.id);
    }),
  );

export const undoDeletion = createServerFn({ method: "POST" })
  .validator(project)
  .handler(({ data }) =>
    problemOf(async () => cancelDeletion((await openForVisitor(data.name, "admin")).project)),
  );

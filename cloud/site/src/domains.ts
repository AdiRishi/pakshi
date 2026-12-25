import { type ProjectDomain, Refused } from "@repo/cloud-contract";
import type { RecordOf } from "pakshi";

import { addressesOf, foundIn, limitTo, openPlatform } from "./platform";
import { openToChange, type Project } from "./projects";
import { site } from "./site";
import { start } from "./wanted";

/** Each look at a domain asks Cloudflare up to seven times. */
async function limitLooks({ id }: Project) {
  await limitTo(10, "domain", id, "minute");
  await limitTo(60, "domain", id);
}

type Domain = RecordOf<typeof site.data.domains>;

const addressOf = (hostname: string) => `https://${hostname}`;

/** Where emails and payments lead. */
export const mainAddressOf = (name: string, main: Pick<Domain, "hostname"> | null) =>
  main ? addressOf(main.hostname) : addressesOf(name).address;

async function describe(
  project: Project,
  { id, hostname, state, problem }: Domain,
  mainId: string | null,
): Promise<ProjectDomain> {
  const { records } = foundIn(await openPlatform().domainRecords(project, hostname));
  return {
    hostname,
    main: id === mainId,
    state,
    problem,
    records: [records.proof, records.address],
  };
}

/** It asks nobody, so each domain is as somebody found it last. */
export async function listDomains(project: Project) {
  const [found, { items }] = await Promise.all([
    site.data.projects.get(project.id, { include: { mainDomain: true } }),
    site.data.domains.list({
      where: { projectId: project.id },
      orderBy: { createdAt: "asc" },
      limit: 100,
    }),
  ]);
  const main = found?.mainDomain ?? null;
  return {
    address: addressesOf(project.name).address,
    main: mainAddressOf(project.name, main),
    domains: await Promise.all(items.map((domain) => describe(project, domain, main?.id ?? null))),
  };
}

/**
 * Brings a domain one step further, and says how far it is. The first one that visitors can use
 * becomes the main one, and a later one if it is asked for.
 */
export async function connectDomain(project: Project, typed: string, asMain: boolean) {
  const { mainDomainId } = await openToChange(project);
  const hostname = typed.trim().toLowerCase();
  await limitLooks(project);
  const key = { projectId: project.id, hostname };
  if (
    !(await site.data.domains.get(key)) &&
    !(await site.data.domains.left({ projectId: project.id }))
  )
    throw new Refused({ reason: "A project has at most 10 domains. Remove one first." });
  const { state, problem } = foundIn(await openPlatform().setDomain(project, hostname));
  const domain = await site.data.domains.upsert(key, { state, problem });
  const becomesMain =
    state === "ready" && domain.id !== mainDomainId && (asMain || mainDomainId === null);
  if (becomesMain) await start(project.id, { mainDomainId: domain.id });
  return describe(project, domain, becomesMain ? domain.id : mainDomainId);
}

/** Gives the main address from now on. */
export async function removeDomain(project: Project, typed: string) {
  const { mainDomainId } = await openToChange(project);
  const hostname = typed.trim().toLowerCase();
  const domain = await site.data.domains.get({ projectId: project.id, hostname });
  if (!domain)
    throw new Refused({
      reason: `${hostname} isn't connected to ${project.name}. \`npx pakshi domain list\` shows what is.`,
    });
  await limitLooks(project);
  const isMain = domain.id === mainDomainId;
  const { items } = await site.data.domains.list({
    where: { projectId: project.id, state: "ready", hostname: { not: hostname } },
    orderBy: { createdAt: "asc" },
    limit: 1,
  });
  const next = items[0] ?? null;
  foundIn(await openPlatform().removeDomain(project, hostname));
  await site.data.domains.delete(domain.id, { forever: true });
  if (isMain) await start(project.id, { mainDomainId: next?.id ?? null });
  return mainAddressOf(
    project.name,
    isMain ? next : mainDomainId === null ? null : await site.data.domains.get(mainDomainId),
  );
}

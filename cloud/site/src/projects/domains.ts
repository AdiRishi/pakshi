import { NotNow, ProjectDomain, Refused } from "@repo/cloud-contract";
import { day } from "@repo/definition/time";
import { currentOption, type RecordOf } from "pakshi";

import { refusedOnPage } from "../command/on-page";
import { failWith } from "../data/refusals";
import { asLongAsAllowed, noted } from "../deeds/note";
import { listOwners } from "../people/members";
import { checkCaller, saveForCaller, type Asked } from "../people/people";
import { addressesOf, foundIn, limitTo, mainAddressOf, openPlatform } from "../platform";
import { site } from "../site";
import { openToChange, type Project } from "./projects";
import { by, start } from "./wanted";

/** Each look at a domain asks Cloudflare up to seven times. */
async function limitLooks({ id }: Project) {
  await limitTo(10, "domain", id, "minute");
  await limitTo(60, "domain", id);
}

type Domain = RecordOf<typeof site.system.data.domains>;

async function describe(
  project: Project,
  { id, hostname, proof, state: saved, problem }: Domain,
  mainId: string | null,
): Promise<ProjectDomain> {
  const state = currentOption(ProjectDomain.fields.state.literals, saved);
  if (!state) throw new Refused({ reason: `Check ${hostname} again to refresh its status.` });
  const { records } = foundIn(await openPlatform().domainRecords(project, { hostname, proof }));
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
  const [found, domains] = await Promise.all([
    site.system.data.projects.get({ id: project.id }, { include: { mainDomain: true } }),
    site.system.data.domains.all({
      where: { projectId: project.id },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const main = found?.mainDomain ?? null;
  return {
    address: addressesOf(project.name).address,
    main: mainAddressOf(project.name, main),
    domains: await Promise.all(
      domains.map((domain) => describe(project, domain, main?.id ?? null)),
    ),
  };
}

const currentMain = (id: string | null) =>
  id === null ? null : site.system.data.domains.get({ id });

/** What to use as the main domain without this one. `null` is the address that every project has. */
async function findNextMain(projectId: string, without: string) {
  const { items } = await site.system.data.domains.list({
    where: { projectId, state: "ready", hostname: { not: without } },
    orderBy: { createdAt: "asc" },
    limit: 1,
  });
  return items[0] ?? null;
}

const useAsMain = (
  project: string | Asked,
  main: Pick<Domain, "id"> | null,
  {
    stopped = null,
    ...options
  }: Parameters<typeof start>[2] & {
    /** The main domain until now, if it doesn't work any more. */
    readonly stopped?: string | null;
  } = {},
) =>
  start(
    project,
    { mainDomainId: main?.id ?? null, mainSeenAt: site.now(), stoppedDomain: stopped },
    options,
  );

/** It works again, or somebody has removed it. */
async function forgetStopped({ id }: Project, hostname: string) {
  const found = await site.system.data.projects.get({ id });
  if (found?.stoppedDomain === hostname)
    await site.system.data.projects.update(id, { stoppedDomain: null });
}

/** Asks Cloudflare how far a domain is, brings it one step further, and writes that down. */
async function look(project: Project, { id, hostname, proof, state: before }: Domain) {
  const { state, problem, isRenewing } = foundIn(
    await openPlatform().setDomain(project, { hostname, proof }),
  );
  // Visitors still get the certificate before.
  const isStillReady = before === "ready" && isRenewing;
  return site.system.data.domains.update(id, { state: isStillReady ? "ready" : state, problem });
}

async function addDomain(project: Asked, hostname: string) {
  const key = { projectId: project.id, hostname };
  const proof = crypto.randomUUID().replaceAll("-", "");
  // Refuses a name that can't be a domain.
  foundIn(await openPlatform().domainRecords(project, { hostname, proof }));
  await saveForCaller(project, (data) => {
    data.domains.create({ ...key, proof, state: "unproven" });
  })
    .catch(failWith("Somebody else has just added it.", "duplicate"))
    .catch(
      failWith(
        `${project.name} has as many domains as a project can have. Remove one first.`,
        "full",
      ),
    );
  const domain = await site.system.data.domains.get(key);
  if (domain) return domain;
  throw new Refused({ reason: "Somebody else has just removed it." });
}

/**
 * Brings a domain one step further, and says how far it is. The first one that visitors can use
 * becomes the main one, and a later one if it is asked for. One that has stopped working isn't the
 * main one any more.
 */
export async function connectDomain(project: Asked, typed: string, asMain: boolean) {
  const { mainDomainId } = await openToChange(project);
  await limitLooks(project);
  const hostname = typed.trim().toLowerCase();
  const known = await site.system.data.domains.get({ projectId: project.id, hostname });
  const connect = async () => {
    const added = await addDomain(project, hostname);
    try {
      await checkCaller(project);
      return await look(project, added);
    } catch (error) {
      await site.system.data.domains.delete(added.id, { forever: true });
      throw error;
    }
  };
  await checkCaller(project);
  const domain = known
    ? await look(project, known)
    : await noted(project, { what: "domain.connected", about: hostname }, connect);
  const isMain = domain.id === mainDomainId;
  const isReady = domain.state === "ready";
  const connected = async (main: Domain | null) => ({
    ...(await describe(project, domain, main?.id ?? null)),
    mainAddress: mainAddressOf(project.name, main),
  });
  if (isReady) await forgetStopped(project, hostname);
  if (isMain === isReady || (isReady && !asMain && mainDomainId !== null))
    return connected(isMain ? domain : await currentMain(mainDomainId));
  const main = isReady ? domain : await findNextMain(project.id, domain.hostname);
  await asLongAsAllowed(project, () =>
    useAsMain(project, main, {
      stopped: isReady ? null : hostname,
      alsoSave: by(project, "domain.main", {
        about: main?.hostname ?? new URL(addressesOf(project.name).address).hostname,
      }),
    }),
  );
  return connected(main);
}

/** Gives the main address from now on. */
export async function removeDomain(project: Asked, typed: string) {
  const { mainDomainId } = await openToChange(project);
  const hostname = typed.trim().toLowerCase();
  const domain = await site.system.data.domains.get({ projectId: project.id, hostname });
  if (!domain) {
    const onPage = `${hostname} isn't connected to ${project.name}.`;
    throw refusedOnPage({ reason: `${onPage} \`npx pakshi domain list\` shows what is.`, onPage });
  }
  await limitLooks(project);
  await noted(project, { what: "domain.removed", about: hostname }, async () => {
    foundIn(await openPlatform().removeDomain(project, hostname));
    await site.system.data.domains.delete(domain.id, { forever: true });
  });
  await forgetStopped(project, hostname);
  if (domain.id === mainDomainId) {
    const next = await findNextMain(project.id, hostname);
    await useAsMain(project, next);
    return mainAddressOf(project.name, next);
  }
  return mainAddressOf(project.name, await currentMain(mainDomainId));
}

/** Each look costs up to seven of the requests that all projects share, so this is 4,320 a day. */
const looksAtOnce = 3;

/** Emails and payments lead to a main domain, and its owner can point it elsewhere without a word. */
async function lookAtMain(project: Project, main: Domain) {
  let domain: Domain;
  try {
    domain = await look(project, main);
  } catch (error) {
    // Something else works on the project. There is another look tomorrow.
    if (error instanceof NotNow) return;
    if (!(error instanceof Refused)) throw error;
    domain = await site.system.data.domains.update(main.id, {
      state: "unproven",
      problem: error.reason,
    });
  }
  if (domain.state === "ready") return;
  const next = await findNextMain(project.id, main.hostname);
  await useAsMain(project.id, next, { stopped: main.hostname });
  const address = mainAddressOf(project.name, next);
  for (const to of await listOwners(project.organizationId))
    await site.system.email.send({
      to,
      subject: `${main.hostname} doesn't show ${project.name} any more`,
      text: `Visitors don't reach ${project.name} at ${main.hostname} any more. Its emails and payments now lead to ${address}, where the site works.\n\nThe records that the domain needs, and what Cloudflare says, are here:\n\n${site.url(`/sites/${project.name}/domains`)}\n\nOnce they are right, look again there and make it the main address.`,
    });
}

/** Each one once a day, a few at a time. */
export async function lookAtMainDomains() {
  const { items } = await site.system.data.projects.list({
    where: {
      mainDomainId: { not: null },
      mainSeenAt: { lt: new Date(site.now().getTime() - day) },
      takenOffline: false,
      dataGoesAt: null,
    },
    orderBy: { mainSeenAt: "asc" },
    include: { mainDomain: true },
    limit: looksAtOnce,
  });
  for (const { mainDomain, ...project } of items) {
    // First, so that one that fails each time doesn't keep the others from their turn.
    await site.system.data.projects.update(project.id, { mainSeenAt: site.now() });
    if (mainDomain) await lookAtMain(project, mainDomain);
  }
}

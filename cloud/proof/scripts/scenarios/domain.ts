import { openCloud } from "@repo/cloud-projects";

import { account, bucketKeys, findZone, prefix, token, withText } from "../account.ts";
import type { OpenProject } from "../project.ts";
import { foundBy, online, type Tools, until } from "./scenario.ts";

/**
 * Lets a project connect a hostname. `arishi.dev` has no Cloudflare for SaaS, so Cloudflare refuses
 * the hostname itself, after Pakshi has seen the proof in the DNS and has given the project its claim.
 */
export async function openDomain(
  { installation }: Pick<Tools, "installation">,
  { project, passOn }: OpenProject,
  hostname: string,
) {
  const cloud = openCloud({
    installation: { ...installation, domainsZone: await findZone() },
    account,
    token,
    bucketKeys: bucketKeys ?? { id: "none", secret: "none" },
    fetch: passOn,
  });
  const domain = { hostname, proof: crypto.randomUUID() };
  const { records } = foundBy(await cloud.domainRecords(project, domain));
  const set = async () => {
    try {
      const { state } = foundBy(await cloud.setDomain(project, domain));
      return { isSeen: state !== "unproven", words: state };
    } catch (error) {
      return { isSeen: true, words: String(error) };
    }
  };
  return { records, set };
}

/** How far a customer's domain gets here. */
export async function proveDomain(tools: Tools) {
  const { editions, runtimes, open, say } = tools;
  const project = open("site");
  project.want(online(await project.upload(editions.one), runtimes.first));
  await project.measure();
  const { records, set } = await openDomain(tools, project, `${prefix}-customer.arishi.dev`);
  const { proof, address } = records;
  say("What the customer sets", address);

  await withText(proof.name, "pakshi-project=of-somebody-else", async () => {
    say("With the proof of another project", (await set()).words);
  });
  // The resolver remembers the wrong one for as long as the record said.
  await withText(proof.name, proof.value, async () => {
    const right = await until(set, ({ isSeen }) => isSeen);
    say("With the right one, after", right.seconds, right.answer.words);
  });
}

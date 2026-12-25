import { openCloud } from "@repo/cloud-projects";

import { account, bucketKeys, findZone, prefix, token, withText } from "../account.ts";
import { online, type Tools, until } from "./scenario.ts";

/**
 * How far a customer's domain gets here. `arishi.dev` has no Cloudflare for SaaS, so Cloudflare
 * refuses the hostname itself, after Pakshi has seen the proof in the DNS.
 */
export async function proveDomain(tools: Tools) {
  const { installation, masterSecret, editions, runtimes, open, say } = tools;
  const project = open("site");
  project.want(online(await project.upload(editions.one), runtimes.first));
  await project.measure();
  const cloud = openCloud({
    installation: { ...installation, domainsZone: await findZone() },
    account,
    token,
    masterSecret,
    bucketKeys: bucketKeys ?? { id: "none", secret: "none" },
    fetch: project.passOn,
  });
  const asked = await cloud.domainRecords(project.project, `${prefix}-customer.arishi.dev`);
  if (asked.status !== "done") throw new Error(asked.reason);
  const { proof, address } = asked.records;
  say("What the customer sets", asked.records.address);
  const set = async () => {
    try {
      const answer = await cloud.setDomain(project.project, address.name);
      if (answer.status !== "done") throw new Error(answer.reason);
      return { isSeen: answer.state !== "unproven", words: answer.state };
    } catch (error) {
      // Only then does Pakshi ask for the hostname.
      return { isSeen: true, words: String(error) };
    }
  };

  await withText(proof.name, "pakshi-project=of-somebody-else", async () => {
    say("With the proof of another project", (await set()).words);
  });
  // The resolver remembers the wrong one for as long as the record said.
  await withText(proof.name, proof.value, async () => {
    const right = await until(set, ({ isSeen }) => isSeen);
    say("With the right one, after", right.seconds, right.answer.words);
  });
}

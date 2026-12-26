import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { bucketKeys, prefix, withText } from "../account.ts";
import type { OpenProject } from "../project.ts";
import { openDomain } from "./domain.ts";
import { foundBy, online, type Tools, until } from "./scenario.ts";

/** The first round makes the lease's file, and the others replace it. */
const rounds = 5;

/** Only one of two changes at once may work on a project. */
async function changeAtOnce({ cloud, project }: OpenProject) {
  const change = async (value: string) =>
    (await cloud.setSecret(project, { name: "CRM_KEY", value, reader: "site" })).status;
  const answers: string[] = [];
  for (let round = 0; round < rounds; round += 1)
    answers.push((await Promise.all([change("a"), change("b")])).toSorted().join(" and "));
  return answers;
}

/** Only one of two projects may have a hostname, also if both have proven that it is theirs. */
async function claimAtOnce(tools: Tools, projects: readonly [OpenProject, OpenProject]) {
  const hostname = `${prefix}-claimed.arishi.dev`;
  const [one, other] = [
    await openDomain(tools, projects[0], hostname),
    await openDomain(tools, projects[1], hostname),
  ];
  const { name } = one.records.proof;
  return withText(name, one.records.proof.value, () =>
    withText(name, other.records.proof.value, async () => {
      // Nobody asks before both are there, because a resolver remembers an answer.
      await setTimeout(20_000);
      return until(
        () => Promise.all([one.set(), other.set()]),
        (answers) => answers.every(({ isSeen }) => isSeen),
      );
    }),
  );
}

/**
 * What Pakshi Cloud needs from R2's S3 API: a signed address takes one content only, and of two
 * writers of the same file only one wins. The lease and the claims on domains stand on that.
 */
export async function useTheBucket(tools: Tools) {
  const { editions, runtimes, open, say } = tools;
  const project = open("site");
  const { manifest, files } = editions.one;
  const offer = foundBy(
    await project.cloud.offerBuild(project.project, JSON.parse(JSON.stringify(manifest)), []),
  );
  const [missing] = offer.missing;
  if (!missing) throw new Error("Nothing is missing.");
  const { hash, url, headers } = missing;
  const right = new Uint8Array(files.get(hash) ?? []);
  const send = async (bytes: Uint8Array<ArrayBuffer>, changed = headers) => {
    const answer = await project.passOn(url, {
      method: "PUT",
      headers: changed,
      body: new Blob([bytes]),
    });
    return [answer.status, (await answer.text()).slice(0, 200)];
  };
  const wrong = right.map((byte, index) => (index ? byte : byte ^ 1));
  say(
    bucketKeys
      ? "R2's S3 API answers"
      : "NOT PROVEN: there are no keys for R2's S3 API, so a Worker answers, which checks no signature",
  );
  say("Other bytes of the same size", await send(wrong));
  const itsOwnHash = createHash("sha256").update(wrong).digest("base64");
  if (bucketKeys) {
    say(
      "Other bytes with their own hash",
      await send(wrong, { "x-amz-checksum-sha256": itsOwnHash }),
    );
    say("One byte too much", await send(new Uint8Array([...right, 1])));
  }
  say("The right bytes", await send(right));
  say(`Two secrets at once, ${rounds} times`, await changeAtOnce(project));

  project.want(online(await project.upload(editions.one), runtimes.first));
  let isFirst = true;
  const slowly = await project.converge(async () => {
    // Longer than the 15 seconds after which the lease has to be renewed.
    if (isFirst) await setTimeout(40_000);
    isFirst = false;
  });
  say("A deployment that renews its lease", slowly, (await project.open()).status);

  const other = open("other");
  other.want(online(await other.upload(editions.one), runtimes.first));
  await other.measure();
  say("Two projects that claim one domain at once", await claimAtOnce(tools, [project, other]));
}

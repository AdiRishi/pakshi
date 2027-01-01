import { expect, it } from "vitest";

import { installation } from "../installation.ts";
import { buildOf, foundBy, openWalks } from "../project.ts";

const failed = { level: "error", what: "A handler failed", request: "77aa", error: "TypeError" };

it("reads what broke in a project, and says whose code it was", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  await walks.deploy(buildOf("up"));
  const { sites, runtimes, siteCandidates } = installation;
  const [site = ""] = account.namesIn(sites);
  const [runtime = ""] = account.namesIn(runtimes);
  await (await openWalks(account, "songs-id", "songs")).deploy(buildOf("songs"));
  const [other = ""] = account.namesIn(sites).filter((name) => name !== site);

  const at = account.clock.currentTimeMillisUnsafe();
  await account.wait("1 minute");
  account.logs.push(
    { at, worker: site, namespace: sites, source: failed },
    {
      at: at + 1,
      worker: runtime,
      namespace: runtimes,
      source: { ...failed, what: "A call failed" },
    },
    // Visitors never got this one, and neither did they the other project or installation.
    { at, worker: site, namespace: siteCandidates, source: failed },
    { at, worker: other, namespace: sites, source: failed },
    { at, worker: site, namespace: "another-sites", source: failed },
  );
  const { failures, total } = foundBy(await cloud.findFailures(project, 20));
  expect(total).toBe(2);
  expect(failures.map(({ by, what }) => [by, what])).toEqual([
    ["pakshi", "A call failed"],
    ["site", "A handler failed"],
  ]);
  expect(foundBy(await cloud.findRequest(project, "77aa")).lines).toHaveLength(2);

  account.access.mayReadLogs = false;
  expect(await cloud.findFailures(project, 20)).toEqual({
    status: "refused",
    reason: expect.stringMatching(/"Workers Observability: Read".*host token --name try`/u),
  });
});

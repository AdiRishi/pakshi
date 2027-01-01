import { expect, it } from "vitest";

import { foundBy, openWalks } from "../project.ts";

const review = {
  revision: 0,
  deployment: "observe",
  current: "observe",
  choice: "pilot",
  accountId: "operator",
  reason: "Trial during Friday trading",
  expires: null,
} as const;
const allowed = async () => true;

it("uses the deployed rate bindings and accepts only one change of the reviewed policy", async () => {
  const { cloud } = await openWalks();
  const answers = await Promise.all([
    cloud.changeTraffic("walks", review, allowed),
    cloud.changeTraffic("walks", { ...review, choice: "paused" }, allowed),
  ]);
  expect(answers.map(({ status }) => status).sort()).toEqual(["done", "refused"]);
  const { deployment, sites } = foundBy(await cloud.readTraffic(["walks", "birds"]));
  expect(deployment).toBe("observe");
  expect(sites).toMatchObject([
    {
      name: "walks",
      mode: answers[0].status === "done" ? "pilot" : "paused",
      pending: true,
      policy: { revision: 1, reason: review.reason, previous: { choice: "inherit" } },
    },
    { name: "birds", mode: "observe", pending: false, policy: null },
  ]);
});

it("leaves traffic unverified when a required binding is missing", async () => {
  const { cloudWith, account } = await openWalks();
  const unavailable = cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith("/try-edge/settings"))
      return Response.json({
        success: true,
        errors: [],
        result: { bindings: [{ name: "TRAFFIC", type: "plain_text", text: "observe" }] },
      });
    return account.fetch(request);
  });
  expect(await unavailable.changeTraffic("walks", review, allowed)).toMatchObject({
    status: "refused",
  });
  expect(foundBy(await unavailable.readTraffic(["walks"])).sites[0]).toMatchObject({
    mode: null,
    policy: null,
  });
});

it("does not report a pilot until Edge matches the Engine after an upgrade", async () => {
  const walks = await openWalks();
  walks.useTraffic("pilot");
  const read = async () => foundBy(await walks.cloud.readTraffic(["walks"]));
  expect(await read()).toMatchObject({ deployment: null, sites: [{ mode: null }] });
  walks.useTraffic("observe");
  expect(await read()).toMatchObject({ deployment: "observe", sites: [{ mode: "observe" }] });
});

it("offers the default for undo once the previous exception expires", async () => {
  const { cloud, account } = await openWalks();
  const expires = account.clock.currentTimeMillisUnsafe() + 60_000;
  foundBy(await cloud.changeTraffic("walks", { ...review, expires }, allowed));
  const pause = { ...review, revision: 1, current: "pilot", choice: "paused" } as const;
  foundBy(await cloud.changeTraffic("walks", pause, allowed));
  const read = async () => {
    const [site] = foundBy(await cloud.readTraffic(["walks"])).sites;
    expect.assert(site);
    return site;
  };
  expect((await read()).policy?.previous).toEqual({ choice: "pilot", expires });
  await account.wait("1 minute");
  const undo = (await read()).policy?.previous;
  expect.assert(undo);
  expect(undo).toEqual({ choice: "inherit", expires: null });
  const restore = { ...review, revision: 2, current: "paused", ...undo } as const;
  foundBy(await cloud.changeTraffic("walks", restore, allowed));
  expect((await read()).mode).toBe("observe");
});

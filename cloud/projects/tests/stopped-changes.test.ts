import { expect, it } from "vitest";

import { buildOf, openWalks } from "./project.ts";
import { dieEverywhere, search } from "./stopping.ts";

it.each([{ applied: false }, { applied: true }])(
  "finishes a deletion that stopped anywhere ($applied)",
  async ({ applied }) => {
    const times = await dieEverywhere(async (at) => {
      const walks = await openWalks();
      await walks.deploy(buildOf("one", { search }));
      // The owner has taken the key back, so the Runtime can't delete this one.
      const url = "https://walks.sites.example/pakshi/webhooks/stripe";
      const webhooks = [{ provider: "Stripe", account: "acct_1", url }];
      for (const database of walks.account.databases.values()) database.webhooks = webhooks;
      await walks.cloud.openSource(walks.project);
      walks.want({ state: "deleted" });
      const died = await walks.dieAt(at, applied);
      await walks.forgetTheDead();
      expect(await walks.converge()).toEqual({
        status: "done",
        state: "deleted",
        release: null,
        webhooks,
      });
      const { scripts, databases, buckets, indexes, directory, objects } = walks.account;
      expect([scripts.size, databases.size, indexes.size]).toEqual([0, 0, 0]);
      expect([...directory.keys()]).toEqual(["gone:walks"]);
      expect([...buckets]).toEqual(["try-builds"]);
      expect(walks.account.sources.size).toBe(0);
      // Pakshi's Runtimes are everybody's.
      expect([...objects.keys()].filter((key) => !key.startsWith("runtimes/"))).toEqual([
        "used-names/walks",
      ]);
      return died;
    });
    expect(times).toBeGreaterThan(10);
  },
);

it("never deploys code without a secret that it reads, wherever setting it stopped", async () => {
  const times = await dieEverywhere(async (at) => {
    const walks = await openWalks();
    const secret = { name: "CRM_KEY", value: "a", reader: "site" } as const;
    const died = await walks.dieAt(at, true, (cloud) => cloud.setSecret(walks.project, secret));
    await walks.forgetTheDead();
    const { status } = await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
    const secrets = (await walks.page())?.secrets;
    expect([status, secrets]).toEqual(
      status === "done" ? ["done", { CRM_KEY: "a" }] : ["refused", undefined],
    );
    return died;
  });
  expect(times).toBeGreaterThan(5);
});

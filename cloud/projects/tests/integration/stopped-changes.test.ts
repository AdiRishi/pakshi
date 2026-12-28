import { expect, it } from "vitest";

import { buildOf, foundBy, openWalks } from "../project.ts";
import { interruptions, stopAt } from "../stopping.ts";

const search = { articles: ["title"] };
const site = "/sites/scripts/try-walks";
const candidate = "/site-candidates/scripts/try-walks";
const runtime = "/runtimes/scripts/try-walks--pakshi";
const deployment = interruptions([
  { method: "POST", path: "/ai-search/namespaces/default/instances" },
  { method: "PUT", path: runtime },
  { method: "POST", path: "/deploy/prepare" },
  { method: "PUT", path: candidate },
  { method: "PUT", path: site },
  { method: "POST", path: "/deploy/activate" },
  { method: "PUT", path: "/directory", key: "online:walks" },
]);

for (const launch of ["first launch", "update"]) {
  const writes =
    launch === "first launch"
      ? [...interruptions([{ method: "POST", path: "/r2/buckets" }]), ...deployment]
      : deployment;
  it.each(writes)(
    `finishes the ${launch} interrupted $when $method $path with visitors and jobs on the same release`,
    async (write) => {
      const walks = await openWalks();
      if (launch === "update") foundBy(await walks.deploy(buildOf("old")));
      await walks.wantBuild(buildOf("new", { search }), "second");
      await stopAt(walks, write);
      const page = await walks.page();
      const available = launch === "update" ? ["old", "new"] : [undefined, "new"];
      expect(available).toContain(page?.page);

      await walks.forgetTheDead();
      const result = foundBy(await walks.converge());
      expect(await walks.page()).toMatchObject({
        page: "new",
        trusted: true,
        release: result.release,
      });
      expect(walks.activated()).toBe(result.release);
      expect(walks.account.directory.get("online:walks")).toBe("1");
      expect([walks.account.databases.size, walks.account.buckets.size]).toEqual([1, 2]);
      expect([...walks.account.indexes]).toEqual([
        [
          "try-walks-id-search-1",
          {
            mark: "pakshi-cloud:try-walks-id",
            filters: new Set(["collection", "entry", "language"]),
          },
        ],
      ]);
      expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe("try-walks-id-search-1");
    },
  );
}

it.each(
  interruptions([
    { method: "POST", path: "/deploy/disconnect" },
    { method: "PUT", path: "/builds", key: "used-names/walks" },
    { method: "PUT", path: "/directory", key: "gone:walks" },
    { method: "DELETE", path: "/directory", key: "online:walks" },
    { method: "DELETE", path: site },
    { method: "DELETE", path: candidate },
    { method: "DELETE", path: runtime },
    { method: "DELETE", path: "/instances/try-walks-id-search-1" },
    { method: "POST", path: "/r2/buckets/try-walks-id/jobs" },
    { method: "DELETE", path: "/r2/buckets/try-walks-id" },
    { method: "DELETE", path: "/repos/walks-id" },
    { method: "POST", path: "/r2/buckets/try-builds/jobs" },
  ]),
)(
  "finishes deletion and reports remaining webhooks after stopping $when $method $path",
  async (write) => {
    const walks = await openWalks();
    foundBy(await walks.deploy(buildOf("one", { search })));
    const url = "https://walks.sites.example/pakshi/webhooks/stripe";
    const webhooks = [{ provider: "Stripe", account: "acct_1", url }];
    for (const database of walks.account.databases.values()) database.webhooks = webhooks;
    foundBy(await walks.cloud.openSource(walks.project));
    await walks.wantGone();
    await stopAt(walks, write);
    await walks.forgetTheDead();
    expect(await walks.converge()).toEqual({
      status: "done",
      state: "deleted",
      release: null,
      webhooks,
    });
    expect(foundBy(await walks.cloud.reconcile([]))).toMatchObject({ unknown: [], problems: [] });
    expect(await walks.page()).toBeNull();
    expect(foundBy(await walks.cloud.isNameTaken("walks")).isTaken).toBe(true);
    expect([...walks.account.directory.keys()]).toEqual(["gone:walks"]);
    expect(walks.account.databases.size).toBe(0);
  },
);

it.each([
  { holder: site, status: "refused", page: null },
  {
    holder: candidate,
    status: "done",
    page: { page: "one", trusted: true, release: 1, secrets: { CRM_KEY: "a" } },
  },
])(
  "never publishes a page missing its key after an interrupted secret update on $holder",
  async ({ holder, status, page }) => {
    const walks = await openWalks();
    const secret = { name: "CRM_KEY", value: "a", reader: "site" } as const;
    await stopAt(walks, { method: "PUT", path: holder + "/secrets", when: "after" }, (cloud) =>
      cloud.setSecret(walks.project, secret),
    );
    await walks.forgetTheDead();
    const result = await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
    expect(result.status).toBe(status);
    expect(await walks.page()).toEqual(page);
    foundBy(await walks.cloud.setSecret(walks.project, secret));
    foundBy(await walks.converge());
    expect(await walks.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "a" } });
  },
);

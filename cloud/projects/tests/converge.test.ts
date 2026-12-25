import { expect, it } from "vitest";

import { buildOf, openWalks } from "./project.ts";

const search = { articles: ["title"] };
const online = (page: string, release: number) => ({ page, release, secrets: {}, trusted: true });
const done = (release: number | null) => ({ status: "done", release });

it("deploys a project, changes it and goes back", async () => {
  const walks = await openWalks();
  expect(await walks.cloud.isNameTaken("walks")).toBe(false);
  expect(await walks.deploy(buildOf("one"))).toEqual(done(1));
  expect(await walks.page()).toEqual(online("one", 1));
  expect(await walks.cloud.isNameTaken("walks")).toBe(true);
  expect([...walks.account.directory]).toEqual(["project:walks"]);

  expect(await walks.deploy(buildOf("two"), "second")).toEqual(done(2));
  expect(await walks.page()).toEqual(online("two", 2));
  // A page of the first release can still be open in a browser.
  expect(walks.account.visit("walks", "/assets/one.js").status).toBe(200);

  expect(await walks.deploy(buildOf("one"), "second")).toEqual(done(3));
  expect(await walks.page()).toEqual(online("one", 3));
  expect(walks.activated()).toBe(3);
  expect(await walks.converge()).toEqual(done(3));
});

/** Runs something for a process that dies at the first request, at the second, and so on. */
async function dieEverywhere(dieAt: (at: number) => Promise<boolean>) {
  const died = await Promise.all(Array.from({ length: 80 }, (_, index) => dieAt(index + 1)));
  expect(died.filter(Boolean).length).toBeGreaterThan(10);
  // Otherwise there are requests at which nobody has died yet.
  expect(died.at(-1)).toBe(false);
}

it.each([
  { first: true, applied: false },
  { first: true, applied: true },
  { first: false, applied: false },
  { first: false, applied: true },
])("finishes a deployment that stopped anywhere ($first, $applied)", async (when) => {
  await dieEverywhere(async (at) => {
    const walks = await openWalks();
    if (!when.first) await walks.deploy(buildOf("old"));
    await walks.wantBuild(buildOf("new", { search }), "second");
    const died = await walks.dieAt(at, when.applied);
    // Before a first deployment there is nothing to show.
    const nothing = when.first ? "new" : "nothing";
    expect((await walks.page())?.page ?? nothing).toMatch(/^(?:old|new)$/u);

    expect(await walks.converge(), `stopped at request ${at}`).toMatchObject({ status: "done" });
    expect(await walks.page()).toMatchObject({ page: "new", trusted: true });
    expect((await walks.page())?.release).toBe(walks.activated());
    expect([walks.account.databases.size, walks.account.buckets.size]).toEqual([2, 2]);
    expect([...walks.account.indexes]).toEqual([
      [
        "try-walks-id-search-1",
        { mark: "pakshi:try-walks-id", filters: new Set(["collection", "entry"]) },
      ],
    ]);
    expect(walks.boundTo("VECTORS")?.index_name).toBe("try-walks-id-search-1");
    return died;
  });
});

it("keeps the search of a project for the builds before", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one", { search }));
  const database = walks.boundTo("SEARCH")?.id;
  await walks.deploy(buildOf("two"), "second");
  expect(walks.boundTo("SEARCH")?.id).toBe(database);
  expect(walks.boundTo("AI")).toBeDefined();
});

it("gives Studio to the Runtime, and keeps its scripts for open pages", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"), "first");
  expect((await walks.askRuntime("/studio/index.html")).status).toBe(200);
  await walks.deploy(buildOf("one"), "second");
  const status = async (path: string) => (await walks.askRuntime(path)).status;
  expect(await status("/studio/assets/second.js")).toBe(200);
  expect(await status("/studio/assets/first.js")).toBe(200);
});

it("tells the Runtime the project's own domain", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
  walks.wantDomain("www.walks.example");
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://www.walks.example");
});

it("lets somebody else give orders to the live Runtime", async () => {
  const walks = await openWalks();
  expect(await walks.cloud.openLiveRuntime(walks.project)).toHaveProperty("refused");
  await walks.deploy(buildOf("one"));
  const door = await walks.cloud.openLiveRuntime(walks.project);
  if ("refused" in door) throw new Error(door.refused);
  const { url, headers } = door;
  expect(url).toBe("https://walks.studio.example");
  expect((await walks.askRuntime("/deploy/backup", { headers })).status).toBe(200);
  expect((await walks.askRuntime("/deploy/backup")).status).toBe(404);
});

it("lets two runs work on one project at once", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantBuild(buildOf("two"));
  const outcomes = await Promise.all([walks.converge(), walks.converge()]);
  expect(outcomes.map(({ status }) => status)).toContain("done");
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "two", release: walks.activated() });
});

it("goes on with what is wanted now, and stops for a run that took over", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantBuild(buildOf("two"));
  walks.account.before("/deploy/prepare", async () => {
    await walks.wantBuild(buildOf("three"));
  });
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "three" });

  await walks.wantBuild(buildOf("four"));
  walks.account.before("/deploy/prepare", async () => walks.want(null));
  expect(await walks.converge()).toMatchObject({ status: "later" });
  expect(await walks.page()).toMatchObject({ page: "three" });
});

it.each([
  ["throw", "It can't start."],
  ["broken page", "can't show its pages"],
])("keeps the live release if the new one fails (%s)", async (code, words) => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const outcome = await walks.deploy(buildOf(code));
  expect(outcome).toEqual({ status: "refused", reason: expect.stringContaining(words) });
  expect(await walks.page()).toEqual(online("one", 1));
  expect(walks.activated()).toBe(1);
});

it("asks for a secret before it changes anything, and keeps it from then on", async () => {
  const walks = await openWalks();
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  expect(await walks.deploy(build("one"))).toEqual({
    status: "refused",
    reason: expect.stringContaining("pakshi secret set CRM_KEY"),
  });
  expect(walks.account.databases.size).toBe(0);

  await walks.cloud.setSecret(walks.project, { name: "CRM_KEY", value: "a", reader: "site" });
  expect(await walks.converge()).toEqual(done(1));
  expect(await walks.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "a" } });
  await walks.cloud.setSecret(walks.project, { name: "CRM_KEY", value: "b", reader: "site" });
  await walks.deploy(build("two"));
  expect(await walks.page()).toMatchObject({ page: "two", secrets: { CRM_KEY: "b" } });

  walks.want({ state: "offline" });
  expect(await walks.converge()).toEqual(done(null));
  expect(walks.account.visit("walks").status).toBe(503);
  expect(walks.account.directory.size).toBe(0);
  await walks.deploy(build("two"));
  expect(await walks.page()).toMatchObject({ page: "two", secrets: { CRM_KEY: "b" } });
});

it("asks for the keys of a payment provider before visitors get the build", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const selling = buildOf("two", { payments: { currencies: { GBP: "stripe" } } });
  expect(await walks.deploy(selling)).toEqual({
    status: "refused",
    reason: expect.stringContaining("pakshi secret set STRIPE_SECRET_KEY"),
  });
  expect(await walks.page()).toEqual(online("one", 1));

  const key = { name: "STRIPE_SECRET_KEY", value: "sk_1", reader: "runtime" } as const;
  await walks.cloud.setSecret(walks.project, key);
  expect(await walks.converge()).toMatchObject({ status: "done" });
  // The site's own code never gets it.
  expect(await walks.page()).toMatchObject({ page: "two", secrets: {} });
});

it("deletes a secret everywhere, and refuses names that it can't keep", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  for (const name of ["crm-key", "SEARCH"])
    expect(await cloud.setSecret(project, { name, value: "a", reader: "site" })).toHaveProperty(
      "refused",
    );
  await cloud.setSecret(project, { name: "CRM_KEY", value: "a", reader: "site" });
  await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toBe(true);
  expect(await walks.page()).toEqual(online("one", 1));
  expect(await cloud.listSecrets(project)).toEqual({ site: [], runtime: [] });
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toBe(false);
});

it("goes on later when Cloudflare takes few more requests", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantBuild(buildOf("two"));
  walks.account.allowRequests(50);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  expect(await walks.page()).toEqual(online("one", 1));
  walks.account.allowRequests(1200);
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "two" });
});

it.each([{ applied: false }, { applied: true }])(
  "finishes a deletion that stopped anywhere ($applied)",
  async ({ applied }) => {
    await dieEverywhere(async (at) => {
      const walks = await openWalks();
      await walks.deploy(buildOf("one", { search }));
      walks.want({ state: "deleted" });
      const died = await walks.dieAt(at, applied);
      expect(await walks.converge()).toEqual(done(null));
      const { scripts, databases, buckets, indexes, directory, objects } = walks.account;
      expect([scripts.size, databases.size, indexes.size, directory.size]).toEqual([0, 0, 0, 0]);
      expect([...buckets]).toEqual(["try-builds"]);
      // Pakshi's Runtimes are everybody's.
      expect([...objects.keys()].filter((key) => !key.startsWith("runtimes/"))).toEqual([]);
      return died;
    });
  },
);

it("never touches a project with the same name, and finds what has no record", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one", { search }));
  const other = await openWalks(walks.account, "other-id");
  expect(await other.deploy(buildOf("theirs"))).toEqual({
    status: "refused",
    reason: expect.stringContaining("belongs to another project"),
  });
  const secret = { name: "CRM_KEY", value: "theirs", reader: "site" } as const;
  expect(await other.cloud.setSecret(other.project, secret)).toHaveProperty("refused");
  other.want({ state: "deleted" });
  expect(await other.converge()).toMatchObject({ status: "refused" });
  expect(await walks.page()).toEqual(online("one", 1));

  const { unknown, missing } = await walks.cloud.reconcile([
    { ...other.project, online: true },
    { id: "songs-id", name: "songs", online: false },
  ]);
  expect(unknown.map(({ kind, owner }) => [kind, owner])).toEqual(
    [
      "site",
      "runtime",
      "candidate",
      "candidate",
      "database",
      "search database",
      "bucket",
      "search index",
    ].map((kind) => [kind, "walks-id"]),
  );
  expect(missing.map(({ kind }) => kind)).toEqual(["site", "runtime", "database", "bucket"]);
  const record = { ...walks.project, online: true };
  expect(await walks.cloud.reconcile([record])).toEqual({ unknown: [], missing: [] });
});

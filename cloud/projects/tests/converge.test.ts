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
  expect([...walks.account.directory.keys()]).toEqual(["project:walks"]);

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
  let at = 1;
  while (await dieAt(at)) at += 1;
  expect(at).toBeGreaterThan(10);
}

it("waits a minute for a run that died, and then goes on without it", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one"));
  expect(await walks.dieAt(20, false)).toBe(true);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  await walks.forgetTheDead();
  expect(await walks.converge()).toMatchObject({ status: "done" });
});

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
    await walks.forgetTheDead();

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
  expect(await walks.cloud.openLiveRuntime(walks.project)).toMatchObject({ status: "refused" });
  await walks.deploy(buildOf("one"));
  const door = await walks.cloud.openLiveRuntime(walks.project);
  if (door.status !== "done") throw new Error("There is no Runtime.");
  const { url, headers } = door;
  expect(url).toBe("https://walks.studio.example");
  expect((await walks.askRuntime("/deploy/backup", { headers })).status).toBe(200);
  expect((await walks.askRuntime("/deploy/backup")).status).toBe(404);
});

it("does one thing after the other for a project", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  const secret = (value: string) =>
    cloud.setSecret(project, { name: "CRM_KEY", value, reader: "site" });
  await secret("a");
  await walks.wantBuild(buildOf("one", { secrets: ["CRM_KEY"] }));
  const meanwhile: { readonly status: string }[] = [];
  walks.account.before("/deploy/prepare", async () => {
    meanwhile.push(
      await secret("b"),
      await cloud.deleteSecret(project, "CRM_KEY"),
      await walks.converge(),
    );
  });
  expect(await walks.converge()).toEqual(done(1));
  expect(meanwhile.map(({ status }) => status)).toEqual(["later", "later", "later"]);
  expect(await walks.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "a" } });
  expect(await secret("b")).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "b" } });
});

it("doesn't ask Cloudflare's API for each file of a build", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one", {}, { scripts: 300 }));
  const before = walks.account.countRequests();
  expect(await walks.converge()).toEqual(done(1));
  // All projects together have 1,200 in five minutes.
  expect(walks.account.countRequests() - before).toBeLessThan(60);
});

it("gives a deployed site the bindings of a newer Pakshi Cloud", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const { scripts } = walks.account;
  const live = scripts.get("sites/walks")!;
  const tags = live.tags.map((tag) => tag.replace(/^settings.*/u, "settings=earlier"));
  scripts.set("sites/walks", { ...live, tags });
  expect(await walks.converge()).toEqual(done(2));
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
  // Cloudflare itself starts it once.
  ["foo()", "Uncaught ReferenceError: foo is not defined"],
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

it("brings a site online without its payment keys, and never shows them to its code", async () => {
  const walks = await openWalks();
  const selling = buildOf("one", { payments: { currencies: { GBP: "stripe" } } });
  expect(await walks.deploy(selling)).toEqual(done(1));

  const key = { name: "STRIPE_SECRET_KEY", value: "sk_1", reader: "runtime" } as const;
  await walks.cloud.setSecret(walks.project, key);
  expect(await walks.converge()).toEqual(done(2));
  expect(await walks.page()).toMatchObject({ page: "one", secrets: {} });
});

it("connects a payment company again once its key has a new value", async () => {
  const walks = await openWalks();
  const setKey = (value: string) =>
    walks.cloud.setSecret(walks.project, { name: "STRIPE_SECRET_KEY", value, reader: "runtime" });
  await setKey("sk_1");
  await walks.deploy(buildOf("one", { payments: { currencies: { GBP: "stripe" } } }));
  const before = walks.connectedBy();
  await setKey("sk_2");
  await walks.converge();
  expect(walks.boundTo("STRIPE_SECRET_KEY")?.text).toBe("sk_2");
  // An isolate that still has the old key has the old version.
  expect(walks.connectedBy()).not.toBe(before);
  expect(walks.connectedBy()).toBe(walks.boundTo("VERSION")?.json?.id);

  // Nothing has changed since.
  expect(await walks.converge()).toEqual(done(2));
});

it("never deploys code without a secret that it reads, wherever setting it stopped", async () => {
  await dieEverywhere(async (at) => {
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
});

it("deletes a secret everywhere, and refuses names that it can't keep", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  for (const name of ["crm-key", "SEARCH"])
    expect(await cloud.setSecret(project, { name, value: "a", reader: "site" })).toMatchObject({
      status: "refused",
    });
  await cloud.setSecret(project, { name: "CRM_KEY", value: "a", reader: "site" });
  await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toEqual({ status: "done", found: true });
  expect(await walks.page()).toEqual(online("one", 1));
  expect(await cloud.listSecrets(project)).toEqual({ site: [], runtime: [] });
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toEqual({ status: "done", found: false });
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
      await walks.forgetTheDead();
      expect(await walks.converge()).toEqual(done(null));
      const { scripts, databases, buckets, indexes, directory, objects } = walks.account;
      expect([scripts.size, databases.size, indexes.size]).toEqual([0, 0, 0]);
      expect([...directory.keys()]).toEqual(["gone:walks"]);
      expect([...buckets]).toEqual(["try-builds"]);
      // Pakshi's Runtimes are everybody's.
      expect([...objects.keys()].filter((key) => !key.startsWith("runtimes/"))).toEqual([
        "used-names/walks",
      ]);
      return died;
    });
  },
);

it("deletes a large project in several runs", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  walks.want({ state: "deleted" });
  walks.account.deleteSlowly(true);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  walks.account.deleteSlowly(false);
  expect(await walks.converge()).toEqual(done(null));
});

it("never gives away the name of a deleted project", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  walks.want({ state: "deleted" });
  await walks.converge();
  expect(await walks.cloud.isNameTaken("walks")).toBe(true);
  const later = await openWalks(walks.account, "later-id");
  const refused = { status: "refused", reason: expect.stringContaining("was deleted") };
  expect(await later.deploy(buildOf("theirs"))).toEqual(refused);
  const secret = { name: "CRM_KEY", value: "theirs", reader: "site" } as const;
  expect(await later.cloud.setSecret(later.project, secret)).toEqual(refused);
  expect(walks.account.scripts.size).toBe(0);
});

it("never touches a project with the same name, and finds what has no record", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one", { search }));
  const other = await openWalks(walks.account, "other-id");
  expect(await other.deploy(buildOf("theirs"))).toEqual({
    status: "refused",
    reason: expect.stringContaining("belongs to another project"),
  });
  const secret = { name: "CRM_KEY", value: "theirs", reader: "site" } as const;
  expect(await other.cloud.setSecret(other.project, secret)).toMatchObject({ status: "refused" });
  other.want({ state: "deleted" });
  expect(await other.converge()).toMatchObject({ status: "refused" });
  expect(await walks.page()).toEqual(online("one", 1));

  const { unknown, missing } = await walks.cloud.reconcile([
    { ...other.project, wanted: walks.wanted() },
    { id: "songs-id", name: "songs", wanted: { state: "offline" } },
  ]);
  expect(unknown.map(({ kind, owner }) => [kind, owner])).toEqual(
    [
      "site",
      "runtime",
      "site candidate",
      "runtime candidate",
      "database",
      "search database",
      "bucket",
      "search index",
    ].map((kind) => [kind, "walks-id"]),
  );
  expect(missing.map(({ kind }) => kind)).toEqual(["site", "runtime", "database", "bucket"]);
  const find = () => walks.cloud.reconcile([{ ...walks.project, wanted: walks.wanted() }]);
  expect(await find()).toEqual({ unknown: [], missing: [], behind: [] });
  await walks.wantBuild(buildOf("two"));
  expect((await find()).behind).toEqual(["walks"]);
});

import { setTimeout } from "node:timers/promises";

import { expect, it } from "vitest";

import { scriptOf } from "./fake-cloud.ts";
import { buildOf, foundBy, openWalks, runtimeOf, sha256 } from "./project.ts";

const search = { articles: ["title"] };
const online = (page: string, release: number) => ({ page, release, secrets: {}, trusted: true });
const done = (release: number) => ({
  status: "done",
  state: "online",
  release,
  payments: [],
  isEverywhere: true,
});

it("deploys a project, changes it and goes back", async () => {
  const walks = await openWalks();
  const isTaken = async () => foundBy(await walks.cloud.isNameTaken("walks")).isTaken;
  expect(await isTaken()).toBe(false);
  expect(await walks.deploy(buildOf("one"))).toEqual(done(1));
  expect(await walks.page()).toEqual(online("one", 1));
  expect(await isTaken()).toBe(true);
  expect(walks.boundTo("LOCATION_HINT")?.text).toBe("oc");
  expect([...walks.account.directory.keys()]).toEqual(["online:walks"]);

  expect(await walks.deploy(buildOf("two"), "second")).toEqual(done(2));
  expect(await walks.page()).toEqual(online("two", 2));
  // A page of the first release can still be open in a browser.
  expect(walks.account.visit("walks", "/assets/one.js").status).toBe(200);

  expect(await walks.deploy(buildOf("one"), "second")).toEqual(done(3));
  expect(await walks.page()).toEqual(online("one", 3));
  expect(walks.activated()).toBe(3);
  expect(await walks.converge()).toEqual(done(3));
});

it("waits a minute for a run that died, and then goes on without it", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one"));
  expect(await walks.dieAt(20, false)).toBe(true);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  await walks.forgetTheDead();
  expect(await walks.converge()).toMatchObject({ status: "done" });
});

it("keeps the search of a project for the builds before", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one", { search }));
  const index = walks.boundTo("AI_SEARCH")?.instance_name;
  expect(index).toBeDefined();
  await walks.deploy(buildOf("two"), "second");
  expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe(index);
  expect(walks.boundTo("AI")).toBeDefined();
});

it("runs the modules that the site of a project added, until another site is live", async () => {
  const walks = await openWalks();
  walks.approveRuntimeAdditions(sha256("the module follow"), sha256("the module count"));
  await walks.deploy(buildOf("one", {}, { added: "the module follow" }));
  expect(walks.addedModules()).toBe("the module follow");
  expect((await walks.askRuntime("/studio/index.html")).status).toBe(200);
  const broken = await walks.deploy(buildOf("broken page", {}, { added: "the module count" }));
  expect(broken).toMatchObject({ status: "refused" });
  expect(walks.addedModules()).toBe("the module follow");
  await walks.deploy(buildOf("two", {}, { added: "the module count" }));
  expect(walks.addedModules()).toBe("the module count");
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
  // Anybody could otherwise get the links with which the site's visitors sign in.
  walks.wantDomain("www.walks.example");
  expect(await walks.converge()).toMatchObject({ status: "refused" });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
  await walks.connect("www.walks.example");
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://www.walks.example");
});

it("lets somebody else give orders to the live Runtime", async () => {
  const walks = await openWalks();
  const open = (purpose: "import" | "backup") =>
    walks.cloud.openDoor(walks.project, purpose, "ann");
  expect(await open("backup")).toMatchObject({ status: "refused" });
  await walks.deploy(buildOf("one"));
  const { url, headers } = foundBy(await open("backup"));
  expect(url).toBe("https://walks--studio.sites.example");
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
  const live = scripts.get(scriptOf.site("sites", "walks"))!;
  const tags = live.tags.map((tag) => tag.replace(/^settings.*/u, "settings=earlier"));
  scripts.set(scriptOf.site("sites", "walks"), { ...live, tags });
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
  expect(outcome).toMatchObject({ status: "refused", reason: expect.stringContaining(words) });
  expect(await walks.page()).toEqual(online("one", 1));
  expect(walks.activated()).toBe(1);
});

it("gives no empty database to a project whose records are in D1", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const [key, runtime] =
    [...walks.account.scripts].find(([name]) => name.endsWith(scriptOf.runtime("walks"))) ?? [];
  if (!key || !runtime) throw new Error("The project has no Runtime.");
  // As it was before the databases moved into objects.
  walks.account.scripts.set(key, { ...runtime, migrationTag: null, classes: [] });
  expect(await walks.deploy(buildOf("two"), "second")).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("don't come along"),
  });
  expect(await walks.page()).toMatchObject({ page: "one", release: 1 });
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

  walks.want({ state: "offline", goesAt: null });
  expect(await walks.converge()).toEqual({ status: "done", state: "offline", release: null });
  expect(walks.account.visit("walks").status).toBe(503);
  expect(walks.account.directory.size).toBe(0);
  const rests = () => Array.from(walks.account.databases.values(), ({ isResting }) => isResting);
  expect(rests()).toEqual([true]);
  await walks.deploy(build("two"));
  expect(rests()).toEqual([false]);
  expect(await walks.page()).toMatchObject({ page: "two", secrets: { CRM_KEY: "b" } });
});

it("brings a site online without its payment keys, and never shows them to its code", async () => {
  const walks = await openWalks();
  const selling = buildOf("one", { payments: { currencies: { GBP: "stripe" } } });
  const waitsFor = (...keys: readonly string[]) => [{ title: "Stripe", currencies: ["GBP"], keys }];
  expect(await walks.deploy(selling)).toEqual({
    ...done(1),
    payments: waitsFor("STRIPE_ACCOUNT", "STRIPE_SECRET_KEY"),
  });

  const key = { name: "STRIPE_SECRET_KEY", value: "sk_1", reader: "runtime" } as const;
  await walks.cloud.setSecret(walks.project, key);
  expect(await walks.converge()).toEqual({ ...done(2), payments: waitsFor("STRIPE_ACCOUNT") });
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
  expect(await walks.converge()).toMatchObject({ release: 2 });
});

it("deletes a secret everywhere, and refuses names that it can't keep", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  for (const name of ["crm-key", "OBJECT"])
    expect(await cloud.setSecret(project, { name, value: "a", reader: "site" })).toMatchObject({
      status: "refused",
    });
  await cloud.setSecret(project, { name: "CRM_KEY", value: "a", reader: "site" });
  await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toEqual({
    status: "done",
    readers: ["site"],
  });
  expect(await walks.page()).toEqual(online("one", 1));
  expect(await cloud.listSecrets(project)).toMatchObject({ site: [], runtime: [] });
  expect(await cloud.deleteSecret(project, "CRM_KEY")).toEqual({ status: "done", readers: [] });
});

it("completes the secrets of a build at once, and replaces none that is there", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  const site = buildOf("one", { secrets: ["CRM_KEY", "MAP_KEY"] });
  const { build } = await walks.upload(site);
  const secret = (name: string, value: string) => ({ name, value, reader: "site" }) as const;
  const complete = (...secrets: readonly ReturnType<typeof secret>[]) =>
    cloud.completeSecrets(project, build, secrets);

  expect(await complete(secret("CRM_KEY", "a"))).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("also needs MAP_KEY"),
  });
  await cloud.setSecret(project, secret("MAP_KEY", "theirs"));
  expect(await complete(secret("CRM_KEY", "a"), secret("MAP_KEY", "mine"))).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("doesn't wait for MAP_KEY"),
  });
  expect(await cloud.listSecrets(project, build)).toMatchObject({
    missing: [{ name: "CRM_KEY" }],
  });
  const both = await Promise.all([
    complete(secret("CRM_KEY", "b")),
    complete(secret("CRM_KEY", "c")),
  ]);
  expect(both.filter(({ status }) => status === "done")).toHaveLength(1);
  await walks.deploy(site);
  const kept = both[0]?.status === "done" ? "b" : "c";
  expect(await walks.page()).toMatchObject({ secrets: { CRM_KEY: kept, MAP_KEY: "theirs" } });
});

it("says which secrets a build still needs, and what for", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  const { build } = await walks.upload(
    buildOf("one", {
      secrets: ["CRM_KEY", "MAP_KEY"],
      payments: { currencies: { GBP: "stripe" } },
    }),
  );
  await cloud.setSecret(project, { name: "MAP_KEY", value: "a", reader: "site" });
  await cloud.setSecret(project, { name: "STRIPE_ACCOUNT", value: "a", reader: "runtime" });
  expect(await cloud.listSecrets(project, build)).toEqual({
    status: "done",
    site: ["MAP_KEY"],
    runtime: ["STRIPE_ACCOUNT"],
    missing: [
      { name: "CRM_KEY", reader: "site", company: null },
      { name: "STRIPE_SECRET_KEY", reader: "runtime", company: "Stripe" },
    ],
    companies: [],
  });
  await cloud.setSecret(project, { name: "STRIPE_SECRET_KEY", value: "a", reader: "runtime" });
  // From now on, somebody's account gets the money.
  expect(await cloud.listSecrets(project, build)).toMatchObject({ companies: ["Stripe"] });
});

it("leaves the last requests of Cloudflare's limit to others, whatever is asked", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantBuild(buildOf("two"));
  walks.account.allowRequests(50);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  expect(await walks.page()).toEqual(online("one", 1));
  const { cloud, project } = walks;
  const before = walks.account.countRequests();
  const answers = await Promise.all([
    cloud.setDomain(project, { hostname: "www.walks.example", proof: "of-walks" }),
    cloud.setSecret(project, { name: "CRM_KEY", value: "a", reader: "site" }),
    cloud.isNameTaken("songs"),
    cloud.listSecrets(project),
    cloud.linkForOwner(project, { email: "ada@walks.example", askedBy: "tom@walks.example" }),
    cloud.reconcile([]),
  ]);
  expect(new Set(answers.map(({ status }) => status))).toEqual(new Set(["later"]));
  expect(walks.account.countRequests()).toBe(before);

  walks.account.allowRequests(1200);
  await walks.account.wait("5 minutes");
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "two" });
});

it("deletes a large project in several runs", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantGone();
  walks.account.deleteSlowly(true);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  walks.account.deleteSlowly(false);
  expect(await walks.converge()).toMatchObject({ status: "done", state: "deleted" });
});

it("leaves nothing of a project behind if Cloudflare deletes it slowly", async () => {
  const { account, project, record, cloudWith, ...walks } = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantGone();
  const cloud = cloudWith(async (input, init) => {
    const answer = await account.fetch(input, init);
    if (new Request(input).url.endsWith("/jobs")) {
      await account.wait("16 seconds");
      // Whatever else happens to the project then.
      await setTimeout(50);
    }
    return answer;
  });
  expect(await cloud.converge(project, record)).toMatchObject({ state: "deleted" });
  expect(foundBy(await cloud.reconcile([])).unknown).toEqual([]);
});

it("deletes a project whose Runtime doesn't answer, and says that it may have webhooks", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  walks.account.silenceRuntimes();
  await walks.wantGone();
  expect(await walks.converge()).toMatchObject({ status: "done", webhooks: null });
  expect([walks.account.scripts.size, walks.account.databases.size]).toEqual([0, 0]);
});

it("changes nothing for a record that is older than Cloudflare", async () => {
  const outdated = { status: "done", state: "outdated", release: null };
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.deploy(buildOf("two"));
  await walks.wantBuild(buildOf("one"));
  walks.forgetReleases(1);
  expect(await walks.converge()).toEqual(outdated);
  walks.want({ state: "offline", goesAt: null });
  expect(await walks.converge()).toEqual(outdated);
  expect(await walks.page()).toMatchObject({ page: "two" });
});

it("deletes no data after somebody has brought the project back, also if it never went online", async () => {
  const outdated = { status: "done", state: "outdated", release: null };
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const gone = { state: "deleted", goesAt: 1 } as const;
  walks.want({ state: "offline", goesAt: 1 });
  await walks.converge();
  walks.want({ state: "offline", goesAt: null });
  await walks.converge();
  walks.want(gone);
  expect(await walks.converge()).toEqual(outdated);

  walks.want({ state: "offline", goesAt: 1 });
  await walks.converge();
  await walks.wantBuild(buildOf("broken page"));
  expect(await walks.converge()).toMatchObject({ status: "refused" });
  walks.want(gone);
  expect(await walks.converge()).toEqual(outdated);
  expect(walks.account.databases.size).toBe(1);
});

it("never gives away the name of a deleted project", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await walks.wantGone();
  await walks.converge();
  expect(await walks.cloud.isNameTaken("walks")).toMatchObject({ isTaken: true });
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
  await walks.connect("www.walks.example");
  await walks.cloud.openSource(walks.project);
  const other = await openWalks(walks.account, "other-id");
  expect(await other.deploy(buildOf("theirs"))).toEqual({
    status: "refused",
    reason: expect.stringContaining("belongs to another project"),
  });
  const secret = { name: "CRM_KEY", value: "theirs", reader: "site" } as const;
  expect(await other.cloud.setSecret(other.project, secret)).toMatchObject({ status: "refused" });
  other.want({ state: "deleted", goesAt: 1 });
  expect(await other.converge()).toMatchObject({ status: "refused" });
  expect(await walks.page()).toEqual(online("one", 1));

  const { unknown, missing } = foundBy(
    await walks.cloud.reconcile([
      { ...other.project, wanted: walks.wanted() },
      { id: "songs-id", name: "songs", wanted: { state: "offline", goesAt: null, known: 0 } },
    ]),
  );
  expect(unknown.map(({ kind, owner }) => [kind, owner])).toEqual(
    [
      "site",
      "runtime",
      "site candidate",
      "bucket",
      "search index",
      "builds",
      "source",
      "domain",
      "hostname",
      "domain claim",
    ].map((kind) => [kind, "walks-id"]),
  );
  expect(missing).toMatchObject([{ things: ["site", "runtime", "bucket"] }]);
  const find = () => walks.cloud.reconcile([{ ...walks.project, wanted: walks.wanted() }]);
  // The other project never got further than uploading its build.
  const builds = { kind: "builds", name: "other-id", owner: "other-id" };
  expect(await find()).toMatchObject({ unknown: [builds], missing: [], behind: [] });
  await walks.wantBuild(buildOf("two"));
  const behind = [{ name: "walks", seen: { live: { release: 1 } } }];
  expect(await find()).toMatchObject({ behind, problems: [] });
  walks.account.forbidArtifacts();
  expect(await find()).toMatchObject({
    behind,
    problems: [expect.stringContaining("Artifacts: Edit")],
  });
});

it("replaces a live Runtime that answers nothing any more", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("old"), "first");
  const first = runtimeOf("first").version;
  const fetch: typeof walks.account.fetch = async (input, init) => {
    const request = new Request(input, init);
    const [database] = walks.account.databases.values();
    const { pathname } = new URL(request.url);
    // The object gives the new release its own version, also when it goes live.
    const asked =
      pathname === "/deploy/activate"
        ? null
        : (request.headers.get("Pakshi-Version") ?? database?.liveRuntime ?? first);
    return pathname.startsWith("/deploy/") && asked === first
      ? new Response("broken", { status: 500 })
      : walks.account.fetch(request);
  };
  await walks.wantBuild(buildOf("new"), "second");
  await walks.cloudWith(fetch).converge(walks.project, walks.record);
  expect(await walks.page()).toMatchObject({ page: "new" });
  expect(walks.activated()).toBe(2);
});

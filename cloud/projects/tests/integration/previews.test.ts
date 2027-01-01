import { liveModulesOf } from "@repo/testing/cloudflare";
import { assert, expect, it } from "vitest";

import { scriptOf } from "../fake-cloud.ts";
import { buildOf, foundBy, openWalks, readPage, sha256 } from "../project.ts";
import { stopAt } from "../stopping.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

const record = { claim: async () => {}, note: async () => {} };
const order = async ({ cloud, account }: Walks, build: string) => ({
  build,
  runtime: await cloud.previewRuntime(),
  until: new Date(account.clock.currentTimeMillisUnsafe() + 600_000),
});
const preview = async (walks: Walks, page: string, added?: string) => {
  const { build } = await walks.upload(buildOf(page, {}, { added }));
  return foundBy(await walks.cloud.putPreview(walks.project, await order(walks, build), record));
};

it("keeps both reviews open before launch with independent releases, files, modules and Studio", async () => {
  const walks = await openWalks();
  const { account, project } = walks;
  const first = "export default { version: 1 };";
  const second = "export default { version: 2 };";
  walks.approveRuntimeAdditions(sha256(first), sha256(second));
  const [one, two] = await Promise.all([
    preview(walks, "tea", first),
    preview(walks, "coffee", second),
  ]);
  expect(one.address).not.toBe(two.address);
  expect(one.studio).not.toBe(two.studio);
  expect(await walks.page()).toBeNull();
  const buckets = new Set<string>();
  for (const [review, page, modules] of [
    [one, "tea", first],
    [two, "coffee", second],
  ] as const) {
    expect(review.problem).toBeNull();
    expect(await readPage(await account.fetch(review.address))).toEqual({
      page,
      release: 1,
      trusted: true,
      secrets: {},
    });
    expect((await account.fetch(review.address + "/assets/" + page + ".js")).ok).toBe(true);
    const name = new URL(review.address).hostname.split(".")[0];
    assert.isDefined(name);
    const key = scriptOf.runtime(name);
    const runtime = account.scripts.get(key);
    const database = account.databases.get(key);
    assert.isDefined(runtime);
    assert.isDefined(database);
    expect(database.live).toBe(1);
    expect(liveModulesOf(runtime, database)).toBe(modules);
    const bucket = runtime.bindings.find(({ name }) => name === "FILES")?.bucket_name;
    assert.isDefined(bucket);
    expect(account.buckets.has(bucket)).toBe(true);
    buckets.add(bucket);
    expect(foundBy(await walks.cloud.previewEmails(project, review.id, 0)).emails).toEqual([]);
    const link = foundBy(await walks.cloud.previewLink(project, review.id, "owner@example.org"));
    expect(new URL(link.url).origin).toBe(review.studio);
  }
  expect(buckets.size).toBe(2);
  foundBy(await walks.cloud.endPreview(project, one.id));
  expect((await account.fetch(one.address)).status).toBe(404);
  expect((await account.fetch(two.address)).status).toBe(200);
  expect(account.databases.size).toBe(1);
  expect(account.buckets.size).toBe(2);
});

it("retains both original offers for deployment after newer uploads", async () => {
  const walks = await openWalks();
  const one = await preview(walks, "tea");
  const two = await preview(walks, "coffee");
  for (let index = 0; index < 12; index++) await walks.upload(buildOf(`later-${index}`));
  walks.want({
    state: "online",
    build: one.build,
    runtime: one.runtime,
    domain: null,
    visitors: null,
  });
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
  expect(await walks.page()).toMatchObject({ page: "tea" });
  walks.wantAgain(two.build);
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  expect(await walks.page()).toMatchObject({ page: "coffee" });
  expect(await readPage(await walks.account.fetch(one.address))).toMatchObject({
    page: "tea",
    release: 1,
  });
});

it("starts a preview of the live build without the project's staff assignments", async () => {
  const walks = await openWalks();
  foundBy(await walks.deploy(buildOf("walks")));
  const database = (name: string) => {
    const found = walks.account.databases.get(scriptOf.runtime(name));
    assert.isDefined(found);
    return found.sql;
  };
  const live = database(walks.project.name);
  live.exec(`
    CREATE TABLE staff_assignments (staff_id TEXT, directory TEXT, target TEXT, role TEXT);
    INSERT INTO staff_assignments VALUES ('ana', 'branches', 'sydney', 'manager'),
      ('ben', 'branches', NULL, 'reader');
  `);

  const review = await preview(walks, "walks");
  const [name] = new URL(review.address).hostname.split(".");
  assert.isDefined(name);
  const copy = database(name);
  const grants = "SELECT staff_id FROM staff_assignments ORDER BY staff_id";
  const installed = copy
    .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'staff_assignments'")
    .get();
  expect(installed ? copy.prepare(grants).all() : []).toEqual([]);
  expect(live.prepare(grants).all()).toEqual([{ staff_id: "ana" }, { staff_id: "ben" }]);
});

it("gives the preview no live secrets or delivery services and never switches production", async () => {
  const walks = await openWalks();
  walks.useVisits("traffic");
  const { cloud, account, project } = walks;
  for (const reader of ["site", "runtime"] as const)
    foundBy(
      await cloud.setSecret(project, {
        reader,
        name: reader.toUpperCase() + "_KEY",
        value: "live",
      }),
    );
  foundBy(
    await walks.deploy(buildOf("live", { secrets: ["SITE_KEY"], search: { articles: ["title"] } })),
  );
  expect(walks.boundTo("AI_SEARCH")).toMatchObject({
    type: "ai_search",
    instance_name: "try-walks-id-search-1",
  });
  expect(walks.boundTo("HOSTED_STORAGE")).toMatchObject({
    type: "service",
    service: "try-engine",
    entrypoint: "HostedStorage",
    props: { projectId: project.id },
  });
  expect(walks.boundTo("HOSTED_REPORTING")).toMatchObject({
    type: "service",
    service: "try-engine",
    entrypoint: "HostedReporting",
    props: { projectId: project.id },
  });
  expect(walks.boundTo("VISITS")).toMatchObject({
    type: "service",
    service: "traffic",
    props: { site: "hosted-try-walks-id" },
  });
  const production = account.scripts.get(scriptOf.site("sites", project.name));
  assert.isDefined(production);
  expect(
    production.bindings.some(
      ({ name }) =>
        name === "VISITS" ||
        name === "HOSTED_STORAGE" ||
        name === "HOSTED_REPORTING" ||
        name === "AI_SEARCH",
    ),
  ).toBe(false);
  const { build } = await walks.upload(
    buildOf("review", {
      secrets: ["SITE_KEY"],
      search: { articles: ["title"] },
      handlers: {
        events: [],
        jobs: [],
        actions: [],
        reports: [],
        workflows: [{ name: "remind", input: {} }],
      },
    }),
  );
  const review = foundBy(await cloud.putPreview(project, await order(walks, build), record));
  const name = new URL(review.address).hostname.split(".")[0];
  assert.isDefined(name);
  const site = account.scripts.get(scriptOf.site("previews", name));
  expect(site?.bindings.find(({ name }) => name === "WORKFLOWS")).toMatchObject({
    entrypoint: "Workflows",
    props: { project: name, previewOf: project.id },
  });
  const runtime = account.scripts.get(scriptOf.runtime(name));
  assert.isDefined(runtime);
  expect([...account.indexes.keys()]).toEqual(["try-walks-id-search-1"]);
  expect(site?.bindings.some(({ name }) => name === "AI_SEARCH")).toBe(false);
  const resources = Object.fromEntries(runtime.bindings.map((binding) => [binding.name, binding]));
  expect(site?.bindings.some(({ name }) => name === "HOSTED_STORAGE")).toBe(false);
  expect(resources["HOSTED_STORAGE"]).toMatchObject({
    entrypoint: "HostedStorage",
    props: { projectId: project.id, previewId: review.id },
  });
  expect(resources["VERSION"]?.json).toEqual({ id: expect.any(String) });
  expect(resources).toMatchObject({
    HOSTED_REPORTING: {
      type: "service",
      entrypoint: "HostedReporting",
      props: { projectId: project.id, previewId: name.slice(3) },
    },
    SIMULATED: { type: "plain_text", text: "preview" },
    SITE: { entrypoint: "ToSite", props: { project: name } },
    SITE_ADDRESS: { text: review.address },
    STUDIO_ADDRESS: { text: review.studio },
  });
  for (const forbidden of [
    "AI",
    "AI_SEARCH",
    "HOSTED_SEARCH",
    "HOSTED_AUDIO",
    "BROWSER",
    "VISITS",
    "VISITS_SITE",
    "EMAIL",
    "BACKUPS",
    "CANDIDATE",
    "RUNTIME_KEY",
  ])
    expect(resources).not.toHaveProperty(forbidden);
  expect(await readPage(await account.fetch(review.address))).toMatchObject({
    page: "review",
    secrets: {},
  });
  expect(await walks.page()).toMatchObject({
    page: "live",
    release: 1,
    secrets: { SITE_KEY: "live" },
  });
  expect(walks.boundTo("SIMULATED")).toBeUndefined();
  expect(walks.boundTo("RUNTIME_KEY")?.text).toBe("live");
  expect(walks.boundTo("FILES")?.bucket_name).not.toBe(resources["FILES"]?.bucket_name);
  expect(await cloud.reconcile([{ ...project, wanted: walks.wanted() }])).toMatchObject({
    unknown: [],
    missing: [],
    behind: [],
    mismatched: [],
    previews: [{ id: project.id, preview: review.id, address: review.address }],
  });
});

it("keeps the first preview after a failed second upload and reports broken pages", async () => {
  const walks = await openWalks();
  const first = await preview(walks, "working");
  const { build } = await walks.upload(buildOf("foo()"));
  expect(
    await walks.cloud.putPreview(walks.project, await order(walks, build), record),
  ).toMatchObject({
    status: "refused",
  });
  expect(walks.account.buckets.size).toBe(2);
  expect(walks.account.databases.size).toBe(1);
  expect((await preview(walks, "broken page")).problem).toEqual(expect.any(String));
  expect(await readPage(await walks.account.fetch(first.address))).toMatchObject({
    page: "working",
  });
});

it("denies another project the inbox, Studio and control of a review, and refuses expired access", async () => {
  const walks = await openWalks();
  const { cloud, project, account } = walks;
  const other = { id: "other-id", name: "other" };
  const { id, address } = await preview(walks, "working");
  const owner = "owner@example.org";
  foundBy(await cloud.endPreview(other, id));
  expect((await account.fetch(address)).status).toBe(200);
  expect((await cloud.previewLink(other, id, owner)).status).toBe("refused");
  expect((await cloud.previewEmails(other, id, 0)).status).toBe("refused");
  await account.wait("10 minutes");
  expect((await cloud.previewEmails(project, id, 0)).status).toBe("refused");
  expect((await cloud.previewLink(project, id, owner)).status).toBe("refused");
  foundBy(await cloud.endPreview(project, id));
  foundBy(await cloud.endPreview(project, id));
  expect(account.databases.size).toBe(0);
  expect(account.buckets.size).toBe(1);
});

it("retires every review when a project goes offline before launch", async () => {
  const walks = await openWalks();
  const tea = await preview(walks, "tea");
  const coffee = await preview(walks, "coffee");
  walks.want({ state: "offline", goesAt: null });
  foundBy(await walks.converge());
  const { account, project, cloud } = walks;
  expect((await account.fetch(tea.address)).status).toBe(404);
  expect((await account.fetch(coffee.address)).status).toBe(404);
  expect(account.scripts.size).toBe(0);
  expect(account.databases.size).toBe(0);
  expect(account.buckets.size).toBe(1);
  expect(foundBy(await cloud.reconcile([{ ...project, wanted: walks.wanted() }])).previews).toEqual(
    [],
  );
});

it.each(["/deploy/prepare", "/deploy/activate"])(
  "recovers a stopped preview at %s and removes only its resources",
  async (path) => {
    const walks = await openWalks();
    const { cloud, project, account } = walks;
    const first = await preview(walks, "first");
    const { build } = await walks.upload(buildOf("second"));
    const asked = await order(walks, build);
    await stopAt(walks, { method: "POST", path, when: "after" }, (dying) =>
      dying.putPreview(project, asked, record),
    );
    await walks.forgetTheDead();
    walks.want({ state: "offline", goesAt: null });
    const inventory = async () =>
      foundBy(await cloud.reconcile([{ ...project, wanted: walks.wanted() }])).previews;
    const interrupted = (await inventory()).find(({ preview }) => preview !== first.id);
    assert.isDefined(interrupted);
    foundBy(await cloud.endPreview(project, interrupted.preview));
    expect(await inventory()).toEqual([
      { id: project.id, preview: first.id, address: first.address },
    ]);
    expect(account.databases.size).toBe(1);
    expect(account.buckets.size).toBe(2);
    expect(account.scripts.size).toBe(2);
    expect((await account.fetch(first.address)).status).toBe(200);
  },
);

it("leaves no public address or private data when a handoff cancels publication", async () => {
  const walks = await openWalks();
  const { project, account, cloud } = walks;
  foundBy(await walks.deploy(buildOf("live")));
  const { build } = await walks.upload(buildOf("bookings"));
  const handoff = new Error("The organization changed.");
  let address = "";
  await expect(
    cloud.putPreview(project, await order(walks, build), {
      ...record,
      async note(review) {
        address = review.address;
        throw handoff;
      },
    }),
  ).rejects.toThrow(handoff);
  expect((await account.fetch(address)).status).toBe(404);
  expect(await walks.page()).toMatchObject({ page: "live", release: 1 });
  expect(account.buckets.size).toBe(2);
  expect(account.databases.size).toBe(1);
  expect(foundBy(await cloud.reconcile([{ ...project, wanted: walks.wanted() }]))).toMatchObject({
    previews: [],
    unknown: [],
    missing: [],
  });
});

it("revokes the address while a deployment holds the project and finishes removal on retry", async () => {
  const walks = await openWalks();
  const { project, account, cloud } = walks;
  const { id, address } = await preview(walks, "review");
  await walks.wantBuild(buildOf("live"));
  const during = Promise.withResolvers<{ outcome: string; status: number }>();
  account.before("/deploy/prepare", async () => {
    const outcome = await cloud.endPreview(project, id);
    during.resolve({ outcome: outcome.status, status: (await account.fetch(address)).status });
  });
  foundBy(await walks.converge());
  expect(await during.promise).toEqual({ outcome: "later", status: 404 });
  foundBy(await cloud.endPreview(project, id));
  expect(account.databases.size).toBe(1);
  expect(await walks.page()).toMatchObject({ page: "live" });
});

it("limits active reviews per project and frees a place after cleanup", async () => {
  const walks = await openWalks();
  const first = await preview(walks, "one");
  for (let i = 2; i <= 10; i++) await preview(walks, `review-${i}`);
  const { build } = await walks.upload(buildOf("eleven"));
  expect(
    await walks.cloud.putPreview(walks.project, await order(walks, build), record),
  ).toMatchObject({
    status: "refused",
  });
  foundBy(await walks.cloud.endPreview(walks.project, first.id));
  expect((await preview(walks, "eleven")).problem).toBeNull();
});

it("keeps both reviews usable while production deploys and another reviewer opens an inbox", async () => {
  const walks = await openWalks();
  const { project, cloud, account } = walks;
  const first = await preview(walks, "tea");
  const second = await preview(walks, "coffee");
  await walks.wantBuild(buildOf("live"));
  const answers: string[] = [];
  account.before("/deploy/prepare", async () => {
    account.before("/simulation/emails", async () => {
      const link = await cloud.previewLink(project, second.id, "reviewer@school.example");
      answers.push(link.status === "done" ? new URL(link.url).origin : link.status);
    });
    answers.push((await cloud.previewEmails(project, first.id, 0)).status);
  });
  foundBy(await walks.converge());
  expect(answers).toEqual([second.studio, "done"]);
});

it("withholds an inbox reply when its review ends during the read", async () => {
  const walks = await openWalks();
  const { project, cloud, account } = walks;
  const review = await preview(walks, "tea");
  account.before("/simulation/emails", async () => {
    await cloud.endPreview(project, review.id);
  });
  expect((await cloud.previewEmails(project, review.id, 0)).status).toBe("refused");
  foundBy(await cloud.endPreview(project, review.id));
  expect(account.databases.size).toBe(0);
});

it("asks a reviewer to try again when the preview's inbox fails, and opens it afterwards", async () => {
  const walks = await openWalks();
  const { account, cloud, project } = walks;
  const { id } = await preview(walks, "tea");
  for (const failure of ["no reply", "an error page"]) {
    const failing = walks.cloudWith(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.includes("/simulation/emails")) return account.fetch(request);
      if (failure === "no reply") throw new TypeError("Connection reset");
      return new Response("<html>Cloudflare has a problem.", { status: 503 });
    });
    expect((await failing.previewEmails(project, id, 0)).status).toBe("later");
  }
  expect(foundBy(await cloud.previewEmails(project, id, 0)).emails).toEqual([]);
});

it("returns the review URL even when the preview has not reached the edge yet", async () => {
  const walks = await openWalks();
  const { account, project } = walks;
  const { build } = await walks.upload(buildOf("tea"));
  const delayed = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/pakshi/release")
      return new Response(null, { status: 404 });
    return account.fetch(request);
  });
  const review = foundBy(await delayed.putPreview(project, await order(walks, build), record));
  expect(review.problem).toEqual(expect.any(String));
  expect(await readPage(await account.fetch(review.address))).toMatchObject({ page: "tea" });
});

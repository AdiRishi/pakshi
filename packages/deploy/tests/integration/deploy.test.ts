import type { Json } from "@repo/definition/wire";
import { accountId, bindingOf, fakeAccount, type FakeAccount } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { describeLeftBehind } from "../../src/index.ts";
import { address, buildOf, oneWorkflow, openShop } from "../shop.ts";

const search = { articles: ["title"] };
const withSearch = (page: string) => buildOf(page, { search });
/** Every kind of thing that a site can need in the account. */
const withEverything = (page: string) => buildOf(page, { ...oneWorkflow, search });
const online = (page: string, release: number) => ({ page, release, secrets: {}, trusted: true });

it("puts a site online, and says before what it will do", async () => {
  const shop = openShop();
  const plan = await shop.plan(buildOf("one"));
  expect(plan.missing).toContain("the workflow shop-backups");
  expect(shop.account.workers.size).toBe(0);

  expect(await shop.deploy(buildOf("one"))).toEqual({
    release: 1,
    address,
    studio: "https://shop-runtime.try.workers.dev",
    changed: true,
    isEverywhere: true,
  });
  expect(await shop.page()).toEqual(online("one", 1));
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
  expect(await (await shop.askRuntime("/deploy/status")).json()).toMatchObject({ live: 1 });
  expect(shop.account.workflows.get("shop-backups")?.script_name).toBe("shop-runtime");
  expect(await shop.deploy(buildOf("one"))).toMatchObject({ release: 1, changed: false });
});

it("deploys a new CLI version even when it contains the same Runtime code", async () => {
  const first = openShop();
  await first.deploy(buildOf("one"));
  const next = openShop(first.account, "shop", "1.0.1");
  await next.deploy(buildOf("one"));
  expect(await next.page()).toEqual(online("one", 2));
  expect((await next.status()).runtime).toMatch(/^1\.0\.1-/u);
});

it("says before a deployment which saved values it leaves behind", async () => {
  const shop = openShop();
  const courses = { made: "content", fields: { title: { kind: "text" } } } as const;
  const first = buildOf("one", { collections: { courses } });
  expect(describeLeftBehind((await shop.plan(first)).leftBehind)).toBeNull();
  await shop.deploy(first);
  const unchanged = await shop.plan(buildOf("two", { collections: { courses } }));
  expect(describeLeftBehind(unchanged.leftBehind)).toBeNull();

  const plan = await shop.plan(buildOf("two"));
  expect(plan.leftBehind).toEqual({
    values: [{ place: "courses", entries: 1, isInside: false }],
    remarks: [],
    keptUntil: Date.UTC(2027, 0, 31),
  });
  expect(await shop.page()).toEqual(online("one", 1));
});

it("keeps only the previous release's hashed scripts for open pages", async () => {
  const shop = openShop();
  const status = async (path: string) => (await shop.account.visit(address + path)).status;
  const removed = ["/robots.txt", "/assets/sale.js", "/studio/assets/sale.js"];
  await shop.deploy(buildOf("one", {}, removed));
  for (const path of removed) expect(await status(path)).toBe(200);

  await shop.deploy(buildOf("two"));
  expect(await status("/assets/sale.js")).toBe(404);
  expect(await status("/studio/assets/sale.js")).toBe(404);
  expect(await status("/robots.txt")).toBe(404);
  expect(await status("/assets/hashed/one.js")).toBe(200);
  await shop.deploy(buildOf("three"));
  expect(await status("/assets/hashed/three.js")).toBe(200);
  expect(await status("/assets/hashed/two.js")).toBe(200);
  expect(await status("/assets/hashed/one.js")).toBe(404);

  await shop.rollBack(1);
  for (const path of removed) expect(await status(path)).toBe(200);
});

it("needs the permission for AI Search only for a site with a search", async () => {
  const shop = openShop();
  await shop.deploy(withSearch("one"));
  shop.account.refuseSearch();
  await expect(shop.deploy(withSearch("two"))).rejects.toMatchObject({
    _tag: "PermissionMissing",
    permission: "AI Search: Edit",
  });
  await shop.deploy(buildOf("two"));
  await shop.rollBack();
  expect(await shop.page()).toEqual(online("one", 1));
});

it("refuses another owner's search instance even when its name matches", async () => {
  const shop = openShop();
  shop.account.indexes.set("shop-search-1", { mark: "elsewhere", filters: new Set() });
  await expect(shop.deploy(withSearch("one"))).rejects.toMatchObject({
    _tag: "CloudflareError",
    status: 409,
    doing: expect.stringContaining("shop-search-1"),
  });
  expect(shop.account.liveVersion("shop-runtime")).toBeUndefined();
});

it("refuses to send a site's content to an instance with public access", async () => {
  const shop = openShop();
  shop.account.indexes.set("shop-search-1", {
    mark: "pakshi:shop",
    filters: new Set(),
    public: true,
  });
  await expect(shop.deploy(withSearch("one"))).rejects.toMatchObject({
    _tag: "CloudflareError",
    status: 409,
    detail: expect.stringContaining("public endpoint"),
  });
  expect(shop.account.liveVersion("shop-runtime")).toBeUndefined();
});

it("keeps the search for the releases before, when a new one has none", async () => {
  const shop = openShop();
  const bound = () =>
    shop.account.liveVersion("shop-runtime")?.bindings.map(({ name }) => name) ?? [];
  await shop.deploy(withSearch("one"), "first");
  // Visitors get the first release until this one has passed its test, which it never does.
  await expect(shop.deploy(buildOf("broken page"), "second")).rejects.toMatchObject({
    _tag: "SiteCrashed",
  });
  expect(await shop.page()).toEqual(online("one", 1));
  expect(bound()).toEqual(expect.arrayContaining(["AI", "AI_SEARCH"]));
});

it("gives Studio to the Runtime, which answers every request for it", async () => {
  const shop = openShop();
  const studio = () => {
    const version = shop.account.liveVersion("shop-runtime");
    return {
      files: [...(version?.files.keys() ?? [])].toSorted(),
      first: version?.workerFirst,
      address: version && bindingOf(version, "STUDIO_ADDRESS")?.text,
      account: version && bindingOf(version, "PAKSHI_ACCOUNT")?.text,
    };
  };
  const pages: string[] = [];
  for (const runtime of ["first", "second", "third"]) {
    await shop.deploy(buildOf(runtime), runtime);
    pages.push(`/studio/v/${(await shop.status()).runtime}/index.html`);
  }

  const expected = {
    // The version before stays in the site's object, with its page and what that page asks for.
    files: ["/studio/assets/second.js", "/studio/assets/third.js", ...pages.slice(1)].toSorted(),
    first: true,
    // Emails to staff link there, and no request says what it is.
    address: "https://shop-runtime.try.workers.dev",
    account: accountId,
  };
  expect(studio()).toEqual(expected);
  await shop.setSecret("STRIPE_SECRET_KEY", "sk_1");
  expect(studio()).toEqual(expected);
});

it("deploys without the old scripts if Cloudflare no longer has them", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  shop.account.uploaded.clear();
  await shop.deploy(buildOf("two"));
  expect(await shop.page()).toEqual(online("two", 2));
});

it("keeps the current page and settings if a secret change cannot recover its assets", async () => {
  const shop = openShop();
  const build = buildOf("one", { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "first", ["CRM_KEY"]);
  await shop.deploy(build);
  shop.account.uploaded.clear();

  await expect(shop.setSecret("CRM_KEY", "second", ["CRM_KEY"])).rejects.toMatchObject({
    _tag: "FilesGone",
  });
  expect(await shop.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "first" } });
});

it("makes the database near most visitors once, and says so when they are somewhere else later", async () => {
  const shop = openShop();
  expect(await shop.warnings(buildOf("one"), null)).toEqual([
    expect.stringMatching(/Asia.*Asia\/Kolkata/u),
  ]);
  await shop.deploy(buildOf("one"), "first", "africa");
  expect((await shop.status()).visitors).toBe("africa");
  await shop.deploy(buildOf("two"), "second", "oceania");
  expect((await shop.status()).visitors).toBe("africa");
  expect(await shop.warnings(buildOf("two"), "oceania")).toEqual([
    expect.stringMatching(/Africa.*backup.*restore/u),
  ]);
  expect(await shop.warnings(buildOf("two"), null)).toEqual([]);
});

it("says what is missing until the site's emails can go out", async () => {
  const { account, warnings } = openShop();
  const from = (address: string) => buildOf("one", { email: { from: address } });
  expect(await warnings(buildOf("one"))).toEqual([]);
  expect(await warnings(from("Shop <hello@mail.shop.example>"))).toEqual([
    expect.stringContaining("mail.shop.example"),
  ]);
  account.zones.get("shop.example")?.add("mail.shop.example");
  expect(await warnings(from("Shop <hello@mail.shop.example>"))).toEqual([]);
  expect(await warnings(from("hello@shop.example"))).toEqual([
    expect.stringContaining("can't send yet"),
  ]);
  expect(await warnings(from("hello@other.example"))).toEqual([
    expect.stringContaining("doesn't have the domain"),
  ]);
});

it("puts a site online without its payment keys, and connects them when they are set", async () => {
  const shop = openShop();
  const selling = buildOf("one", { payments: { currencies: { GBP: "stripe", EUR: "stripe" } } });
  await shop.setSecret("STRIPE_ACCOUNT", "acct_1");
  const missing = [{ title: "Stripe", currencies: ["GBP", "EUR"], keys: ["STRIPE_SECRET_KEY"] }];
  expect((await shop.plan(selling)).secrets.payments).toEqual(missing);
  await shop.deploy(selling);
  expect(await shop.page()).toEqual(online("one", 1));

  await shop.setSecret("STRIPE_SECRET_KEY", "sk_1");
  expect((await shop.plan(selling)).secrets.payments).toEqual([]);

  await shop.deleteSecret("STRIPE_SECRET_KEY");
  expect((await shop.plan(selling)).secrets.payments).toEqual(missing);
});

const interruptions = (["before", "after"] as const).flatMap((when) =>
  ["first release", "upgrade"].flatMap((stage) =>
    ["/deploy/prepare", "/workflows/shop-workflows", "/deploy/activate"].map((path) => ({
      when,
      stage,
      path,
    })),
  ),
);

it.each(interruptions)(
  "resumes the $stage stopped $when $path without serving a partial page",
  async ({ when, stage, path }) => {
    const shop = openShop();
    if (stage === "upgrade") await shop.deploy(buildOf("old"), "old");
    const build = withEverything("new");
    await shop.stopAt(
      build,
      when,
      (request) => request.method !== "GET" && request.url.endsWith(path),
    );

    const switched = path === "/deploy/activate";
    const previous = stage === "upgrade" ? online("old", 1) : null;
    expect(await shop.page()).toEqual(
      switched ? online("new", stage === "upgrade" ? 2 : 1) : previous,
    );
    const connected = switched || (path === "/workflows/shop-workflows" && when === "after");
    expect(shop.account.workflows.get("shop-workflows")?.script_name).toBe(
      connected ? "shop" : undefined,
    );

    const { release } = await shop.deploy(build, "new");
    expect(await shop.page()).toEqual(online("new", release));
    expect(await shop.status()).toMatchObject({
      release,
      unfinished: false,
      runtime: shop.runtimeVersion("new"),
    });
    const { workers, databases, buckets, workflows, indexes } = shop.account;
    expect([...workers.keys()].toSorted()).toEqual(["shop", "shop-runtime"]);
    expect([...databases.keys()]).toEqual(["shop-runtime"]);
    expect([...buckets]).toEqual(["shop-files"]);
    expect([...indexes]).toEqual([
      [
        "shop-search-1",
        { mark: "pakshi:shop", filters: new Set(["collection", "entry", "language"]) },
      ],
    ]);
    expect(workflows.get("shop-workflows")?.script_name).toBe("shop");
    expect(workflows.get("shop-backups")?.script_name).toBe("shop-runtime");
  },
);

it("finishes activation when Cloudflare still shows the previous deployment just after switching traffic", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  shop.account.delayNextSwitch("shop");
  await shop.deploy(buildOf("two"));
  expect(await shop.page()).toEqual(online("two", 2));
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });
});

/** Moments of a deployment: before it uploads the site, before it tests it, and after that. */
const moments = ["/deploy/prepare", "/shop/versions", "/pakshi/release"];

it.each(moments)("never undoes a secret that is saved meanwhile (%s)", async (moment) => {
  const shop = openShop();
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "first", ["CRM_KEY"]);
  await shop.deploy(build("one"));
  shop.account.before(moment, () => shop.setSecret("CRM_KEY", "second", ["CRM_KEY"]));
  await expect(shop.deploy(build("two"))).rejects.toMatchObject({ _tag: "SiteChanged" });
  expect(await shop.page()).toMatchObject({ page: "one", secrets: { CRM_KEY: "second" } });
  await shop.deploy(build("two"));
  expect(await shop.page()).toMatchObject({ page: "two", secrets: { CRM_KEY: "second" } });
});

it.each(moments)("never undoes another deployment (%s)", async (moment) => {
  const shop = openShop();
  await shop.deploy(buildOf("one"), "old");
  shop.account.before(moment, async () => {
    await shop.deploy(buildOf("theirs"), "new");
  });
  await expect(shop.deploy(buildOf("ours"), "new")).rejects.toMatchObject({ _tag: "SiteChanged" });
  const page = await shop.page();
  expect(page).toMatchObject({ page: "theirs", trusted: true });
  expect(await shop.status()).toMatchObject({
    release: page?.release,
    runtime: shop.runtimeVersion("new"),
    unfinished: false,
  });
});

it("changes nothing for a definition that the Runtime refuses", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"), "old");
  const selling = buildOf("two", { payments: { currencies: { GBP: "strype" } } });
  await expect(shop.deploy(selling, "new")).rejects.toThrow("strype");
  expect(await shop.page()).toEqual(online("one", 1));
  // The site's object has the new version of the Runtime now, and visitors still get the old one.
  expect(await (await shop.askRuntime("/deploy/status")).json()).toMatchObject({
    version: shop.runtimeVersion("old"),
    runtimes: { all: [shop.runtimeVersion("old"), shop.runtimeVersion("new")] },
  });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });

  // A secret goes to the Runtime Worker as it is, with both versions.
  await shop.setSecret("STRIPE_SECRET_KEY", "sk_1");
  await shop.deploy(buildOf("two"), "new");
  expect(await shop.page()).toMatchObject({ page: "two", secrets: {} });
  expect(await shop.listSecrets()).toMatchObject({ runtime: ["STRIPE_SECRET_KEY"], site: [] });
});

it("brings the Runtime Worker from before back if the new one answers nobody", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"), "old");
  await expect(shop.deploy(buildOf("two"), "broken shell")).rejects.toMatchObject({
    _tag: "NoAnswer",
  });
  expect(await shop.page()).toEqual(online("one", 1));
  expect(await (await shop.askRuntime("/deploy/status")).json()).toMatchObject({
    version: shop.runtimeVersion("old"),
  });
});

it("leaves visitors with the Runtime that they have while it is too busy to answer", async () => {
  const account = fakeAccount();
  const shop = openShop(account);
  await shop.deploy(buildOf("one"), "old");
  // Whoever asks without the name of a version asks the live one, which says nothing.
  const fetch: typeof account.fetch = async (input, init) => {
    const request = new Request(input, init);
    const asksLive =
      request.url.endsWith("/deploy/status") && !request.headers.has("Pakshi-Version");
    return asksLive ? new Response("busy", { status: 503 }) : account.fetch(request);
  };
  const selling = buildOf("two", { payments: { currencies: { GBP: "strype" } } });
  await expect(openShop({ ...account, fetch }).deploy(selling, "new")).rejects.toThrow("strype");
  expect(await shop.status()).toMatchObject({
    runtime: shop.runtimeVersion("old"),
    unfinished: false,
  });
  expect(await shop.page()).toEqual(online("one", 1));
});

it.each(["throw", "broken page"])(
  "leaves the live release alone if the new one fails (%s)",
  async (code) => {
    const shop = openShop();
    await shop.deploy(buildOf("one"));
    await expect(shop.deploy(buildOf(code))).rejects.toMatchObject({
      _tag: "SiteCrashed",
      release: 2,
    });
    expect(await shop.page()).toEqual(online("one", 1));
    await shop.deploy(buildOf("three"));
    // Release 2 was never live, so the release before the third is the first.
    expect(await shop.rollBack()).toMatchObject({ release: 1, from: 3 });
  },
);

it("goes back to an earlier release with the secrets of today", async () => {
  const shop = openShop();
  await shop.setSecret("CRM_KEY", "first", ["CRM_KEY"]);
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.deploy(build("one"));
  await shop.deploy(build("two"));
  await shop.setSecret("CRM_KEY", "second", ["CRM_KEY"]);
  expect(await shop.page()).toMatchObject({ page: "two", secrets: { CRM_KEY: "second" } });

  expect(await shop.rollBack()).toMatchObject({ release: 1, from: 2 });
  expect(await shop.page()).toMatchObject({
    page: "one",
    release: 1,
    secrets: { CRM_KEY: "second" },
    trusted: true,
  });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
  await expect(shop.rollBack(7)).rejects.toMatchObject({
    _tag: "NoSuchRelease",
    release: 7,
    available: [2],
  });
});

it("gives each release the modules that it came with, as long as they are there", async () => {
  const shop = openShop();
  await shop.deploy({ ...buildOf("one"), added: "the module follow" });
  expect(shop.addedModules()).toBe("the module follow");
  await shop.deploy({ ...buildOf("two"), added: "the modules follow and count" });
  expect(shop.addedModules()).toBe("the modules follow and count");
  expect(await shop.rollBack()).toMatchObject({ release: 1, hasOtherModules: false });
  expect(await shop.page()).toMatchObject({ page: "one" });
  expect(shop.addedModules()).toBe("the module follow");

  // The live site was built with these.
  const broken = { ...buildOf("broken page"), added: "other modules" };
  await expect(shop.deploy(broken)).rejects.toMatchObject({ _tag: "SiteCrashed" });
  expect(shop.addedModules()).toBe("the module follow");

  // Only the version before is kept, so the modules of the second release are gone by now.
  await shop.deploy({ ...buildOf("four"), added: "the module four" });
  expect(await shop.rollBack(2)).toMatchObject({ release: 2, hasOtherModules: true });
  expect(shop.addedModules()).toBe("the module four");
  expect(await shop.status()).toMatchObject({ release: 2, unfinished: false });
});

it("finishes what stopped right before the end, before it does anything else", async () => {
  const account = fakeAccount();
  const shop = openShop(account);
  await shop.deploy(buildOf("one"), "old");
  const cut: typeof account.fetch = async (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return pathname === "/deploy/activate"
      ? new Response("cut", { status: 500 })
      : account.fetch(input, init);
  };
  const stopped = openShop({ ...account, fetch: cut });
  await expect(stopped.deploy(buildOf("two"), "new")).rejects.toMatchObject({
    _tag: "NotActivated",
    release: 2,
  });
  expect(await shop.page()).toMatchObject({ page: "two" });
  expect(await shop.status()).toMatchObject({
    runtime: shop.runtimeVersion("old"),
    unfinished: true,
  });

  // The next one is refused, and by then visitors have the Runtime of theirs for good.
  const refused = buildOf("three", { payments: { currencies: { GBP: "strype" } } });
  await expect(shop.deploy(refused, "newer")).rejects.toThrow("strype");
  expect(await shop.status()).toMatchObject({
    release: 2,
    runtime: shop.runtimeVersion("new"),
    unfinished: false,
  });
});

it("stops before visitors get a site whose Runtime another deployment took away", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"), "old");
  shop.account.before("/pakshi/release", async () => {
    const refused = buildOf("theirs", { payments: { currencies: { GBP: "strype" } } });
    await expect(shop.deploy(refused, "newer")).rejects.toThrow("strype");
  });
  await expect(shop.deploy(buildOf("ours"), "new")).rejects.toMatchObject({ _tag: "SiteChanged" });
  expect(await shop.page()).toMatchObject({ page: "one" });
  await shop.deploy(buildOf("ours"), "new");
  expect(await shop.page()).toMatchObject({ page: "ours" });
});

it("changes nothing for a release that the Runtime can't work with", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  const first = shop.account.liveVersion("shop");
  await shop.deploy(buildOf("two"));
  const fromAnotherTime = (version: typeof first) =>
    Object.assign(version ?? {}, {
      annotations: {
        "workers/tag": "build=one release=1 secrets=0 format=0",
      },
    });
  fromAnotherTime(first);
  await expect(shop.rollBack(1)).rejects.toThrow("Update `pakshi` in the site");
  expect(await shop.page()).toMatchObject({ page: "two" });

  fromAnotherTime(shop.account.liveVersion("shop"));
  await expect(shop.deploy(buildOf("three"), "new")).rejects.toMatchObject({
    _tag: "LiveReleaseRefused",
  });
  expect(await shop.page()).toEqual(online("two", 2));
});

it("stops before a site with records in D1 would go online empty", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  const runtime = shop.account.liveVersion("shop-runtime");
  if (!runtime) throw new Error("The site has no Runtime.");
  // As Pakshi left it before the database moved into an object.
  const bindings = runtime.bindings.filter(({ name }) => name !== "OBJECT");
  Object.assign(runtime, { bindings: [...bindings, { type: "d1", name: "DB", id: "records" }] });
  await expect(shop.deploy(buildOf("two"), "new")).rejects.toMatchObject({
    _tag: "OldDatabase",
    site: "shop",
  });
  expect(await shop.page()).toMatchObject({ page: "one", release: 1 });
  await shop.destroy();
  await shop.deploy(buildOf("two"), "new");
  expect(await shop.page()).toMatchObject({ page: "two", release: 1 });
});

it("asks for the secrets that the site needs before it changes anything", async () => {
  const shop = openShop();
  const build = buildOf("one", {
    secrets: ["CRM_KEY"],
    accounts: { join: "anyone", signInWith: ["google"], fields: {} },
  });
  const missing = ["CRM_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  expect((await shop.plan(build)).secrets.required.toSorted()).toEqual(missing);
  await expect(shop.deploy(build)).rejects.toMatchObject({
    _tag: "SecretsMissing",
    names: expect.arrayContaining(missing),
  });

  expect(shop.account.workers.size).toBe(0);
});

it("deletes a secret without putting an empty Runtime in the place of a missing one", async () => {
  const shop = openShop();
  await shop.setSecret("CRM_KEY", "crm_1", ["CRM_KEY"]);
  await shop.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));
  shop.account.workers.delete("shop-runtime");
  expect(await shop.deleteSecret("CRM_KEY")).toBe(true);
  expect(await shop.listSecrets()).toEqual({ site: [], runtime: [] });
  expect([...shop.account.workers.keys()]).toEqual(["shop"]);
});

it("binds a site to the Workers that pakshi.json names, once they are in the account", async () => {
  const shop = openShop();
  const services = { WAREHOUSE: "stock" };
  await expect(shop.deployWith(services, buildOf("one"))).rejects.toMatchObject({
    _tag: "ServiceMissing",
    binding: "WAREHOUSE",
    worker: "stock",
  });
  expect(shop.account.workers.size).toBe(0);

  await openShop(shop.account, "stock").deploy(buildOf("stock"));
  await shop.deployWith(services, buildOf("one"));
  const boundTo = () => {
    const version = shop.account.liveVersion("shop");
    return version && bindingOf(version, "WAREHOUSE")?.service;
  };
  expect(boundTo()).toBe("stock");
  expect(await shop.deployWith(services, buildOf("one"))).toMatchObject({ changed: false });
  // The same code, and still another release.
  expect(await shop.deploy(buildOf("one"))).toMatchObject({ release: 2, changed: true });
  expect(boundTo()).toBeUndefined();
  await shop.rollBack();
  expect(boundTo()).toBe("stock");
});

it("tells the Runtime the main address, and another one when that is gone", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  await shop.addDomain("shop.example");
  // Payment providers hear about the new address when the release is made live again.
  expect(shop.activatedBy()).toBe(shop.account.liveVersion("shop-runtime")?.id);
  await shop.addDomain("www.shop.example");
  expect(await shop.page("https://shop.example")).toEqual(online("one", 1));
  expect((await shop.status()).main).toBe("https://shop.example");
  await shop.deploy(buildOf("two"), "new");
  expect((await shop.status()).main).toBe("https://shop.example");
  await shop.removeDomain("shop.example");
  expect((await shop.status()).main).toBe("https://www.shop.example");
  expect(await shop.page("https://shop.example")).toBeNull();
});

it("finishes deleting a site when its AI Search instance is already gone", async () => {
  const shop = openShop();
  await shop.deploy(withSearch("one"));
  shop.account.indexes.clear();
  await shop.destroy();
  expect(shop.account.workers.size).toBe(0);
});

function withSearchList(account: FakeAccount, body: Json) {
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      return request.method === "GET" &&
        new URL(request.url).pathname.endsWith("/ai-search/namespaces/default/instances")
        ? Response.json(body)
        : account.fetch(request);
    },
  });
}

it("removes the site's own search index even if someone enabled its public endpoint", async () => {
  const shop = openShop();
  await shop.deploy(withSearch("one"));
  shop.account.indexes.set("shop-search-1", {
    mark: "pakshi:shop",
    filters: new Set(),
    public: true,
  });
  await shop.destroy();
  expect(shop.account.indexes.has("shop-search-1")).toBe(false);
  expect(shop.account.liveVersion("shop")).toBeUndefined();
});

it("keeps a search index that changed owners since the list was read", async () => {
  const account = fakeAccount();
  await openShop(account).deploy(withSearch("one"));
  account.indexes.set("shop-search-1", { mark: "other", filters: new Set() });
  const shop = withSearchList(account, {
    success: true,
    result: [{ id: "shop-search-1", metadata: { worker_domain: "pakshi:shop" } }],
  });

  await expect(shop.destroy()).rejects.toThrow("belongs to another site");
  expect(account.indexes.get("shop-search-1")?.mark).toBe("other");
  expect(await shop.page()).toEqual(online("one", 1));
});

it("leaves unmarked instances alone when listing search indexes for deletion", async () => {
  const account = fakeAccount();
  await openShop(account).deploy(withSearch("one"));
  for (const id of ["other", "archive"]) account.indexes.set(id, { mark: "", filters: new Set() });
  const shop = withSearchList(account, {
    success: true,
    result: [
      { id: "other" },
      { id: "archive", metadata: { created_from_aisearch_wizard: true } },
      {
        id: "shop-search-1",
        metadata: { worker_domain: "pakshi:shop" },
        public_endpoint_params: { enabled: false },
      },
    ],
  });
  await shop.destroy();
  expect([...account.indexes.keys()]).toEqual(["other", "archive"]);
});

it.each([
  { problem: "malformed errors", body: { success: true, errors: {}, result: [] } },
  { problem: "missing result", body: { success: true } },
  { problem: "invalid result", body: { success: true, result: {} } },
  { problem: "failure without details", body: { success: false, result: [] } },
])("rejects an AI Search list with $problem", async ({ body }) => {
  const shop = withSearchList(fakeAccount(), body);
  await expect(shop.listSearchInstances()).rejects.toMatchObject({
    _tag: "CloudflareError",
    status: 200,
  });
});

it("leaves the site and index intact when the AI Search list omits success", async () => {
  const account = fakeAccount();
  await openShop(account).deploy(withSearch("one"));
  const shop = withSearchList(account, { result: [] });
  await expect(shop.destroy()).rejects.toMatchObject({ _tag: "CloudflareError", status: 200 });
  expect(await shop.page()).toEqual(online("one", 1));
  expect([...account.indexes.keys()]).toEqual(["shop-search-1"]);
});

it("leaves a Worker alone if another owner takes its name during creation", async () => {
  const { account, deploy } = openShop();
  account.before("/workers/workers", async () => {
    account.workers.set("shop", {
      name: "shop",
      tags: ["other"],
      versions: [],
      deployments: [],
      unsettled: 0,
      subdomain: { enabled: true, previews_enabled: false },
    });
  });

  await expect(deploy(buildOf("one"))).rejects.toThrow("belongs to another site");
  expect(account.workers.get("shop")).toMatchObject({ tags: ["other"], versions: [] });
  expect(account.buckets.size).toBe(0);
});

it("refuses to delete a workflow that runs a different Worker", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  shop.account.workflows.set("shop-backups", { script_name: "other", class_name: "NightlyBackup" });

  await expect(shop.destroy()).rejects.toThrow("another Worker");
  expect(shop.account.workflows.get("shop-backups")?.script_name).toBe("other");
  expect(await shop.page()).toEqual(online("one", 1));
});

it("reports the missing permission when Cloudflare refuses to delete a workflow", async () => {
  const account = fakeAccount();
  await openShop(account).deploy(buildOf("one"));
  const denied = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      return request.method === "DELETE" && request.url.endsWith("/workflows/shop-backups")
        ? Response.json(
            { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
            { status: 403 },
          )
        : account.fetch(request);
    },
  });

  await expect(denied.destroy()).rejects.toMatchObject({
    _tag: "PermissionMissing",
    permission: "Workers Scripts: Edit",
  });
  expect(await denied.page()).toEqual(online("one", 1));
});

it("only takes and deletes what is Pakshi's", async () => {
  const account = fakeAccount();
  const shop = openShop(account);
  account.buckets.add("shop-files");
  await expect(shop.deploy(buildOf("one"))).rejects.toThrow("a bucket called shop-files");
  await expect(shop.destroy()).rejects.toThrow("Nothing was deleted");
  expect([...account.buckets]).toEqual(["shop-files"]);
  expect(account.workers.size).toBe(0);

  account.buckets.delete("shop-files");
  account.buckets.add("shop");
  const worker = {
    tags: [],
    versions: [],
    deployments: [],
    unsettled: 0,
    subdomain: { enabled: true, previews_enabled: false },
  };
  account.workers.set("shop-admin", { ...worker, name: "shop-admin" });
  account.indexes.set("shop-search-old", { mark: "", filters: new Set() });
  await shop.deploy(withSearch("one"));
  await shop.destroy();
  expect([...account.indexes.keys()]).toEqual(["shop-search-old"]);
  expect([...account.workers.keys()]).toEqual(["shop-admin"]);
  // The site's database went with the Worker that had its object.
  expect(account.databases.size).toBe(0);
  expect([...account.buckets]).toEqual(["shop"]);
});

it("puts a site online under the name of one that was deleted", async () => {
  const shop = openShop();
  await shop.deploy(withSearch("one"));
  await shop.destroy();
  await shop.deploy(withSearch("two"));
  expect(await shop.page()).toEqual(online("two", 1));
});

it("deletes a site whose webhook stays at the payment provider, and says so", async () => {
  const webhook = {
    provider: "Stripe",
    account: "acct_1",
    url: "https://shop.example/pakshi/webhooks/stripe",
  };
  const answering = openShop();
  await answering.deploy(buildOf("one"));
  for (const database of answering.account.databases.values()) database.webhooks = [webhook];
  expect(await answering.destroy()).toMatchObject({ webhooks: [webhook] });
  expect(answering.account.workers.size).toBe(0);

  const broken = openShop();
  await broken.deploy(buildOf("one"));
  Object.assign(broken.account.liveVersion("shop-runtime") ?? {}, { modules: [] });
  expect(await broken.destroy()).toEqual({ webhooks: null, address });
  expect(broken.account.workers.size).toBe(0);
});

it.each(
  (["before", "after"] as const).flatMap((when) =>
    ["shop-search-1", "shop-backups", "shop-files", "shop-workflows", "shop-runtime", "shop"].map(
      (resource) => ({ when, resource }),
    ),
  ),
)(
  "finishes deleting the site after stopping $when removing $resource",
  async ({ when, resource }) => {
    const shop = openShop();
    await shop.deploy(withEverything("one"));
    await shop.stopAt(
      "destroy",
      when,
      (request) =>
        request.method === "DELETE" && new URL(request.url).pathname.endsWith("/" + resource),
    );
    if (shop.account.workers.size) await shop.destroy();
    expect(await shop.page()).toBeNull();
    const { workers, databases, buckets, workflows, indexes } = shop.account;
    expect([workers, databases, buckets, workflows, indexes].map(({ size }) => size)).toEqual([
      0, 0, 0, 0, 0,
    ]);
  },
);

it("looks after a site whose owner uploads it with a tool of their own, and leaves the rest to that", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("one"));
  // As `cf` uploads them: without Pakshi's tags, and with the binding of `npx pakshi runtime`.
  for (const [name, worker] of shop.account.workers) {
    const [live] = worker.versions;
    if (!live) throw new Error(`${name} has no version.`);
    shop.account.workers.set(name, { ...worker, tags: [] });
    Object.assign(live, { annotations: { "workers/tag": "" } });
    if (name === "shop-runtime")
      Object.assign(live, {
        bindings: [...live.bindings, { type: "plain_text", name: "FOLLOWS_SITE", text: "true" }],
      });
  }
  const result = await shop.inviteFirstOwner("olga@shop.example");
  expect(result).toMatchObject({
    status: "handoff",
    url: expect.stringContaining("/studio/invitation#"),
  });
  expect(await shop.inviteFirstOwner("other@shop.example")).toMatchObject({ status: "pending" });
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
  const before = [...shop.account.workers.keys()];
  await expect(shop.deploy(buildOf("two"))).rejects.toMatchObject({ _tag: "OwnTool" });
  await expect(shop.setSecret("STRIPE_SECRET_KEY", "sk_1")).rejects.toMatchObject({
    _tag: "OwnTool",
  });
  await expect(shop.destroy()).rejects.toMatchObject({ _tag: "OwnTool" });
  expect([...shop.account.workers.keys()]).toEqual(before);
  expect(await shop.page()).toEqual(online("one", 1));
});

it("keeps search and analytics on the Runtime through release and rollback", async () => {
  const shop = openShop();
  const build = withSearch("shop");
  await expect(shop.deployWithVisits(build, "traffic")).rejects.toMatchObject({
    _tag: "ServiceMissing",
  });
  await openShop(shop.account, "traffic").deploy(buildOf("collector"));
  await shop.deploy(build);
  const binding = (worker: string, target = "VISITS") =>
    shop.account.liveVersion(worker)?.bindings.find(({ name }) => name === target);
  expect(binding("shop-runtime")).toBeUndefined();
  await shop.deployWithVisits(build, "traffic");
  const first = binding("shop-runtime");
  expect(first).toMatchObject({
    service: "traffic",
    props: { site: expect.stringMatching(/^own-/u) },
  });
  expect(binding("shop")).toBeUndefined();
  const instance = { type: "ai_search", instance_name: "shop-search-1" };
  expect(binding("shop", "AI_SEARCH")).toBeUndefined();
  expect(binding("shop-runtime", "VERSION")?.type).toBe("version_metadata");
  expect(binding("shop-runtime", "AI_SEARCH")).toMatchObject(instance);
  await shop.deployWithVisits(buildOf("winter"), "traffic");
  await shop.rollBack();
  expect(binding("shop-runtime")).toEqual(first);
  expect(binding("shop-runtime", "AI_SEARCH")).toMatchObject(instance);
  await shop.deploy(build);
  expect(binding("shop-runtime")).toBeUndefined();
});

it.each([
  { alternate: "www.shop.example", expected: "https://www.shop.example" },
  { alternate: null, expected: address },
])(
  "skips a pending domain when replacing the main address with $expected",
  async ({ alternate, expected }) => {
    const account = fakeAccount();
    const shop = openShop({
      ...account,
      async fetch(input, init) {
        const request = new Request(input, init);
        return new URL(request.url).hostname === "pending.shop.example"
          ? new Response(null, { status: 503 })
          : account.fetch(request);
      },
    });
    await shop.deploy(buildOf("one"));
    await shop.addDomain("shop.example");
    expect(await shop.addDomain("pending.shop.example")).toMatchObject({ ready: false });
    if (alternate) await shop.addDomain(alternate);

    expect(await shop.removeDomain("shop.example")).toMatchObject({ main: expected });
    expect(await shop.status()).toMatchObject({ main: expected });
    expect(await shop.page(expected)).toEqual(online("one", 1));
  },
);

it("reads and rolls back only the selected site in a shared account", async () => {
  const shop = openShop();
  const school = openShop(shop.account, "school");
  await shop.deploy(buildOf("shop"));
  await school.deploy(buildOf("term one"));
  await school.deploy(buildOf("term two"));
  expect(await (await school.askRuntime("/deploy/status")).json()).toMatchObject({ live: 2 });
  await school.rollBack();
  expect(await school.page()).toEqual(online("term one", 1));
  expect(await school.status()).toMatchObject({ name: "school", release: 1, unfinished: false });
  expect(await shop.page()).toEqual(online("shop", 1));
  await school.destroy();
  expect(await shop.status()).toMatchObject({ name: "shop", release: 1, unfinished: false });
});

it("serves the live page to visitors while checking an unpublished release", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("autumn"));
  let during;
  shop.account.before("/pakshi/release", async () => {
    during = await shop.page();
  });
  await shop.deploy(buildOf("winter"));
  expect(during).toEqual(online("autumn", 1));
  expect(await shop.page()).toEqual(online("winter", 2));
});

it("cleans up the search index after an interrupted first Runtime upload", async () => {
  const shop = openShop();
  await shop.stopAt(withSearch("first"), "before", (request) => {
    const url = new URL(request.url);
    return url.pathname.endsWith("/shop-runtime/versions") && url.searchParams.has("deploy");
  });
  expect(shop.account.indexes.has("shop-search-1")).toBe(true);
  await shop.destroy();
  expect(shop.account.indexes.size).toBe(0);
  expect(shop.account.workers.size).toBe(0);
});

it.each(["set", "delete"])(
  "reports a failed payment provider refresh after a secret change (%s)",
  async (change) => {
    const shop = openShop();
    await shop.setSecret("STRIPE_ACCOUNT", "acct_1");
    const key = "STRIPE_SECRET_KEY";
    if (change === "delete") await shop.setSecret(key, "sk_1");
    await shop.deploy(buildOf("shop", { payments: { currencies: { GBP: "stripe" } } }));
    const disconnected = openShop({
      ...shop.account,
      async fetch(input, init) {
        const request = new Request(input, init);
        return request.url.endsWith("/deploy/activate")
          ? new Response("Provider unavailable", { status: 500 })
          : shop.account.fetch(request);
      },
    });
    const refresh =
      change === "set" ? disconnected.setSecret(key, "sk_1") : disconnected.deleteSecret(key);
    await expect(refresh).rejects.toMatchObject({
      _tag: "RuntimeFailed",
      detail: "Provider unavailable",
    });
    expect((await shop.listSecrets()).runtime.toSorted()).toEqual(
      change === "set" ? ["STRIPE_ACCOUNT", key] : ["STRIPE_ACCOUNT"],
    );
    expect(await shop.page()).toEqual(online("shop", 1));
  },
);

it("deploys local word search without AI Search permission", async () => {
  const shop = openShop();
  shop.account.refuseSearch();
  await shop.deploy(
    buildOf("local", {
      collections: { articles: { made: "content", fields: { title: { kind: "text" } } } },
      search: { articles: { title: "fullText" } },
    }),
  );
  expect(shop.account.indexes.size).toBe(0);
  expect(await shop.page()).toEqual(online("local", 1));
});

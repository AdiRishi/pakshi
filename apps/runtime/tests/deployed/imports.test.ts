import { shopCollections } from "@repo/definition";
import { deployPath, type DeployerPurpose } from "@repo/definition/hosting";
import { createStaffClient } from "@repo/staff-client";
import { assert, expect, it } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { askAsSite, openAsOwner, openSite, siteOf, studioAddress } from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const site = siteOf({
  languages: ["en", "fr"],
  shop,
  payments: { currencies: { GBP: "stripe" } },
  collections: {
    ...shopCollections(shop),
    news: { made: "content", fields: { title: { kind: "text", translated: true } } },
    reviews: { made: "records", moderated: true, fields: { title: { kind: "text" } } },
    rooms: { made: "records", fields: { title: { kind: "text" } } },
  },
});

async function importing(purpose: DeployerPurpose) {
  await openSite(site);
  const { post } = await openDeployer(studioAddress, purpose);
  return createStaffClient({
    send: (path, { body }) => {
      assert(typeof body === "string");
      return post(deployPath + path, body);
    },
  });
}

async function visible(
  collection: string,
  id: string,
  language: string | null = null,
  actor: "business" | "visitor" = "visitor",
) {
  const response = await askAsSite(
    "data.get",
    { collection, by: { id }, language, include: [], withPrivate: false },
    null,
    actor === "business" ? null : { guest: "reader" },
  );
  return response.json();
}

const words = (language: string, title: string) => ({
  language,
  values: { title },
  seo: { title: null, description: null },
  oldPaths: [],
});
const denied = { code: "not_allowed" };

it("refuses publication by an older import command before it saves a file", async () => {
  const client = await importing("import");
  const entries = [{ id: "lake", languages: [words("en", "Summer")] }];
  const check = (publish: boolean) =>
    client.call("import.check", { collection: "news", entries, files: [], publish });
  await expect(check(true)).rejects.toMatchObject(denied);
  expect(await check(false)).toMatchObject([{ problems: [] }]);
});

it("keeps imported translations private until staff publish each one", async () => {
  const client = await importing("everything");
  const run = crypto.randomUUID();
  const collection = "news";
  const id = "lake";
  const entry = { id, languages: [words("en", "Summer"), words("fr", "Été")] };
  const save = { run, collection, entries: [{ entry, source: "lake.json" }] };
  expect(await client.call("import.save", save)).toEqual([null]);
  await expect(
    client.call("import.publish", {
      run,
      collection,
      entries: [{ id, languages: ["en", "fr"], publishedAt: null }],
    }),
  ).rejects.toMatchObject(denied);
  expect(await visible(collection, id, "en")).toEqual({ ok: null });
  const owner = await openAsOwner("Olga");
  const { state } = await owner.call("content.open", { collection, id });
  assert.isOk(state);
  await owner.call("content.publish", {
    collection,
    id,
    languages: ["en"],
    revision: state.revision,
  });
  expect(await visible(collection, id, "en")).toMatchObject({ ok: { title: "Summer" } });
  expect(await visible(collection, id, "fr")).toEqual({ ok: null });
  const { items } = await owner.call("activity.list", { search: null, cursor: null });
  expect(items.filter(({ operation }) => operation === "content.publish")).toMatchObject([
    { by: { name: "Olga" } },
  ]);
  expect(await client.call("import.save", save)).toMatchObject([{ isStaffs: true }]);
});

it("applies ordinary rows at once but leaves review approval to staff", async () => {
  const client = await importing("import");
  const run = crypto.randomUUID();
  const id = "kiln";
  const entry = { id, languages: [words("en", "Kiln")] };
  for (const collection of ["rooms", "reviews"]) {
    expect(
      await client.call("import.save", {
        run,
        collection,
        entries: [{ entry, source: "sheet" }],
      }),
    ).toEqual([null]);
  }
  expect(await visible("rooms", id, null, "business")).toMatchObject({ ok: { title: "Kiln" } });
  await expect(
    client.call("import.publish", {
      run,
      collection: "reviews",
      entries: [{ id, languages: ["en"], publishedAt: null }],
    }),
  ).rejects.toMatchObject(denied);
  expect(await visible("reviews", id)).toEqual({ ok: null });
  const owner = await openAsOwner();
  await owner.call("records.approve", { collection: "reviews", id });
  expect(await visible("reviews", id)).toMatchObject({ ok: { title: "Kiln" } });
});

it("imports prices and stock while staff review the product and its category", async () => {
  const client = await importing("import");
  const products = [
    {
      title: "Cup",
      slug: "cup",
      categories: [["Pottery"]],
      variants: [{ line: 2, price: { $money: [900, "GBP"] as const }, stock: 5 }],
    },
  ];
  await expect(
    client.call("shop.import_products", { products, publish: true }),
  ).rejects.toMatchObject(denied);
  await expect(client.call("shop.check_import", { products, publish: true })).rejects.toMatchObject(
    denied,
  );
  const saved = await client.call("shop.import_products", { products });
  expect(saved.products).toMatchObject([{ did: "new", published: false }]);
  const product = saved.products[0]?.id;
  const category = saved.categories[0]?.id;
  assert.isOk(product);
  assert.isOk(category);
  const owner = await openAsOwner();
  expect(await owner.call("shop.prices", { products: [product] })).toMatchObject([
    { price: { $money: [900, "GBP"] } },
  ]);
  expect(await owner.call("stock.of", { products: [product] })).toMatchObject([{ onShelf: 5 }]);
  expect(await visible("shop/products", product, "en")).toEqual({ ok: null });
  expect(await visible("shop/categories", category, "en")).toEqual({ ok: null });
  await owner.call("shop.import_products", { products, publish: true });
  expect(await visible("shop/products", product, "en")).toMatchObject({ ok: { title: "Cup" } });
  expect(await visible("shop/categories", category, "en")).toMatchObject({
    ok: { title: "Pottery" },
  });
});

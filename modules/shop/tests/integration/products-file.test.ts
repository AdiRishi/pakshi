import { categoriesCollection, productsCollection } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { readProductsFile } from "../../src/rules/products-file.ts";
import { addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { mira, openShop, pounds } from "../site.ts";

type Shop = Awaited<ReturnType<typeof openShop>>;

const inFile = (rows: readonly string[]) => {
  const { products, mistakes } = readProductsFile(rows.join("\n"), { currency: "GBP" });
  expect(mistakes).toEqual([]);
  return { products };
};
const load = (shop: Shop, ...rows: readonly string[]) =>
  shop.staff("shop.import_products", inFile(rows));

const draftsOf = async (shop: Shop, collection = productsCollection) => {
  const found = await shop.rows(
    `SELECT id, revision, draft FROM pakshi_entries WHERE collection = '${collection}' ORDER BY created_at, id`,
  );
  return found.map(({ id, revision }) => ({ id: String(id), revision: String(revision) }));
};
const publish = async (shop: Shop, id: string | null, values: { [name: string]: Json } = {}) => {
  const draft = (await draftsOf(shop)).find((one) => one.id === id);
  await shop.publishProduct({ id: id ?? "", revision: draft?.revision ?? null }, values);
};
const seen = async (shop: Shop) =>
  (
    await shop.call("shop.products.list", {
      category: null,
      search: null,
      limit: 25,
      cursor: null,
      language: "en-GB",
    })
  ).items;

const file = [
  "Product,Categories,Tags,Option 1,Value 1,Price,Stock,SKU,Weight in grams",
  "Moor jumper,Clothes > Knitwear,wool,Size,S,18,5,MJ-S,310",
  "Moor jumper,,,Size,M,19.50,∞,MJ-M,340",
  "Mug,,,,,9,,MUG,",
];

it("finds products in categories created during the same import", async () => {
  const shop = await openShop();
  const input = inFile([
    "Product,Categories,Price",
    "Silk scarf,Clothes,12",
    "Wool scarf,Clothes > Knitwear,15",
  ]);
  await shop.staff("shop.import_products", { ...input, publish: true });
  const page = { language: "en-GB", search: "scarf", limit: 10, cursor: null, total: true };
  const list = (category: string) => shop.call("shop.products.list", { ...page, category });
  expect(await list("knitwear")).toMatchObject({ items: [{ title: "Wool scarf" }], total: 1 });
  expect((await list("clothes")).total).toBe(2);
});

it("makes drafts of a file, and the same file again changes nothing", async () => {
  const shop = await openShop();
  const checked = await shop.staff("shop.check_import", inFile(file));
  expect(await draftsOf(shop)).toEqual([]);

  const first = await load(shop, ...file);
  expect(first.products).toMatchObject([
    { did: "new", stock: 2, problems: [] },
    { did: "new", stock: 0, problems: [] },
  ]);
  expect(checked.products.map(({ did, stock }) => [did, stock])).toEqual([
    ["new", 2],
    ["new", 0],
  ]);
  expect(first.categories.map(({ name }) => name)).toEqual(["Clothes", "Clothes > Knitwear"]);
  expect(await seen(shop)).toEqual([]);

  const drafts = await draftsOf(shop);
  const again = await load(shop, ...file);
  expect(again).toMatchObject({ products: [{ did: "same" }, { did: "same" }], categories: [] });
  expect(await draftsOf(shop)).toEqual(drafts);
  expect(await draftsOf(shop, categoriesCollection)).toHaveLength(2);

  const [jumper] = first.products;
  await publish(shop, jumper?.id ?? null);
  expect(await seen(shop)).toMatchObject([
    {
      title: "Moor jumper",
      tags: ["wool"],
      variants: [
        { options: { Size: "S" }, price: pounds(1800), inStock: true },
        { options: { Size: "M" }, price: pounds(1950), inStock: true },
      ],
    },
  ]);
});

it("changes what the file says of a product, and leaves everything else", async () => {
  const shop = await openShop();
  const { id, ids } = await addProduct(shop, {
    sizes: { S: [1800, 5], M: [1800, 3] },
    more: { maker: "Olga", tags: "wool" },
  });
  const { products } = await load(
    shop,
    "Address,Product,Option 1,Value 1,Price,Stock,SKU",
    "moor-jumper,Moor jumper,Size,s,20,,MJ-S",
    "moor-jumper,Moor jumper,Size,L,21,2,MJ-L",
  );
  expect(products).toMatchObject([{ id, did: "changed", stock: 1 }]);
  const stock = await stockOf(shop, id);
  expect([stock(ids["S"])?.stock, stock(ids["M"])?.stock]).toEqual([5, 3]);

  // From now on it is known by its SKU, whatever it is called.
  await load(shop, "Product,Price,SKU", "Highland jumper,22,mj-s");
  await publish(shop, id);
  expect(await seen(shop)).toMatchObject([
    {
      title: "Highland jumper",
      slug: "moor-jumper",
      maker: "Olga",
      tags: ["wool"],
      variants: [
        { id: ids["S"], price: pounds(2200) },
        { id: ids["M"], price: pounds(1800) },
        { options: { Size: "L" }, price: pounds(2100) },
      ],
    },
  ]);
});

it("changes buyers' prices without publishing the rest of the spreadsheet", async () => {
  const shop = await openShop();
  const { id } = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const rows = ["Product,Option 1,Value 1,Price,MRP,Tags", "Moor jumper,Size,S,16,21,wool"];
  await shop.staff("shop.check_import", inFile(rows));
  expect(await seen(shop)).toMatchObject([{ variants: [{ price: pounds(1800) }] }]);
  await load(shop, ...rows);
  expect(await seen(shop)).toMatchObject([
    {
      tags: [],
      variants: [{ price: pounds(1600), recommended: pounds(2100) }],
    },
  ]);
  const drafts = await draftsOf(shop);
  const result = await load(shop, "Product,Option 1,Value 1,Price", "Moor jumper,Size,S,17");
  expect(result.products).toMatchObject([{ id, did: "changed" }]);
  expect(await draftsOf(shop)).toEqual(drafts);
  expect(await seen(shop)).toMatchObject([
    {
      variants: [{ price: pounds(1700), recommended: pounds(2100) }],
    },
  ]);
});

it("refuses a product beside its row, and still takes the others", async () => {
  const shop = await openShop();
  await load(shop, "Product,Price,SKU", "Mug,9,A", "Cup,8,B");
  const { products } = await load(
    shop,
    "Product,Value 1,Price,SKU",
    "Mug,Blue,9,A",
    "Mug,Red,9,B",
    "Plate,,6,C",
  );
  expect(products.map(({ did, problems }) => [did, problems[0]?.line])).toEqual([
    ["refused", 2],
    ["new", undefined],
  ]);
  expect(await draftsOf(shop)).toHaveLength(3);
});

it("refuses a price or a stock from somebody who may not change those", async () => {
  const shop = await openShop();
  await load(shop, "Product,Price,Stock,SKU", "Mug,9,1,A");
  const staff = { ...mira, permissions: ["products.read", "products.edit"] as const };
  const as = async (...rows: readonly string[]) => {
    const { products } = await shop.staff("shop.import_products", inFile(rows), { staff });
    return products.map(({ did }) => did);
  };
  expect(await as("Product,Price,SKU", "Mug,10,A")).toEqual(["refused"]);
  expect(await as("Product,Stock,SKU", "Mug,2,A")).toEqual(["refused"]);
  expect(await as("Product,Tags,SKU,Weight in grams", "Mug,blue,A,300")).toEqual(["changed"]);
});

it("keeps sales and recounts when a corrected file repeats a count", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const header = "Product,SKU,Price,Stock";
  const first = await load(shop, header, "Mug,MUG,9,5");
  const id = first.products[0]?.id ?? "";
  await publish(shop, id);
  const variant = (await seen(shop))[0]?.variants[0]?.id ?? "";
  const buyer = browserOf(shop, "asha");
  await buyer.add(variant, 2);
  await buyer.buy({ delivery: "post" });
  await load(shop, header, "Mug,MUG,8,5");
  expect((await stockOf(shop, id))(variant)).toMatchObject({ stock: 3, toSend: 2 });
  const [current] = await shop.staff("stock.of", { products: [id] });
  await shop.staff("stock.count", {
    once: "recount",
    changes: [{ product: id, variant, from: 5, to: 4, revision: current?.revision ?? 0 }],
  });
  await load(shop, header, "Mug,MUG,8,5");
  expect((await stockOf(shop, id))(variant)).toMatchObject({ stock: 2, toSend: 2 });
  await load(shop, header, "Mug,MUG,8,7");
  expect((await stockOf(shop, id))(variant)).toMatchObject({ stock: 5, toSend: 2 });
});

it("keeps prices and counts with each named measurement after sorting the rows", async () => {
  const shop = await openShop();
  const header = "Product,Option 1,Value 1,Option 2,Value 2,Price,Stock";
  const first = "Jeans,Waist,30,Length,32,40,2";
  const second = "Jeans,Waist,32,Length,30,60,4";
  const imported = await load(shop, header, first, second);
  const id = imported.products[0]?.id ?? "";
  await publish(shop, id);
  await load(shop, header, second, first);
  const variants = (await seen(shop))[0]?.variants ?? [];
  const stock = await stockOf(shop, id);
  expect(variants.map(({ id, options, price }) => [options, price, stock(id)?.stock])).toEqual([
    [{ Waist: "30", Length: "32" }, pounds(4000), 2],
    [{ Waist: "32", Length: "30" }, pounds(6000), 4],
  ]);
});

it("reprices several sizes by SKU without repeating the options", async () => {
  const shop = await openShop();
  const first = await load(
    shop,
    "Product,Option 1,Value 1,SKU,Price",
    "Jumper,Size,S,JUM-S,10",
    "Jumper,Size,L,JUM-L,10",
  );
  await publish(shop, first.products[0]?.id ?? null);
  await load(shop, "Product,SKU,Price", "Jumper,JUM-L,14", "Jumper,JUM-S,12");
  expect(await seen(shop)).toMatchObject([
    {
      variants: [
        { options: { Size: "S" }, price: pounds(1200) },
        { options: { Size: "L" }, price: pounds(1400) },
      ],
    },
  ]);
});

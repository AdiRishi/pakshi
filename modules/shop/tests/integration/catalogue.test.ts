import { deleteEntry, openDraft, publish, saveDraft, unpublish } from "@repo/data";
import { categoriesCollection, productsCollection } from "@repo/definition";
import type { HandleMessage } from "@repo/definition/wire";
import type { Visitor } from "@repo/module/runtime";
import { expect, it } from "vitest";

import type { Product } from "../../src/contract/index.ts";
import { tidy } from "../../src/tidy.ts";
import { addProduct, browserOf, setDelivery } from "../buyer.ts";
import { day, openShop, pounds, type Shop } from "../site.ts";

const visitor: Visitor = { session: null, guest: null, preview: null, address: null };
interface NewCategory {
  readonly inFrench?: string;
  readonly parentId?: string | null;
  readonly position?: number;
  readonly firstIds?: readonly string[];
  readonly rule?: { readonly tags?: string; readonly days?: number };
  readonly onlyInStock?: boolean;
}
/** Publishes a category, or changes the one with this ID. */
async function saveCategory(
  shop: Shop,
  id: string,
  title: string,
  { inFrench = title, ...more }: NewCategory = {},
) {
  const entry = { collection: categoriesCollection, id };
  const [known] = await shop.rows("SELECT revision FROM pakshi_entries WHERE id = ?", id);
  let revision = known ? String(known["revision"]) : null;
  for (const [language, name] of [
    ["en-GB", title],
    ["fr", inFrench],
  ] as const)
    ({ revision } = await shop.during(
      saveDraft({ ...entry, language, values: { title: name, ...more }, revision }),
    ));
  await shop.during(publish({ ...entry, languages: ["en-GB", "fr"], revision: revision ?? "" }));
  await shop.settle();
}
/** The first page of all products, for a test that changes a part of it. */
const firstPage = {
  category: null,
  search: null,
  limit: 25,
  cursor: null,
  language: "en-GB",
};
interface Listed {
  readonly category: string | null;
  readonly search: string | null;
  readonly tag: string;
  readonly options: { readonly [name: string]: string };
  readonly inStock: boolean;
}
const listOf = async (
  shop: Shop,
  { category = null, search = null, ...more }: Partial<Listed>,
  limit = 25,
) => {
  const titles: (Product[string] | undefined)[] = [];
  let cursor: string | null = null;
  do {
    const page: { readonly items: readonly Product[]; readonly nextCursor: string | null } =
      await shop.call(
        "shop.products.list",
        { ...firstPage, ...more, category, search, limit, cursor },
        { visitor },
      );
    titles.push(...page.items.map(({ title }) => title));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return titles;
};

it("updates postage, tax and barcode search and withdraws a format on republication", async () => {
  const shop = await openShop();
  await setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Royal Mail" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    notFor: [],
    freeFrom: null,
    price: {
      by: "weight",
      gramsWithout: 600,
      steps: [
        { upTo: 500, price: pounds(395) },
        { upTo: null, price: pounds(695) },
      ],
    },
  });
  const book = { id: "paper", options: [{ name: "Format", value: "Paper" }], price: pounds(900) };
  const audio = {
    id: "audio",
    options: [{ name: "Format", value: "Audio" }],
    price: pounds(700),
    barcode: "9780140328721",
  };
  const barcode = "9780306406157";
  const title = "Moor tales";
  const first = await shop.publishProduct({}, { title, variants: [book, audio] });
  await shop.staff("stock.count", {
    once: "delivery",
    changes: [book, audio].map(({ id }) => ({
      product: first.id,
      variant: id,
      revision: 0,
      from: 0,
      to: 3,
    })),
  });
  const buy = async (guest: string) => {
    const buyer = browserOf(shop, guest);
    await buyer.add(book.id);
    const order = await buyer.buy({ delivery: "post" });
    const { lines } = await shop.staff("taxes.of_order", { order });
    return { item: lines[0], delivery: lines[1] };
  };
  expect(await buy("first")).toMatchObject({
    item: { code: null, taxes: [{ amount: 150 }] },
    delivery: { value: 695 },
  });

  await shop.publishProduct(first, {
    title,
    variants: [{ ...book, barcode, grams: 310, hsCode: "4901.99", taxClass: "books" }],
  });
  expect(
    await shop.staff("stock.list", { show: "all", search: barcode, cursor: null }),
  ).toMatchObject({
    items: [{ variant: book.id }],
  });
  expect(
    await shop.staff("stock.items", { show: "all", search: audio.barcode, cursor: null }),
  ).toMatchObject({
    items: [{ id: audio.id, free: 3 }],
  });
  expect(await buy("second")).toMatchObject({
    item: { code: "4901.99", taxes: [{ amount: 0 }] },
    delivery: { value: 395 },
  });
  expect(
    (await shop.staff("catalogue.availability", { products: [first.id] })).variants,
  ).toContainEqual(
    expect.objectContaining({ variant: audio.id, isPublished: false, buyableIn: [] }),
  );
  await expect(browserOf(shop, "third").add(audio.id)).rejects.toMatchObject({ code: "not_found" });
});

it("gives a product with its choices, its page and the site's own fields", async () => {
  const shop = await openShop();
  await saveCategory(shop, "knits", "Knitwear");
  const { id, ids } = await addProduct(shop, {
    sizes: { S: [1800, 1], M: [1500, 0] },
    more: { categoryIds: ["knits"], maker: "Olga" },
  });
  const get = (by: { id: string } | { slug: string }) =>
    shop.call("shop.products.get", { by, language: "en-GB" }, { visitor });
  const product = await get({ slug: "moor-jumper" });
  expect(product).toMatchObject({
    id,
    title: "Moor jumper",
    categories: [{ slug: "knitwear", title: "Knitwear" }],
    from: pounds(1500),
    options: [{ name: "Size", values: ["S", "M"] }],
    variants: [
      { id: ids["S"], options: { Size: "S" }, price: pounds(1800), was: null, inStock: true },
      { id: ids["M"], inStock: false },
    ],
    maker: "Olga",
    url: { $path: "/en-GB/products/moor-jumper" },
    seo: { title: "Moor jumper" },
  });
  expect(await get({ id })).toEqual(product);
  await shop.unpublishProduct(id);
  expect(await get({ id })).toBeNull();
});

it("lists a new product immediately and shows the renamed draft only in preview", async () => {
  const shop = await openShop();
  const entry = { collection: productsCollection, id: "scarf", language: "en-GB" };
  const variants = [{ id: "blue", options: [] }];
  await shop.staff("shop.set_prices", {
    changes: [{ product: entry.id, variant: "blue", price: { from: null, to: pounds(1800) } }],
  });
  const saved = await shop.during(
    saveDraft({ ...entry, revision: null, values: { title: "Scarf", variants } }),
  );
  await shop.during(publish({ ...entry, languages: ["en-GB"], revision: saved.revision }));
  const list = (preview: string | null) =>
    shop.call("shop.products.list", firstPage, { visitor: { ...visitor, preview } });
  const justPublished = await list(null);
  expect(await listOf(shop, { search: "scarf" })).toEqual(["Scarf"]);
  await shop.settle();
  const published = await shop.staff("content.open", {
    collection: entry.collection,
    id: entry.id,
  });
  await shop.during(
    saveDraft({
      ...entry,
      revision: published.state?.revision ?? null,
      values: { title: "Better scarf", variants },
    }),
  );
  const { url } = await shop.staff("content.preview", entry);
  const response = await shop.fetchPage(new Request(url), { visitor });
  const preview = /__Host-pakshi-preview=([^;]+)/u.exec(
    response.headers.get("Set-Cookie") ?? "",
  )?.[1];
  expect(await list(preview ?? null)).toMatchObject({ items: [{ title: "Better scarf" }] });
  expect(await list(null)).toMatchObject({ items: [{ title: "Scarf" }] });
  expect(justPublished).toMatchObject({ items: [{ title: "Scarf" }] });
});

it("changes search terms and the size in stock together when staff republish", async () => {
  const shop = await openShop();
  await saveCategory(shop, "hiking", "Hiking");
  const { id, ids } = await addProduct(shop, {
    title: "Mountain boots",
    sizes: { "42": [14500, 1], "43": [15000, 0] },
    more: { tags: "waterproof", categoryIds: ["hiking"] },
  });
  const entry = { collection: productsCollection, id };
  const language = "en-GB";
  const { revision } = await shop.during(openDraft(entry, language));
  const draft = await shop.during(
    saveDraft({
      ...entry,
      language,
      revision,
      values: {
        title: "Desert sandals",
        tags: "summer",
        categoryIds: [],
        variants: [
          { id: ids["42"] ?? "", options: [{ name: "Size", value: "41" }] },
          { id: ids["43"] ?? "", options: [{ name: "Size", value: "43" }] },
        ],
      },
    }),
  );
  const available = (size: string) => ({ options: { Size: size }, inStock: true });
  expect(
    await listOf(shop, { category: "hiking", search: "mountain", ...available("42") }),
  ).toEqual(["Mountain boots"]);
  await shop.during(publish({ ...entry, languages: [language], revision: draft.revision }));

  expect(await listOf(shop, { search: "mountain" })).toEqual([]);
  expect(await listOf(shop, { tag: "waterproof" })).toEqual([]);
  expect(await listOf(shop, { category: "hiking" })).toEqual([]);
  expect(await listOf(shop, available("42"))).toEqual([]);
  expect(await listOf(shop, available("43"))).toEqual([]);
  expect(await listOf(shop, { search: "desert", tag: "summer", ...available("41") })).toEqual([
    "Desert sandals",
  ]);
});

it("omits a withdrawn translation before counting and paging search results", async () => {
  const shop = await openShop();
  const sizes = { "": [1200, 1] } as const;
  await addProduct(shop, { title: "Silk scarf", sizes });
  await addProduct(shop, { title: "Wool scarf", sizes });
  const english = await shop.publishProduct(
    {},
    {
      title: "Cotton scarf",
      variants: [{ id: "cotton", options: [], price: pounds(1200) }],
    },
  );
  const french = await shop.publishProduct(english, { title: "Foulard en coton" }, ["fr"]);
  await shop.during(
    unpublish({
      collection: productsCollection,
      id: french.id,
      revision: french.revision ?? "",
      languages: ["en-GB"],
    }),
  );

  const page = { ...firstPage, search: "scarf", total: true, limit: 1 };
  const first = await shop.call("shop.products.list", page, { visitor });
  expect(first).toMatchObject({ items: [{ title: "Wool scarf" }], total: 2 });
  const second = await shop.call(
    "shop.products.list",
    { ...page, cursor: first.nextCursor },
    { visitor },
  );
  expect(second).toMatchObject({ items: [{ title: "Silk scarf" }], nextCursor: null, total: 2 });
  const remaining = await shop.call(
    "shop.products.list",
    { ...page, language: "fr", search: "foulard" },
    { visitor },
  );
  expect(remaining).toMatchObject({ items: [{ title: "Foulard en coton" }], total: 1 });
});

it("fills a search page without scanning every jumper and rules out a missing second word", async () => {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  // Publishing each copy through the editor would dominate the cost of the search.
  await shop.rows(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO "content_shop/products" (id, language, published_at, "title:text", "slug:slug", more)
    SELECT 'p' || i, language, published_at - i, "title:text", 'jumper-' || i,
      json_set(more, '$."variants:list"[0].id', 'v' || i) FROM "content_shop/products", n`);
  await shop.rows(`INSERT INTO shop_terms (language, term, place, product)
    SELECT p.language, t.term, p.published_at, p.id FROM "content_shop/products" p
      CROSS JOIN shop_terms t WHERE p.id LIKE 'p%'`);
  await shop.rows(`INSERT INTO shop_variants (id, product, on_sale)
    SELECT more ->> '$."variants:list"[0].id', id, 1 FROM "content_shop/products" WHERE id LIKE 'p%'`);
  await shop.rows(`INSERT INTO shop_prices (variant, currency, price, is_staffs)
    SELECT id, 'GBP', 1800, 1 FROM shop_variants WHERE product LIKE 'p%'`);
  await shop.rows(`INSERT INTO shop_items (id, counted, stock)
    SELECT id, 1, 1 FROM shop_variants WHERE product LIKE 'p%'`);
  await shop.rows(`INSERT INTO shop_components (variant, item, units)
    SELECT id, id, 1 FROM shop_items WHERE id LIKE 'v%'`);
  const read = (search: string) =>
    shop.rowsReadBy(() => shop.call("shop.products.list", { ...firstPage, search }, { visitor }));
  const common = await read("ju");
  expect(common.rows).toBeGreaterThan(0);
  expect(common.result.items).toHaveLength(25);
  expect(common.result.items[0]).toMatchObject({ id: jumper.id, title: "Moor jumper" });
  expect(common.result.items.at(-1)).toMatchObject({
    id: "p24",
    from: pounds(1800),
    variants: [{ id: "v24", inStock: true }],
  });
  expect(common.result.nextCursor).not.toBeNull();
  expect(common.rows).toBeLessThan(1500);
  const missing = await read("jumper zebra");
  expect(missing.result).toMatchObject({ items: [], nextCursor: null });
  expect(missing.rows).toBeLessThan(1500);
});

it("refuses to publish a variant that belongs to another product", async () => {
  const shop = await openShop();
  const { ids } = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const scarf = (variants: readonly string[]) =>
    shop.publishProduct(
      {},
      {
        title: "Silk scarf",
        variants: variants.map((id) => ({ id, options: [], price: pounds(9900) })),
      },
    );
  await expect(scarf([ids["S"] ?? ""])).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringContaining("belongs to another product"),
  });
  expect(await listOf(shop, {})).toEqual(["Moor jumper"]);
  // It can be counted as soon as it is published, without waiting for a job.
  const own = crypto.randomUUID();
  await scarf([own]);
  await expect(
    shop.staff("stock.count", {
      once: "copied",
      changes: [{ product: "a-copy", variant: own, revision: 0, from: 0, to: 5 }],
    }),
  ).rejects.toMatchObject({ code: "invalid" });
});

it("lists the categories for a menu, in the language of the page", async () => {
  const shop = await openShop();
  await saveCategory(shop, "knits", "Knitwear", { inFrench: "Tricots" });
  await saveCategory(shop, "cloth", "Cloth", { inFrench: "Étoffes" });
  const menu = (language: string | null) => shop.call("shop.categories", { language }, { visitor });
  expect(await menu("en-GB")).toMatchObject([
    { slug: "cloth", title: "Cloth", parent: null },
    { slug: "knitwear", title: "Knitwear", parent: null },
  ]);
  expect((await menu("fr")).map(({ slug }) => slug)).toEqual(["etoffes", "tricots"]);
});

it("puts categories inside of each other, with the products that staff want first", async () => {
  const shop = await openShop();
  const sizes = { "": [1000, 1] } as const;
  const add = async (title: string, ...categoryIds: string[]) => {
    await shop.advance(1000);
    return (await addProduct(shop, { title, sizes, more: { categoryIds } })).id;
  };
  await saveCategory(shop, "clothes", "Clothes", { position: 2 });
  await saveCategory(shop, "home", "Home", { position: 1 });
  await saveCategory(shop, "knits", "Knits", { parentId: "clothes" });
  await add("Old scarf", "knits");
  const mug = await add("Mug", "home");
  await add("Shirt", "clothes");
  await add("New scarf", "knits");

  const menu = async () =>
    (await shop.call("shop.categories", { language: "en-GB" }, { visitor })).map(
      ({ slug, parent }) => [slug, parent],
    );
  expect(await menu()).toEqual([
    ["home", null],
    ["clothes", null],
    ["knits", "clothes"],
  ]);
  const clothes = ["New scarf", "Shirt", "Old scarf"];
  expect(await listOf(shop, { category: "clothes" }, 1)).toEqual(clothes);
  expect(await listOf(shop, { category: "knits" })).toEqual(["New scarf", "Old scarf"]);

  await saveCategory(shop, "knits", "Knits", { parentId: "home", firstIds: [mug] });
  expect(await menu()).toEqual([
    ["home", null],
    ["knits", "home"],
    ["clothes", null],
  ]);
  expect(await listOf(shop, { category: "clothes" })).toEqual(["Shirt"]);
  expect(await listOf(shop, { category: "knits" }, 1)).toEqual(["Mug", "New scarf", "Old scarf"]);
  expect(await listOf(shop, { category: "home" })).toEqual(["New scarf", "Mug", "Old scarf"]);

  await saveCategory(shop, "home", "Home", { position: 1, parentId: "knits" });
  const slugs = (await menu()).map(([slug]) => slug);
  expect(new Set(slugs)).toEqual(new Set(["clothes", "home", "knits"]));
  expect(slugs).toHaveLength(3);
});

it("fills a category by its rule, and takes out what isn't new any more", async () => {
  const shop = await openShop();
  const sizes = { "": [1000, 1] } as const;
  await saveCategory(shop, "summer", "Summer", { rule: { tags: "Linen, cotton" } });
  await saveCategory(shop, "new", "New", { rule: { days: 30 } });
  await addProduct(shop, { title: "Shirt", sizes, more: { tags: "linen, white" } });
  await shop.advance(1000);
  await addProduct(shop, { title: "Coat", sizes, more: { tags: "wool" } });
  expect(await listOf(shop, { category: "summer" })).toEqual(["Shirt"]);
  expect(await listOf(shop, { category: "new" })).toEqual(["Coat", "Shirt"]);
  expect(await listOf(shop, { tag: "WOOL" })).toEqual(["Coat"]);
  expect(await listOf(shop, { search: "white" })).toEqual(["Shirt"]);

  await saveCategory(shop, "summer", "Summer", { rule: { tags: "wool" } });
  expect(await listOf(shop, { category: "summer" })).toEqual(["Coat"]);
  await shop.advance(31 * day);
  await shop.during(tidy());
  await shop.settle();
  expect(await listOf(shop, { category: "new" })).toEqual([]);
});

it("finds products that have a size, and only what is left of it if somebody asks", async () => {
  const shop = await openShop();
  await saveCategory(shop, "left", "Left", { onlyInStock: true });
  const more = { categoryIds: ["left"] };
  await addProduct(shop, { title: "Shirt", sizes: { S: [1000, 1], M: [1000, 0] }, more });
  await shop.advance(1000);
  await addProduct(shop, { title: "Coat", sizes: { M: [1000, 1] }, more });
  await shop.advance(1000);
  await addProduct(shop, { title: "Hat", sizes: { S: [1000, 0] }, more });
  expect(await listOf(shop, { options: { Size: "S" } })).toEqual(["Hat", "Shirt"]);
  expect(await listOf(shop, { options: { Size: "M" }, inStock: true })).toEqual(["Coat"]);
  expect(await listOf(shop, { category: "left" })).toEqual(["Coat", "Shirt"]);
});

it("finds products by category and by the words that people type", async () => {
  const shop = await openShop();
  await saveCategory(shop, "knits", "Knitwear");
  const knits = { categoryIds: ["knits"] };
  const sizes = { "": [1000, 1] } as const;
  await addProduct(shop, { title: "Écharpe en laine", sizes, more: knits });
  await shop.advance(1000);
  await addProduct(shop, { title: "Moor socks", sizes, more: { ...knits, maker: "Olga" } });
  await shop.advance(1000);
  const { id } = await addProduct(shop, { title: "Moor mug", sizes });

  expect(await listOf(shop, {}, 2)).toEqual(["Moor mug", "Moor socks", "Écharpe en laine"]);
  expect(await listOf(shop, { category: "knitwear" }, 1)).toEqual([
    "Moor socks",
    "Écharpe en laine",
  ]);
  expect(await listOf(shop, { search: "echarpe" })).toEqual(["Écharpe en laine"]);
  expect(await listOf(shop, { search: "MOOR" }, 1)).toEqual(["Moor mug", "Moor socks"]);
  expect(await listOf(shop, { search: "olga sock" })).toEqual(["Moor socks"]);
  expect(await listOf(shop, { search: "moor", category: "knitwear" })).toEqual(["Moor socks"]);
  expect(await listOf(shop, { category: "mugs" })).toEqual([]);

  const counted = { ...firstPage, limit: 1, page: 2, total: true };
  const second = (more: { category?: string; search?: string }) =>
    shop.call("shop.products.list", { ...counted, ...more }, { visitor });
  expect(await second({})).toMatchObject({ items: [{ title: "Moor socks" }], total: 3 });
  expect(await second({ search: "moor" })).toMatchObject({
    items: [{ title: "Moor socks" }],
    nextCursor: null,
    total: 2,
  });

  await shop.unpublishProduct(id);
  expect(await listOf(shop, { search: "moor" })).toEqual(["Moor socks"]);

  await shop.changeFields({});
  expect(await listOf(shop, { search: "olga" })).toEqual([]);
  expect(await listOf(shop, { search: "moor" })).toEqual(["Moor socks"]);
});

it("includes public products across a page of reviews and hides withdrawn products", async () => {
  const shop = await openShop({
    collections: {
      reviews: {
        made: "records",
        fields: {
          productId: { kind: "reference", to: productsCollection, whenDeleted: "delete" },
          words: { kind: "text" },
        },
      },
    },
  });
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] }, more: { maker: "Olga" } });
  const shawl = await addProduct(shop, { title: "Shawl", sizes: { "": [900, 0] } });
  await shop.data("data.write", {
    changes: Array.from({ length: 30 }, (_, place) => ({
      collection: "reviews",
      id: `r${place}`,
      change: "create",
      values: { productId: place % 2 ? jumper.id : shawl.id, words: "Warm" },
    })),
  });
  const read = async (where = {}) =>
    (
      await shop.data("data.list", {
        collection: "reviews",
        language: null,
        include: ["product"],
        where,
        orderBy: [],
        withPrivate: false,
        limit: 30,
        cursor: null,
      })
    ).items;
  const get = (id: string) =>
    shop.call("shop.products.get", { by: { id }, language: "en-GB" }, { visitor });

  const { rows, result: all } = await shop.rowsReadBy(() => read());
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThan(150);
  expect(all).toHaveLength(30);
  const jumperPage = await get(jumper.id);
  const shawlPage = await get(shawl.id);
  expect(jumperPage).toMatchObject({ title: "Moor jumper", maker: "Olga" });
  expect(shawlPage).toMatchObject({ title: "Shawl" });
  const of = (productId: string) =>
    all.filter((review) => review["productId"] === productId).map((review) => review["product"]);
  expect(of(jumper.id)).toEqual(Array.from({ length: 15 }, () => jumperPage));
  expect(of(shawl.id)).toEqual(Array.from({ length: 15 }, () => shawlPage));

  await shop.unpublishProduct(shawl.id);
  expect(await read({ productId: shawl.id })).toMatchObject(
    Array.from({ length: 15 }, () => ({ product: null })),
  );
  await expect(read({ product: { title: "Shawl" } })).rejects.toMatchObject({
    message: "reviews.product is a product, and nothing filters by what is in one.",
  });
});

it("tells the site only when the public product changes, including its last day online", async () => {
  const shop = await openShop({ hear: ["product.published", "product.unpublished"] });
  const variant = { id: "paper", options: [], price: pounds(900) };
  const values = { title: "Moor tales", maker: "Olga", variants: [variant] };
  const first = await shop.publishProduct({}, values);
  const { id } = first;
  const get = () => shop.call("shop.products.get", { by: { id }, language: "en-GB" }, { visitor });
  const product = await get();
  const same = await shop.publishProduct(first, {
    ...values,
    variants: [{ ...variant, grams: 300 }],
  });
  const updated = await shop.publishProduct(same, { title: "More tales" });
  const changed = await get();
  await shop.during(
    deleteEntry({ collection: productsCollection, id, revision: updated.revision ?? "" }),
  );
  await shop.settle();
  expect(shop.events).toMatchObject([
    { name: "product.published", event: { product, language: "en-GB" } },
    { name: "product.published", event: { product: changed, language: "en-GB" } },
    { name: "product.unpublished", event: { product: changed, language: "en-GB" } },
  ]);
  expect(await get()).toBeNull();
});

it("delivers the published product to a webhook without a site listener", async () => {
  const deliveries: HandleMessage[] = [];
  const shop = await openShop({
    feed: {
      events: ["product.published"],
      async send(request) {
        deliveries.push(await request.json<HandleMessage>());
        return Response.json({ ok: { status: 200, answer: "", problem: null, after: null } });
      },
    },
  });
  const address = "https://feed.example/hook";
  await shop.staff("receivers.set_address", { name: "feed", address });
  const variants = [{ id: "paper", options: [], price: pounds(900) }];
  const { id } = await shop.publishProduct({}, { title: "Moor tales", variants });
  expect(deliveries).toMatchObject([
    {
      handler: "provider:webhooks.feed",
      input: {
        address,
        event: "product.published",
        data: { language: "en-GB", product: { id, title: "Moor tales", from: pounds(900) } },
      },
    },
  ]);
  expect(await shop.staff("receivers.messages", { name: "feed", cursor: null })).toMatchObject({
    items: [{ event: "product.published", state: "taken" }],
  });
});

it("reports shared price changes in every live language and takes a translation offline once", async () => {
  const shop = await openShop({ hear: ["product.published", "product.unpublished"] });
  const price = (amount: number) => ({
    variants: [{ id: "book", options: [], price: pounds(amount) }],
  });
  const english = await shop.publishProduct({}, { title: "Moor tales", ...price(900) });
  const french = await shop.publishProduct(english, { title: "Contes" }, ["fr"]);
  const before = shop.events.length;
  await shop.publishProduct(french, price(800));
  expect(shop.events.slice(before)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        event: expect.objectContaining({
          language: "fr",
          product: expect.objectContaining({ title: "Contes", from: pounds(800) }),
        }),
      }),
      expect.objectContaining({
        event: expect.objectContaining({
          language: "en-GB",
          product: expect.objectContaining({ title: "Moor tales", from: pounds(800) }),
        }),
      }),
    ]),
  );
  expect(shop.events.slice(before)).toHaveLength(2);
  await shop.unpublishProduct(english.id);
  await shop.unpublishProduct(english.id);
  expect(shop.events.filter(({ name }) => name === "product.unpublished")).toMatchObject([
    { event: { language: "en-GB", product: { title: "Moor tales" } } },
  ]);
});

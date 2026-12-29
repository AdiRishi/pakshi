import { publish, saveDraft } from "@repo/data";
import { productsCollection } from "@repo/definition";
import { wireMoney } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, browserOf, day, setDelivery } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const euro = (minor: number) => wireMoney(minor, "EUR");
const ireland = { id: "ie", name: "Ireland", currency: "EUR", countries: ["IE"], revision: 0 };

it("only offers variants priced in the selected market, before counting and paging", async () => {
  const shop = await openShop();
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 5], M: [1900, 5] } });
  await addProduct(shop, { title: "Coat", sizes: { M: [9000, 1] } });
  const variant = ids["S"] ?? "";
  await shop.staff("pricing.save_market", ireland);
  const changes = [{ product: id, variant, price: { from: null, to: euro(2300) } }];
  await shop.staff("pricing.set_prices", { market: "ie", changes });
  const buyer = browserOf(shop, "asha");
  const { visitor } = buyer;
  expect((await buyer.add(variant)).total).toEqual(pounds(1800));
  const choose = (market: string) =>
    shop.call("shop.cart.market", { market, language: null }, { visitor });
  await expect(choose("missing")).rejects.toMatchObject({ code: "not_found" });
  expect((await choose("ie")).total).toEqual(euro(2300));
  const list = (options = {}) =>
    shop.call(
      "shop.products.list",
      {
        language: null,
        search: null,
        category: null,
        options,
        limit: 1,
        cursor: null,
        total: true,
      },
      { visitor },
    );
  expect(await list()).toMatchObject({
    total: 1,
    nextCursor: null,
    items: [{ id, variants: [{ id: variant, price: euro(2300) }] }],
  });
  expect(await list({ Size: "M" })).toMatchObject({ total: 0, items: [] });
  await expect(buyer.add(ids["M"] ?? "")).rejects.toMatchObject({ code: "not_found" });
  expect((await browserOf(shop, "ben").add(variant)).total).toEqual(pounds(1800));
});

it("keeps the guest market and drops an incompatible account code on sign-in", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = ids["S"] ?? "";
  await shop.staff("pricing.save_market", ireland);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product: id, variant, price: { from: null, to: euro(2300) } }],
  });
  const account = browserOf(shop, "phone", "asha");
  await addCode(shop, { code: "HOME", takes: { percent: 10 } });
  await account.useCode("HOME");
  const guest = browserOf(shop, "phone");
  await shop.call("shop.cart.market", { market: "ie", language: null }, { visitor: guest.visitor });
  await guest.add(variant);
  const checkout = new URL(await guest.checkout()).pathname.split("/").at(-1) ?? "";
  await shop.signIn("phone", "asha");
  expect(await account.cart()).toMatchObject({
    market: "ie",
    total: euro(2300),
    problems: [],
    discount: null,
  });
  expect(
    await shop.call(
      "shop.open_checkout",
      { checkout, language: null, chosen: {}, from: "GB" },
      { visitor: account.visitor },
    ),
  ).toMatchObject({ country: "IE", lines: [{ total: euro(2300) }] });
});

it("checks the market destination and keeps euro sales out of sterling reports", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = ids["S"] ?? "";
  const saved = await shop.staff("pricing.save_market", ireland);
  await expect(
    shop.staff("pricing.save_market", { ...ireland, name: "Old" }),
  ).rejects.toMatchObject({ code: "condition" });
  const buyer = browserOf(shop, "asha");
  const { visitor } = buyer;
  expect(await shop.call("pricing.markets", {}, { visitor })).toContainEqual(saved);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product: id, variant, price: { from: null, to: euro(2300) } }],
  });
  await setDelivery(shop, {
    market: "ie",
    id: "local",
    name: { "en-GB": "Dublin" },
    help: {},
    goesTo: ["IE"],
    notTo: [],
    collects: false,
    price: { by: "order", price: euro(500) },
    notFor: [],
    freeFrom: null,
  });
  await shop.call("shop.cart.market", { market: "ie", language: null }, { visitor });
  await buyer.add(variant);
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  expect((await buyer.fill(url, page, { country: "GB", delivery: "local" })).location).toBeNull();
  const order = await buyer.buy({
    country: "IE",
    city: "Dublin",
    postcode: "D02 X285",
    delivery: "local",
  });
  expect(await buyer.order(order)).toMatchObject({ total: euro(2800) });
  const range = { from: 0, until: shop.now() + 1 };
  expect(await shop.staff("shop.sales", range)).toMatchObject({
    orders: 0,
    total: pounds(0),
    things: [],
  });
  expect((await shop.staff("shop.export_orders", range)).csv).not.toContain("28.00");
  expect((await shop.staff("shop.export_orders", { ...range, currency: "EUR" })).csv).toContain(
    "28.00",
  );
  expect(await shop.staff("shop.sales", { ...range, currency: "EUR" })).toMatchObject({
    orders: 1,
    total: euro(2800),
    delivery: euro(500),
    things: [{ total: euro(2300) }],
  });
});

it("requires a fresh quote when the weekend ends and keeps the sale price on the earlier order", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 8] } });
  const variant = jumper.ids["S"] ?? "";
  const from = shop.now() + 3 * day;
  const sale = await shop.staff("pricing.save_list", {
    id: "weekend",
    market: "default",
    name: "Weekend",
    revision: 0,
    group: null,
    from,
    until: from + 2 * day,
    prices: [{ variant, price: pounds(1500) }],
  });
  const buyer = browserOf(shop, "asha");
  const { visitor } = buyer;
  expect((await buyer.add(variant)).total).toEqual(pounds(1800));
  await shop.advance(3 * day);
  expect(
    await shop.call("shop.products.get", { by: { id: jumper.id }, language: null }, { visitor }),
  ).toMatchObject({ variants: [{ price: pounds(1500), was: pounds(1800) }] });
  await addCode(shop, { code: "WELCOME", takes: { percent: 50 } });
  expect(await buyer.useCode("WELCOME")).toMatchObject({ total: pounds(1500), discount: null });
  const order = await buyer.buy({ delivery: "post", acceptedChanges: "yes" });
  const ben = browserOf(shop, "ben");
  await ben.add(variant);
  const url = await ben.checkout();
  const page = await ben.get(url);
  await shop.advance(2 * day);
  expect((await ben.cart()).total).toEqual(pounds(1800));
  expect((await ben.fill(url, page, { delivery: "post" })).location).toBeNull();
  await shop.staff("pricing.save_list", { ...sale, prices: [{ variant, price: pounds(1300) }] });
  await jumper.changePrices({ S: 2200 });
  expect(await buyer.order(order)).toMatchObject({
    lines: [{ price: pounds(1500) }],
    total: pounds(1895),
  });
});

it("requires fresh consent when a release changes the currency but keeps the same numbers", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 4] } });
  const variant = ids["S"] ?? "";
  const buyer = browserOf(shop, "asha");
  await buyer.add(variant);
  const url = await buyer.checkout();
  const gbp = await buyer.get(url);
  await shop.changeCurrencies(["EUR", "GBP"]);
  expect(
    await shop.call(
      "shop.products.get",
      { by: { id }, language: null },
      { visitor: buyer.visitor },
    ),
  ).toBeNull();
  await shop.staff("pricing.set_prices", {
    market: "default",
    changes: [{ product: id, variant, price: { from: null, to: euro(1800) } }],
  });
  await setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Royal Mail" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    price: { by: "order", price: euro(395) },
    notFor: [],
    freeFrom: null,
  });
  const refused = await buyer.fill(url, gbp, { delivery: "post" });
  expect(refused.location).toBeNull();
  const { bank } = await buyer.pressPay(url, refused, { delivery: "post", acceptedChanges: "yes" });
  await shop.pay(bank ?? "");
  expect(await shop.paymentsAtBank()).toMatchObject([{ currency: "EUR", minorUnits: 2195 }]);
});

it("says what a new market lacks until a buyer in each of its countries can order", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id: product, ids } = await addProduct(shop, { sizes: { S: [1800, 5], M: [1800, 5] } });
  const variant = ids["S"] ?? "";
  const west = { ...ireland, id: "west", name: "West", countries: ["IE", "US"] };
  await shop.staff("pricing.save_market", west);
  const ready = async () =>
    (await shop.staff("pricing.readiness", {})).find(({ id }) => id === "west");
  expect(await ready()).toMatchObject({
    state: "not_selling",
    published: 2,
    priced: 0,
    online: "works",
    countries: [
      { country: "IE", delivery: "none", isServed: false },
      { country: "US", delivery: "none", isServed: false },
    ],
  });
  await shop.staff("pricing.set_prices", {
    market: "west",
    changes: [{ product, variant, price: { from: null, to: euro(2300) } }],
  });
  await shop.staff("shop.save_delivery", {
    market: "west",
    id: "far",
    revision: 0,
    name: { "en-GB": "By air" },
    help: {},
    goesTo: ["IE", "US"],
    notTo: [],
    collects: false,
    price: { by: "order", price: euro(900) },
    notFor: [],
    freeFrom: null,
  });
  const { issuer } = await shop.staff("taxes.places", {});
  const collects = ["GB", "US"].map((place) => ({
    place,
    ratesOf: { country: place, region: "" },
    goodsUpTo: null,
    taxNumber: null,
  }));
  await shop.saveSeller({ collects }, issuer);
  expect(await ready()).toMatchObject({
    state: "partly",
    priced: 1,
    countries: [
      { country: "IE", delivery: "all", tax: [], isServed: true },
      { country: "US", delivery: "all", tax: null, isServed: false },
    ],
  });
  await shop.staff("taxes.save_rate", {
    country: "US",
    region: "",
    kind: null,
    cheaper: null,
    from: "2027-01-01",
    parts: [{ name: "Sales tax", percent: 8 }],
  });
  expect(await ready()).toMatchObject({
    state: "selling",
    countries: [{}, { tax: [{ name: "Sales tax", percent: 8 }], isServed: true }],
  });
  const buyer = browserOf(shop, "asha");
  await shop.call("shop.cart.market", { market: "west", language: null }, buyer);
  await buyer.add(variant);
  const dublin = { country: "IE", city: "Dublin", postcode: "D02 X285", delivery: "far" };
  expect(await buyer.order(await buyer.buy(dublin))).toMatchObject({ total: euro(3200) });
});

it("sends buyers of a closed market back to the default one until it opens again", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id: product, ids } = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = ids["S"] ?? "";
  await shop.staff("pricing.save_market", ireland);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product, variant, price: { from: null, to: euro(2300) } }],
  });
  const buyer = browserOf(shop, "asha");
  const choose = () => shop.call("shop.cart.market", { market: "ie", language: null }, buyer);
  await choose();
  expect((await buyer.add(variant)).total).toEqual(euro(2300));
  await shop.staff("pricing.open_market", { id: "ie", revision: 1, isOpen: false });
  expect(await buyer.cart()).toMatchObject({ market: "default", total: pounds(1800) });
  await expect(choose()).rejects.toMatchObject({ code: "not_found" });
  expect(await shop.call("pricing.markets", {}, buyer)).toHaveLength(1);
  await shop.staff("pricing.open_market", { id: "ie", revision: 2, isOpen: true });
  expect(await buyer.cart()).toMatchObject({ market: "ie", total: euro(2300) });
});

it("shows a renamed unpriced variant to staff and keeps it out of that market", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"] });
  await shop.staff("pricing.save_market", ireland);
  const coat = await shop.publishProduct(
    {},
    {
      title: "Winter coat",
      variants: [{ id: "coat", options: [{ name: "Colour", value: "Blue" }], price: pounds(9000) }],
    },
  );
  const language = "en-GB";
  const entry = { collection: productsCollection, id: coat.id };
  const draft = await shop.during(
    saveDraft({
      ...entry,
      language,
      revision: coat.revision,
      values: {
        title: "Rain jacket",
        variants: [{ id: "coat", options: [{ name: "Colour", value: "Green" }] }],
      },
    }),
  );
  await shop.during(publish({ ...entry, languages: [language], revision: draft.revision }));

  const missing = (search: string) =>
    shop.staff("pricing.variants", {
      market: "ie",
      search,
      unpriced: true,
      limit: 10,
      cursor: null,
    });
  expect(await missing("jacket green")).toMatchObject({
    items: [{ title: "Rain jacket", options: { Colour: "Green" }, price: null }],
  });
  expect((await missing("winter")).items).toEqual([]);

  const { visitor } = browserOf(shop, "asha");
  await shop.call("shop.cart.market", { market: "ie", language }, { visitor });
  const page = { language, category: null, search: "jacket", limit: 1, cursor: null, total: true };
  expect(await shop.call("shop.products.list", page, { visitor })).toEqual({
    items: [],
    total: 0,
    nextCursor: null,
  });
});

it("finds the published variants that a market still needs a price for", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id: product, ids } = await addProduct(shop, { sizes: { S: [1800, 5], M: [1900, 5] } });
  const gone = await addProduct(shop, { title: "Old coat", sizes: { "": [9000, 1] } });
  await shop.unpublishProduct(gone.id);
  await shop.staff("pricing.save_market", ireland);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product, variant: ids["S"] ?? "", price: { from: null, to: euro(2300) } }],
  });
  const asked = { market: "ie", search: null, limit: 10, cursor: null };
  expect(await shop.staff("pricing.variants", { ...asked, unpriced: true })).toMatchObject({
    items: [{ variant: ids["M"], options: { Size: "M" }, price: null, usual: pounds(1900) }],
    nextCursor: null,
  });
  expect(await shop.staff("pricing.variants", { ...asked, search: "jump" })).toMatchObject({
    items: [{ price: euro(2300) }, { price: null }],
  });
  await addProduct(shop, { title: "Another jumper", sizes: { "": [900, 1] } });
  expect((await shop.staff("pricing.variants", { ...asked, product })).items).toHaveLength(2);
  const coat = await shop.publishProduct(
    {},
    {
      title: "Rain coat",
      variants: ["Red", "Blue"].map((colour, at) => ({
        id: colour,
        price: pounds(9000),
        sku: `RC-${colour}`,
        barcode: `401234500000${at}`,
        options: [{ name: "Colour", value: colour }],
      })),
    },
  );
  const inCoat = (search: string) =>
    shop.staff("pricing.variants", { ...asked, product: coat.id, search });
  for (const search of ["red", "RC-Red", "4012345000000"])
    expect(await inCoat(search)).toMatchObject({ items: [{ variant: "Red" }], nextCursor: null });
  expect((await inCoat("coat")).items).toHaveLength(2);
});

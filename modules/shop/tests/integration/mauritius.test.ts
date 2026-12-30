import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { addProduct, browserOf, setDelivery, setZone } from "../buyer.ts";
import { openShop } from "../site.ts";

const rs = (cents: number) => wireMoney(cents, "MUR");
const address = {
  line1: "1 Sir William Newton Street",
  line2: "",
  city: "Port Louis",
  postcode: "11328",
  country: "MU",
  region: "",
};

async function retailer(goodsUpTo: WireMoney | null = null) {
  const shop = await openShop({ seller: false, currencies: ["GBP", "MUR"] });
  await shop.saveSeller({
    place: address,
    timeZone: "Indian/Mauritius",
    taxNumber: "20456789",
    collects: [{ place: "MU", ratesOf: { country: "MU", region: "" }, goodsUpTo, taxNumber: null }],
  });
  await shop.staff("taxes.save_rate", {
    country: "MU",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "VAT", percent: 15 }],
    cheaper: null,
  });
  await shop.staff("pricing.save_market", {
    id: "mu",
    name: "Mauritius",
    countries: ["MU"],
    currency: "MUR",
    revision: 0,
  });
  const { id, ids } = await addProduct(shop, { sizes: { S: [1200, 10], M: [1300, 10] } });
  await shop.staff("pricing.set_prices", {
    market: "mu",
    changes: [
      { product: id, variant: ids["S"] ?? "", price: { from: null, to: rs(115000) } },
      { product: id, variant: ids["M"] ?? "", price: { from: null, to: rs(85000) } },
    ],
  });
  const buyer = browserOf(shop, "guest");
  const { visitor } = buyer;
  await shop.call("shop.cart.market", { market: "mu", language: null }, { visitor });
  await buyer.add(ids["S"] ?? "");
  const method = {
    market: "mu",
    help: {},
    notFor: [],
    notTo: [],
    freeFrom: null,
  };
  const open = async (postcode: string) => {
    const url = await buyer.checkout();
    const checkout = new URL(url).pathname.split("/").at(-1) ?? "";
    return shop.call(
      "shop.open_checkout",
      { checkout, chosen: { ...address, postcode }, language: null, from: null },
      { visitor },
    );
  };
  return { shop, buyer, open, method, ids };
}

it("charges the driver's fee through Rs 2,000 and prices Rodrigues separately", async () => {
  const { shop, buyer, open, method, ids } = await retailer();
  await setZone(shop, {
    id: "rodrigues",
    name: "Rodrigues",
    countries: ["MU"],
    regions: [],
    postcodes: ["R"],
  });
  await setDelivery(shop, {
    ...method,
    id: "local",
    name: { "en-GB": "Our drivers" },
    collects: false,
    goesTo: ["MU"],
    notTo: ["rodrigues"],
    price: {
      by: "value",
      steps: [
        { upTo: rs(200000), price: rs(15000) },
        { upTo: null, price: rs(0) },
      ],
    },
  });
  await setDelivery(shop, {
    ...method,
    id: "island",
    name: { "en-GB": "Rodrigues" },
    collects: false,
    goesTo: ["rodrigues"],
    price: { by: "order", price: rs(35000) },
  });
  expect(await open("")).toMatchObject({ deliveries: [], noDelivery: "say_where" });
  expect(await open("11328")).toMatchObject({
    deliveries: [
      {
        id: "local",
        price: rs(15000),
        total: rs(130000),
        tax: rs(16957),
        taxLines: [
          { taxes: [{ name: "VAT", amount: rs(15000) }] },
          { taxes: [{ amount: rs(1957) }] },
        ],
      },
    ],
  });
  await buyer.add(ids["M"] ?? "");
  expect(await open("11328")).toMatchObject({ deliveries: [{ id: "local", total: rs(215000) }] });
  await buyer.add(ids["S"] ?? "");
  expect(await open("11328")).toMatchObject({
    deliveries: [{ id: "local", price: rs(0), total: rs(315000) }],
  });
  expect(await open("R0101")).toMatchObject({
    deliveries: [{ id: "island", price: rs(35000), total: rs(350000) }],
  });
  const url = await buyer.checkout();
  const typed = { ...address, delivery: "local" };
  const review = await buyer.fill(url, await buyer.get(url), { ...typed, looks: "yes" });
  const { bank, url: payment } = await buyer.pressPay(url, review, typed);
  await shop.pay(bank ?? "");
  const order = await buyer.orderAt(await buyer.comeBack(payment));
  await shop.staff("orders.send", { id: order, tracking: null });
  expect(await buyer.order(order)).toMatchObject({
    status: "sent",
    delivery: rs(0),
    total: rs(315000),
  });
  expect(await shop.staff("couriers.of_order", { order })).toMatchObject({
    quote: null,
    bookings: [],
  });
});

it("tells staff what each island is offered, and follows a new threshold and tax rate at once", async () => {
  const { shop, open, method } = await retailer();
  await setZone(shop, {
    id: "rodrigues",
    name: "Rodrigues",
    countries: ["MU"],
    regions: [],
    postcodes: ["R"],
  });
  const local = {
    ...method,
    id: "local",
    name: { "en-GB": "Our drivers" },
    collects: false,
    goesTo: ["MU"],
    notTo: ["rodrigues"],
    price: { by: "order", price: rs(15000) },
    freeFrom: rs(200000),
  } as const;
  await setDelivery(shop, local);
  await setDelivery(shop, {
    ...method,
    id: "island",
    name: { "en-GB": "Rodrigues" },
    collects: false,
    goesTo: ["rodrigues"],
    price: { by: "order", price: rs(35000) },
  });
  const tried = (postcode: string, worth: number) =>
    shop.staff("shop.try_delivery", {
      market: "mu",
      to: { ...address, line1: "", city: "", postcode },
      worth: rs(worth),
      grams: null,
    });
  expect(await tried("11328", 115000)).toEqual({
    offered: [{ id: "local", price: rs(15000), postage: null, tax: rs(16957) }],
    others: [{ id: "island", why: "elsewhere" }],
  });
  expect(await tried("r0101", 115000)).toMatchObject({
    offered: [{ id: "island", price: rs(35000) }],
    others: [{ id: "local", why: "elsewhere" }],
  });
  expect(await tried("", 115000)).toMatchObject({
    offered: [],
    others: [{ why: "say_where" }, { why: "say_where" }],
  });
  await expect(tried("Rodrigues!", 115000)).rejects.toMatchObject({ fields: ["postcode"] });

  expect(await tried("11328", 199999)).toMatchObject({ offered: [{ price: rs(15000) }] });
  expect(await tried("11328", 200000)).toMatchObject({ offered: [{ price: rs(0) }] });
  await setDelivery(shop, { ...local, freeFrom: rs(100000) });
  expect(await tried("11328", 115000)).toMatchObject({ offered: [{ price: rs(0) }] });
  expect(await open("11328")).toMatchObject({ deliveries: [{ id: "local", price: rs(0) }] });

  await shop.staff("taxes.save_rate", {
    country: "MU",
    region: "",
    kind: null,
    from: "2027-02-01",
    parts: [{ name: "VAT", percent: 10 }],
    cheaper: null,
  });
  expect(await tried("11328", 110000)).toMatchObject({ offered: [{ tax: rs(10000) }] });
});

it("keeps the chosen store and pickup instructions after the store closes", async () => {
  const { shop, buyer, open, method, ids } = await retailer();
  const site = {
    id: "city",
    name: "Port Louis",
    address: { ...address, name: "Store", phone: "" },
    pickup: true,
    active: true,
    instructions: "Use the garden gate",
    revision: 0,
  };
  const saved = await shop.staff("stock.save_location", site);
  await shop.staff("stock.save_location", {
    ...site,
    id: "second",
    name: "Second store",
    address: { ...site.address, line1: "12 Queen Street" },
    instructions: "Ring the bell",
  });
  for (const id of ["city", "second"])
    await setDelivery(shop, {
      ...method,
      id,
      location: id,
      name: { "en-GB": "Collect " + id },
      collects: true,
      goesTo: [],
      price: { by: "order", price: rs(0) },
    });
  expect(await open("")).toMatchObject({
    deliveries: [
      { id: "city", help: expect.stringContaining("garden gate"), price: rs(0) },
      { id: "second", help: expect.stringContaining("12 Queen Street"), price: rs(0) },
    ],
  });
  const order = await buyer.buy({ country: "MU", delivery: "city" });
  await shop.staff("stock.save_location", {
    ...saved,
    active: false,
    instructions: "Permanently closed",
  });
  await buyer.add(ids["S"] ?? "");
  expect(await open("")).toMatchObject({ deliveries: [{ id: "second" }] });
  await shop.staff("shop.delete_delivery", { id: "city", revision: 1 });
  const business = { actor: "business", staff: null } as const;
  await shop.staff("orders.ready", { id: order }, business);
  expect(await buyer.order(order)).toMatchObject({
    news: "ready",
    collect: { place: expect.stringContaining("garden gate"), isReady: true },
    parcels: [],
  });
  await shop.staff("orders.collected", { id: order }, business);
  expect(await buyer.order(order)).toMatchObject({
    news: "collected",
    collect: { isReady: false },
    parcels: [{ tracking: null, courier: null }],
  });
  expect(await shop.staff("orders.get", { order })).toMatchObject({
    deliveryLocation: { id: "city", address: { postcode: "11328" } },
  });
});

async function localDelivery(goodsUpTo: WireMoney | null) {
  const { shop, open, method } = await retailer(goodsUpTo);
  await setDelivery(shop, {
    ...method,
    id: "local",
    name: { "en-GB": "Our drivers" },
    collects: false,
    goesTo: ["MU"],
    price: { by: "order", price: rs(0) },
  });
  return { shop, open };
}

it("withholds delivery when the seller's goods limit is in another currency", async () => {
  const { shop, open } = await localDelivery(wireMoney(100000, "GBP"));
  const { issuers } = await shop.staff("invoices.issuers", {});
  expect(issuers).toMatchObject([{ collects: [{ goodsUpTo: wireMoney(100000, "GBP") }] }]);
  const market = (await shop.staff("pricing.readiness", {})).find(({ id }) => id === "mu");
  expect(market).toMatchObject({
    countries: [{ country: "MU", tax: null, isServed: false }],
  });
  expect(await open("11328")).toMatchObject({
    deliveries: [],
    taxProblem: expect.stringMatching(/tax/u),
  });
});

it("compares the seller's MUR limit to the goods without VAT", async () => {
  const { shop, open } = await localDelivery(rs(100000));
  const market = (await shop.staff("pricing.readiness", {})).find(({ id }) => id === "mu");
  expect(market).toMatchObject({
    countries: [{ country: "MU", tax: [{ name: "VAT", percent: 15 }], isServed: true }],
  });
  expect(await open("11328")).toMatchObject({ deliveries: [{ tax: rs(15000) }] });
});

it("leaves tax to the border above the seller's MUR limit", async () => {
  const { open } = await localDelivery(rs(99999));
  expect(await open("11328")).toMatchObject({
    deliveries: [{ tax: null, taxLines: [{ noTax: "export" }, { noTax: "export" }] }],
  });
});

it("accepts a per-piece tax threshold in an additional market's currency", async () => {
  const { shop, open } = await localDelivery(null);
  const rate = {
    country: "MU",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "Tax", percent: 20 }],
  };
  const parts = [{ name: "Tax", percent: 15 }];
  await shop.staff("taxes.save_rate", {
    ...rate,
    cheaper: { upTo: wireMoney(100000, "GBP"), parts },
  });
  expect(await open("11328")).toMatchObject({
    deliveries: [],
    taxProblem: expect.stringMatching(/tax/u),
  });
  await shop.staff("taxes.save_rate", { ...rate, cheaper: { upTo: rs(100000), parts } });
  expect(await open("11328")).toMatchObject({ deliveries: [{ tax: rs(15000) }] });
  await shop.staff("taxes.save_rate", { ...rate, cheaper: { upTo: rs(99999), parts } });
  expect(await open("11328")).toMatchObject({ deliveries: [{ tax: rs(19167) }] });
});

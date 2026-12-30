import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf, setDelivery, stockOf } from "../buyer.ts";
import { mira, openShop, pounds, type Shop } from "../site.ts";

const post = { delivery: "post" };
const vat = (percent: number) => [{ name: "VAT", percent }];
const britain = { country: "GB", region: "", kind: null, cheaper: null };

const linesOf = async (shop: Shop, ...orders: string[]) => {
  const results = await Promise.all(orders.map((order) => shop.staff("taxes.of_order", { order })));
  return results.flatMap(({ lines }) => lines);
};

it("taxes each thing by its kind, and says so on the receipt and to staff", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [8400, 5] } });
  const { id } = await shop.publishProduct(
    {},
    {
      title: "Moor tales",
      variants: [{ id: "paper", price: pounds(3600), taxClass: "books", hsCode: "4901.99" }],
    },
  );
  await shop.staff("stock.count", {
    once: "count",
    changes: [{ product: id, variant: "paper", revision: 0, from: 0, to: 3 }],
  });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  await asha.add("paper");
  const order = await asha.buy({ delivery: "collect" });
  expect(await linesOf(shop, order)).toMatchObject([
    { title: "Moor jumper", taxes: [{ name: "VAT", ppm: 200000, amount: 1400 }], code: null },
    { title: "Moor tales", taxes: [{ name: "VAT", ppm: 0, amount: 0 }], code: "4901.99" },
    { title: "Collect it in Hebden", value: 0 },
  ]);
  expect((await shop.staff("orders.get", { order })).tax).toEqual(pounds(1400));
  expect(shop.emails[0]?.text).toContain("The total includes £14.00 VAT (20%).");
  await expect(
    shop.staff("taxes.of_order", { order }, { staff: { ...mira, permissions: ["orders.read"] } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const { issuer } = await shop.staff("taxes.of_order", { order });
  expect(await shop.staff("taxes.places", {})).toMatchObject({ issuer });
});

it("requires fresh consent when the included tax changes without changing the total", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1200, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  const before = await asha.get(url);
  await shop.staff("taxes.save_rate", { ...britain, from: "2027-01-01", parts: vat(5) });
  const review = await asha.fill(url, before, post);
  expect(review.location).toBeNull();
  expect(review.text).toContain("£0.76");
  const checkout = new URL(url).pathname.split("/").at(-1) ?? "";
  expect(
    await shop.call(
      "shop.open_checkout",
      {
        checkout,
        language: null,
        chosen: post,
        from: null,
      },
      { visitor: asha.visitor },
    ),
  ).toMatchObject({
    deliveries: [
      { id: "collect" },
      {
        id: "post",
        total: pounds(1595),
        tax: pounds(76),
        taxLines: [
          { taxes: [{ name: "VAT", ppm: 50000, base: pounds(1200), amount: pounds(57) }] },
          { taxes: [{ name: "VAT", ppm: 50000, base: pounds(395), amount: pounds(19) }] },
        ],
      },
    ],
  });
  expect(
    (await asha.pressPay(url, review, { ...post, acceptedChanges: "yes" })).bank,
  ).not.toBeNull();
});

it("requires a new review when staff replace a rate without changing the tax due", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1200, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const rate = { ...britain, from: "2027-01-01", parts: vat(20) };
  await shop.staff("taxes.save_rate", rate);
  const url = await asha.checkout();
  const before = await asha.get(url);
  await shop.staff("taxes.save_rate", { ...rate, cheaper: { upTo: pounds(500), parts: vat(5) } });
  expect((await asha.fill(url, before, post)).location).toBeNull();
});

it.each(["online", "cash"])(
  "rechecks the delivery rate for %s while the bank closes the old payment",
  async (payBy) => {
    const shop = await openShop();
    await addDeliveries(shop);
    await allowCash(shop, { fee: 200 });
    const jumper = await addProduct(shop, { sizes: { S: [1033, 5] } });
    const variant = jumper.ids["S"] ?? "";
    const buyer = browserOf(shop, "asha");
    await buyer.add(variant);
    const url = await buyer.checkout();
    await buyer.goToPay(post);
    await buyer.add(variant, 2);
    const form = { ...post, payBy };
    const page = await buyer.fill(url, await buyer.get(url), { ...form, looks: "yes" });
    shop.duringNextBankRequest(async () => {
      await shop.staff("taxes.save_rate", {
        ...britain,
        kind: "delivery",
        from: "2027-01-01",
        parts: vat(5),
      });
    });
    const changed = await buyer.fill(url, page, form);
    expect(changed.location).toBeNull();
    expect(changed.text).toContain(payBy === "cash" ? "£5.30" : "£5.36");
    expect(await shop.paymentsAtBank()).toEqual([]);
    expect((await stockOf(shop, jumper.id))(variant)).toMatchObject({ held: 1, toSend: 0 });
  },
);

it("taxes rounded cash prices and charges the delivery rate on the cash fee", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 200 });
  await shop.staff("taxes.save_rate", {
    ...britain,
    kind: "delivery",
    from: "2027-03-10",
    parts: vat(5),
  });
  const jumper = await addProduct(shop, { sizes: { S: [1033, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  const order = await asha.orderWithCash();
  expect(await linesOf(shop, order)).toMatchObject([
    { title: "Moor jumper", value: 3005, taxes: [{ name: "VAT", ppm: 200000, amount: 501 }] },
    { title: "Royal Mail", value: 395, taxes: [{ name: "VAT", ppm: 50000, amount: 19 }] },
    { title: "Cash on delivery", value: 200, taxes: [{ name: "VAT", ppm: 50000, amount: 10 }] },
  ]);
  expect(await shop.staff("orders.get", { order })).toMatchObject({
    total: pounds(3600),
    tax: pounds(530),
  });
});

const row = (country: string) => ({
  place: country,
  ratesOf: { country, region: "" },
  goodsUpTo: null,
  taxNumber: null,
});

type Address = { readonly [part: string]: string };

/** Asha buys one of each thing, by its price and its kind, and they go to an address. */
async function sendTo(
  shop: Shop,
  things: readonly (readonly [price: number, taxClass?: string])[],
  address: Address,
) {
  await setDelivery(shop, {
    id: "abroad",
    name: { "en-GB": "Post" },
    help: {},
    goesTo: [address["country"] ?? ""],
    notTo: [],
    notFor: [],
    collects: false,
    price: { by: "order", price: pounds(0) },
    freeFrom: null,
  });
  const asha = browserOf(shop, "asha");
  for (const [price, taxClass = null] of things) {
    const id = crypto.randomUUID();
    const variants = [{ id, price: pounds(price), taxClass }];
    const product = await shop.publishProduct({}, { title: "Thing", variants });
    const changes = [{ product: product.id, variant: id, revision: 0, from: 0, to: 5 }];
    await shop.staff("stock.count", { once: id, changes });
    await asha.add(id);
  }
  const url = await asha.checkout();
  const typed = { ...address, delivery: "abroad" };
  const page = await asha.fill(url, await asha.get(url), { ...typed, looks: "yes" });
  const { bank, url: payment } = await asha.pressPay(url, page, typed);
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(payment);
  return asha.orderAt(back);
}

it("charges the tax of Germany on a parcel from Berlin to Vienna, until staff use the one-stop shop", async () => {
  const shop = await openShop({ deliverTo: ["AT"], seller: false });
  const berlin = {
    keepsFor: 10,
    place: {
      line1: "Torstraße 1",
      line2: "",
      city: "Berlin",
      region: "",
      postcode: "10119",
      country: "DE",
    },
  };
  const { id } = await shop.saveSeller({ ...berlin, collects: [row("DE")] });
  const vienna = {
    country: "AT",
    region: "",
    line1: "Mariahilfer Straße 1",
    city: "Wien",
    postcode: "1060",
  };
  const first = await sendTo(shop, [[11_900]], vienna);
  await shop.saveSeller({ ...berlin, collects: [row("DE"), row("AT")] }, id);
  const second = await sendTo(shop, [[12_000]], vienna);
  expect(await linesOf(shop, first, second)).toMatchObject([
    { taxes: [{ name: "MwSt.", ppm: 190000, amount: 1900 }], noTax: null },
    {},
    { taxes: [{ name: "USt", ppm: 200000, amount: 2000 }], noTax: null },
    {},
  ]);
  expect(shop.emails[0]?.text).toContain("The total includes £19.00 MwSt. (19%).");
});

const leeds = { country: "GB", line1: "1 Mill Street", city: "Leeds", postcode: "LS1 1AA" };

it("keeps the rate used to test the limit when the buyer pays tax at the border", async () => {
  const shop = await openShop({ seller: false });
  await shop.saveSeller({ collects: [{ ...row("GB"), goodsUpTo: pounds(999) }] });
  const order = await sendTo(shop, [[1200]], leeds);
  await shop.staff("taxes.save_rate", { ...britain, from: "2027-01-01", parts: vat(5) });
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    calculator: { kind: "pakshi", goodsNet: 1000 },
    registration: { goodsUpTo: pounds(999) },
    lines: [
      { source: { parts: [{ ppm: 200000 }] }, taxes: [], noTax: "export" },
      { source: null, taxes: [], noTax: "export" },
    ],
  });
  const [invoice] = await shop.staff("invoices.about", { source: "shop", sourceId: order });
  assert.isDefined(invoice);
  const { document } = await shop.staff("invoices.get", { id: invoice.id });
  expect(document.lines).toMatchObject([
    { rateSource: { parts: [{ ppm: 200000 }] }, taxes: [], noTax: "export" },
    { rateSource: null, taxes: [], noTax: "export" },
  ]);
});

it("charges the whole rate for food until staff write a lower one", async () => {
  const shop = await openShop();
  // Chocolates for £12.00 have £2.00 of VAT in them, and bread has none.
  await expect(sendTo(shop, [[1200, "food"]], leeds)).rejects.toThrow("no kind of goods “food”");
  const first = await sendTo(shop, [[1200]], leeds);
  await shop.staff("taxes.save_rate", {
    ...britain,
    kind: "Bread",
    from: "2027-01-01",
    parts: vat(0),
  });
  const second = await sendTo(shop, [[1200], [300, "Bread"]], leeds);
  expect(await linesOf(shop, first, second)).toMatchObject([
    { taxes: [{ name: "VAT", ppm: 200000, amount: 200 }] },
    {},
    { taxes: [{ name: "VAT", ppm: 200000, amount: 200 }] },
    { taxes: [{ name: "VAT", ppm: 0, amount: 0 }] },
    {},
  ]);
});

it("goes by a kind that staff wrote for a whole country, also in a province with its own rate", async () => {
  const shop = await openShop({ deliverTo: ["CA"], seller: false });
  const toronto = {
    line1: "1 King Street",
    line2: "",
    city: "Toronto",
    region: "ON",
    postcode: "M5H 1A1",
    country: "CA",
  };
  await shop.saveSeller({ place: toronto, collects: [row("CA")] });
  await shop.staff("taxes.save_rate", {
    country: "CA",
    region: "",
    kind: "Groceries",
    from: "2027-01-01",
    parts: [],
    cheaper: null,
  });
  // C$113.00 are C$100.00 and 13% of HST.
  const first = await sendTo(shop, [[11_300, "Groceries"], [11_300]], toronto);
  expect(await linesOf(shop, first)).toMatchObject([
    { taxes: [], noTax: "exempt" },
    { taxes: [{ name: "HST", ppm: 130000, amount: 1300 }] },
    {},
  ]);
  // Alberta has a kind of its own now, and the usual rate of Canada for everything else.
  await shop.staff("taxes.save_rate", {
    country: "CA",
    region: "AB",
    kind: "Maple syrup",
    from: "2027-01-01",
    parts: [],
    cheaper: null,
  });
  expect(await shop.attention()).toEqual([]);
});

it("sells in a country that Pakshi knows nothing of, first without a tax and then with the rate of staff", async () => {
  const shop = await openShop({ deliverTo: ["SG"], seller: false });
  const singapore = {
    line1: "1 Raffles Place",
    line2: "",
    city: "Singapore",
    region: "",
    postcode: "048616",
    country: "SG",
  };
  expect(await shop.staff("taxes.country", { country: "SG" })).toEqual({ isKnown: false });
  // So Studio's form names no place by itself, and the shop goes on selling.
  const { id } = await shop.saveSeller({ place: singapore, collects: [] });
  const first = await sendTo(shop, [[10_900]], singapore);

  await shop.saveSeller({ place: singapore, collects: [row("SG")] }, id);
  await expect(sendTo(shop, [[10_900]], singapore)).rejects.toThrow(
    "We can't calculate the tax for this address",
  );
  expect(await shop.attention()).toMatchObject([
    { title: "The shop has no tax rate for Singapore" },
  ]);
  const tried = { to: singapore, worth: pounds(10_900), grams: null };
  expect(await shop.staff("shop.try_delivery", tried)).toMatchObject({
    offered: [],
    others: [{ why: "no_tax" }],
  });
  await shop.staff("taxes.save_rate", {
    country: "SG",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "GST", percent: 9 }],
    cheaper: null,
  });
  expect(await shop.attention()).toEqual([]);
  const second = await sendTo(shop, [[10_900]], singapore);
  expect(await linesOf(shop, first, second)).toMatchObject([
    { noTax: "not_registered" },
    {},
    { taxes: [{ name: "GST", ppm: 90000, amount: 900 }] },
    { taxes: [{ name: "GST", ppm: 90000, amount: 900 }] },
    {},
  ]);
});

it("sells without a tax where the business isn't registered", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  const dublin = { country: "IE", region: "", postcode: "", city: "Dublin", delivery: "ireland" };
  const page = await asha.fill(url, await asha.get(url), { ...dublin, looks: "yes" });
  const { bank, url: payment } = await asha.pressPay(url, page, dublin);
  await shop.pay(bank ?? "");
  const order = await asha.orderAt(await asha.comeBack(payment));
  expect(await linesOf(shop, order)).toMatchObject([
    { noTax: "export", taxes: [], value: 1800 },
    { noTax: "export", taxes: [], value: 900 },
  ]);
  expect(shop.emails[0]?.text).not.toContain("includes");
});

it("sells at once before anybody has written down a business", async () => {
  const shop = await openShop({ seller: false });
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.buy(post);
  expect(await asha.order(id)).toMatchObject({ status: "paid", total: pounds(2195) });
  expect(await linesOf(shop, id)).toMatchObject([
    { noTax: "not_registered" },
    { noTax: "not_registered" },
  ]);
});

it("goes by a rate of staff from its day on, and orders keep theirs", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1200, 9] } });
  const asha = browserOf(shop, "asha");
  const buy = async () => {
    await asha.add(jumper.ids["S"] ?? "");
    return asha.buy({ delivery: "collect" });
  };
  const { id } = await shop.staff("taxes.save_rate", {
    ...britain,
    from: "2027-03-11",
    parts: vat(5),
  });
  const first = await buy();
  await shop.advance(24 * 60 * 60_000);
  const second = await buy();
  await shop.staff("taxes.save_rate", { ...britain, from: "2027-03-11", parts: vat(0) });
  const third = await buy();
  await shop.staff("taxes.delete_rate", { id });
  const fourth = await buy();
  const taxOf = async (order: string) => (await shop.staff("orders.get", { order })).tax;
  expect(await taxOf(first)).toEqual(pounds(200));
  expect(await taxOf(second)).toEqual(pounds(57));
  const { issuer } = await shop.staff("taxes.places", {});
  await shop.saveSeller({ legalName: "New name", collects: [] }, issuer);
  expect(await shop.staff("taxes.of_order", { order: second })).toMatchObject({
    issuer,
    on: "2027-03-11",
    currency: "GBP",
    seller: { legalName: "Moor & Loom Ltd", taxNumber: "GB123456789", place: { city: "Kendal" } },
    registration: row("GB"),
    destination: { country: "GB", region: "" },
    lines: [
      {
        source: { id, from: "2027-03-11", parts: [{ name: "VAT", ppm: 50000 }], cheaper: null },
        taxes: [{ ppm: 50000, base: 1200, amount: 57 }],
      },
      { kind: "delivery" },
    ],
  });
  expect(await taxOf(third)).toEqual(pounds(0));
  expect(await taxOf(fourth)).toEqual(pounds(200));
});

async function checkoutFromOregon() {
  const shop = await openShop({ deliverTo: ["US"], seller: false });
  await shop.saveSeller({
    keepsFor: 7,
    place: {
      line1: "1 Pine Street",
      line2: "",
      city: "Portland",
      region: "OR",
      postcode: "97204",
      country: "US",
    },
    collects: [
      {
        place: "US-WA",
        ratesOf: { country: "US", region: "WA" },
        goodsUpTo: null,
        taxNumber: null,
      },
    ],
  });
  await setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Post" },
    help: {},
    goesTo: ["US"],
    notTo: [],
    notFor: [],
    collects: false,
    price: { by: "order", price: pounds(0) },
    freeFrom: null,
  });
  const jumper = await addProduct(shop, { sizes: { S: [1060, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  return { shop, asha };
}

it.each(["online", "cash"])(
  "keeps the %s offer when entering a state leaves tax unchanged",
  async (method) => {
    const { shop, asha } = await checkoutFromOregon();
    if (method === "cash") await allowCash(shop);
    const address = {
      ...post,
      country: "US",
      region: "CA",
      city: "Los Angeles",
      postcode: "90001",
    };
    const order = method === "cash" ? await asha.orderWithCash(address) : await asha.buy(address);
    expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
      destination: { country: "US", region: "CA" },
      registration: null,
    });
  },
);

it("lets nobody buy where the tax is due and nobody has said how much", async () => {
  const { shop, asha } = await checkoutFromOregon();
  const url = await asha.checkout();
  const seattle = { ...post, country: "US", region: "WA", city: "Seattle", postcode: "98101" };
  const refused = await asha.fill(url, await asha.get(url), seattle);
  expect(refused.text).toContain("We can't calculate the tax for this address.");
  expect(await shop.attention()).toMatchObject([
    { title: "The shop has no tax rate for Washington, United States" },
  ]);
  const market = async () => (await shop.staff("pricing.readiness", {}))[0];
  const washington = { place: "US-WA", name: "Washington, United States" };
  expect(await market()).toMatchObject({
    state: "partly",
    countries: [{ country: "US", tax: [], regions: [{ ...washington, tax: null }] }],
  });
  await shop.staff("taxes.save_rate", {
    country: "US",
    region: "WA",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "Sales tax", percent: 6 }],
    cheaper: null,
  });
  expect(await market()).toMatchObject({
    state: "selling",
    countries: [{ regions: [{ ...washington, tax: [{ name: "Sales tax", percent: 6 }] }] }],
  });
  const { bank, url: payment } = await asha.pressPay(
    url,
    await asha.fill(url, await asha.get(url), { ...seattle, looks: "yes" }),
    seattle,
  );
  await shop.pay(bank ?? "");
  const order = await asha.orderAt(await asha.comeBack(payment));
  expect(await shop.attention()).toEqual([]);
  expect(await linesOf(shop, order)).toMatchObject([
    { taxes: [{ name: "Sales tax", ppm: 60000, amount: 60 }] },
    {},
  ]);
});

it("knows a kind of goods once it has a rate, and refuses a product with any other word", async () => {
  const shop = await openShop();
  const kinds = async () => (await shop.staff("taxes.kinds", {})).map(({ kind }) => kind);
  const stove = (taxClass: string) =>
    shop.publishProduct({}, { title: "Stove", variants: [{ price: pounds(900), taxClass }] });
  expect(await kinds()).toEqual(["books", "childrens_clothes"]);
  await expect(stove("Heating")).rejects.toThrow("books, childrens_clothes, clothes, or shoes");

  const { id } = await shop.staff("taxes.save_rate", {
    ...britain,
    kind: "Heating",
    from: "2027-01-01",
    parts: vat(5),
  });
  // However somebody writes it, it is the same kind.
  await shop.staff("taxes.save_rate", {
    ...britain,
    kind: "heating",
    from: "2027-01-01",
    parts: vat(6),
  });
  await shop.staff("taxes.save_rate", {
    ...britain,
    kind: "Books",
    from: "2027-01-01",
    parts: vat(1),
  });
  expect(await kinds()).toEqual(["books", "childrens_clothes", "Heating"]);
  await stove("Heating");
  await expect(shop.staff("taxes.delete_rate", { id })).rejects.toMatchObject({
    code: "condition",
  });
});

it("shows staff a kind that Pakshi has no rate for, and what comes later", async () => {
  const shop = await openShop();
  const ofBritain = async () => (await shop.staff("taxes.places", {})).places[0]?.kinds ?? [];
  await shop.staff("taxes.save_rate", {
    ...britain,
    from: "2027-04-01",
    parts: vat(17.5),
  });
  const [usual, books] = await ofBritain();
  expect(usual).toMatchObject({
    title: "Most goods",
    now: { id: null, parts: vat(20) },
    later: [{ from: "2027-04-01", parts: vat(17.5) }],
  });
  expect(books).toMatchObject({ kind: "books", title: "Printed books", now: { parts: vat(0) } });
  expect(await shop.staff("taxes.country", { country: "SG" })).toEqual({ isKnown: false });
  expect(await shop.staff("taxes.country", { country: "IN" })).toEqual({ isKnown: true });
});

it("shows staff which rates have ended, how many products a kind has and who pays no tax", async () => {
  const shop = await openShop();
  for (const [from, percent] of [
    ["2027-01-01", 4],
    ["2027-02-01", 5],
    ["2027-03-01", 6],
  ] as const)
    await shop.staff("taxes.save_rate", { ...britain, kind: "Hire", from, parts: vat(percent) });
  await shop.publishProduct(
    {},
    {
      title: "Loom",
      variants: [
        { price: pounds(900), taxClass: "Hire" },
        { price: pounds(1200), taxClass: "Hire" },
      ],
    },
  );
  const { places, withoutTax } = await shop.staff("taxes.places", {});
  expect(withoutTax).toEqual(["IE"]);
  expect(places[0]?.kinds.find(({ kind }) => kind === "Hire")).toMatchObject({
    now: { from: "2027-03-01", parts: vat(6) },
    earlier: [
      { from: "2027-02-01", parts: vat(5) },
      { from: "2027-01-01", parts: vat(4) },
    ],
    products: 1,
  });
});

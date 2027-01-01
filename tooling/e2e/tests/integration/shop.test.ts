import { defineSite, field, money } from "pakshi";
import { startTestSite, type TestVisitor } from "pakshi/testing";
import { afterAll, assert, expect, it } from "vitest";

const site = defineSite({
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@moorandloom.example" },
  accounts: { join: "anyone" },
  data: {},
  pages: { order: "/order" },
  payments: {
    currencies: { GBP: "stripe" },
    tax: { name: "VAT", percent: 20 },
  },
  shop: {
    path: "/products/$slug",
    deliverTo: ["GB", "IE"],
    fields: { care: field.text({ optional: true, label: "Care instructions" }) },
  },
});
const published: {
  id: string;
  language: string;
  price: string;
  care: string | null;
  available: boolean;
}[] = [];
site.on("product.published", {
  name: "Update the product feed",
  run: ({ product, language }) => {
    published.push({
      id: product.id,
      language,
      price: product.from.text,
      care: product.care,
      available: product.variants.some(({ inStock }) => inStock),
    });
  },
});
const movements: { item: string; reason: string; units: number }[] = [];
site.on("stock.changed", {
  name: "Update the till",
  run: ({ item, reason, units }) => void movements.push({ item, reason, units }),
});
const parcels: { orderId: string; number: number; state: string }[] = [];
site.on("order.sent", {
  name: "Register the parcel",
  run: ({ orderId, parcel }) => void parcels.push({ orderId, number: parcel, state: "sent" }),
});
site.on("order.reported", {
  name: "Update the parcel",
  run: ({ orderId, parcel, state }) => void parcels.push({ orderId, number: parcel, state }),
});
const refunds: { orderId: string | null; amount: string }[] = [];
site.on("refund.succeeded", {
  name: "Record shop refunds",
  run: ({ payment, amount }) => {
    if (payment.source === "shop") refunds.push({ orderId: payment.orderId, amount: amount.text });
  },
});
const returns: string[] = [];
site.on("order.returned", {
  name: "Log a return",
  run: ({ orderId, from }) => void returns.push(orderId + " " + from),
});
const paid: { id: string; number: string; amount: string }[] = [];
site.on("order.paid", {
  name: "Note the order",
  run: ({ order }) =>
    void paid.push({ id: order.id, number: order.number, amount: order.total.text }),
});
let failures = 0;
site.on("order.paid", {
  name: "Send the first hat from the other warehouse",
  run: async ({ order }) => {
    const [hats] = order.lines;
    if (hats?.title !== "Warehouse hat") return;
    const items = [{ line: hats.id, quantity: 1 }];
    const { orders } = site.system.shop;
    await orders.send(order, { items, once: "hats", tracking: "HAT0" });
    const {
      parcels: [sent],
    } = await orders.packing({ id: order.id });
    assert.isDefined(sent);
    await orders.correctTracking({
      id: order.id,
      parcel: sent.id,
      tracking: "HAT1",
      tellBuyer: true,
    });
    if (failures++ === 0) throw new Error("The warehouse doesn't answer.");
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

/** One green pixel, which is a picture like any other. */
const pixel = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqLf/DwAD5gHyMHhfVQAAAABJRU5ErkJggg==",
);

const pounds = (amount: number) => money(amount, "GBP");
await local.shop.addDelivery({ name: "Royal Mail", price: pounds(3.95), countries: ["GB"] });

const checkOut = (visitor: TestVisitor) =>
  visitor.run(async () => (await site.shop.checkout.start()).url);
const linkIn = (path: string) =>
  new URL(path, "https://site.example").searchParams.get("order") ?? "";

it("sells two sizes with a code, and gives a part of the money back", async () => {
  await local.shop.addCode({ code: "SPRING10", percent: 10 });
  const { variantIds } = await local.shop.addProduct({
    title: "Moor jumper",
    care: "Wash it by hand.",
    categories: ["Knitwear"],
    variants: [
      { options: { Size: "S" }, price: pounds(18), stock: 5 },
      { options: { Size: "M" }, price: pounds(20.5), stock: 5 },
    ],
  });
  const [small = "", medium = ""] = variantIds;
  const guest = await local.visitor();
  await guest.run(async () => {
    const { items } = await site.shop.products.list({ category: "knitwear", limit: 10 });
    expect(items).toMatchObject([
      { title: "Moor jumper", from: { text: "£18.00" }, care: "Wash it by hand." },
    ]);
    expect(await site.shop.products.all({ category: "knitwear" })).toEqual(items);
    expect((await site.shop.products.get({ slug: "moor-jumper" }))?.seo.title).toBe("Moor jumper");
    await site.shop.cart.add(small, 2, { note: "For Olga" });
    await site.shop.cart.add(medium);
    const cart = await site.shop.cart.applyCode("spring10");
    expect(cart).toMatchObject({ count: 3, total: { text: "£50.85" }, problems: [] });
  });

  const { returnedTo } = await local.pay(await checkOut(guest));
  const link = linkIn(returnedTo);
  const order = await guest.run(async () => site.shop.orders.get({ link }));
  const id = order?.id ?? "";
  expect(order?.url).toMatch(new RegExp(`/order\\?order=${link}$`, "u"));
  expect(order).toMatchObject({ status: "paid", total: { text: "£54.80" } });
  expect(paid.filter((event) => event.id === id)).toEqual([
    { id, number: order?.number, amount: "£54.80" },
  ]);

  await local.shop.send(id, { tracking: "https://post.example/AB1", items: { [small]: 2 } });
  await guest.run(async () => {
    expect(await site.shop.orders.get({ link })).toMatchObject({
      status: "part_sent",
      lines: [{ sent: 2 }, { sent: 0 }],
      parcels: [{ number: 1, trackingUrl: "https://post.example/AB1", sentAt: expect.any(Date) }],
    });
  });
  await local.shop.send(id);
  await local.shop.takeBack(id, { [small]: 1 });
  await guest.run(async () => {
    const { sales } = site.system.shop;
    const range = { from: 0, until: Date.UTC(2100, 0), currency: "GBP", order: id };
    const interval = { steps: [0], until: range.until, currency: "GBP", order: id };
    expect(await sales.summary(range)).toMatchObject({
      orders: 1,
      total: { text: "£54.80" },
      refunded: { text: "£16.20" },
      retained: { text: "£38.60" },
    });
    expect(await sales.overTime(interval)).toMatchObject([
      { orders: 1, retained: { minorUnits: 3860 } },
    ]);
    expect((await sales.exportOrders(range)).csv).toContain("54.80,16.20,0.00,0.00,38.60");
    expect((await sales.exportSales(interval)).csv).toContain("1,54.80,16.20,0.00,0.00,38.60");
  });
  const emails = (await local.emails()).filter(({ subject }) =>
    subject.toLowerCase().includes(`order ${order?.number}`),
  );
  expect(emails.map(({ subject }) => subject)).toEqual([
    `Your receipt: Order ${order?.number}`,
    expect.stringMatching(/parcel/iu),
    expect.stringMatching(/parcel/iu),
    `Your money goes back: Order ${order?.number}`,
  ]);
  expect(emails[1]?.text).toContain("https://post.example/AB1");
  expect(emails[2]?.text).toContain("Parcel 2");
  // Half of £36.00, less 10%.
  expect(emails[3]?.text).toContain("£16.20");
  await guest.run(async () => expect((await site.shop.cart.get()).count).toBe(0));
  // The email can be opened on another device.
  await (
    await local.visitor()
  ).run(async () => {
    expect(await site.shop.orders.get({ link })).toMatchObject({
      status: "sent",
      refunded: { text: "£16.20" },
    });
    expect(await site.shop.orders.get({ link: id })).toBeNull();
  });
});

it("sends one parcel and one tracking correction when its warehouse handler retries", async () => {
  const { variantIds } = await local.shop.addProduct({
    title: "Warehouse hat",
    variants: [{ price: pounds(20), stock: 9 }],
  });
  const guest = await local.visitor();
  await guest.run(() => site.shop.cart.add(variantIds[0] ?? "", 3));
  const { returnedTo } = await local.pay(await checkOut(guest));
  await local.advance("1 day");
  expect(failures).toBeGreaterThan(1);
  const link = linkIn(returnedTo);
  expect(await guest.run(() => site.shop.orders.get({ link }))).toMatchObject({
    status: "part_sent",
    lines: [{ quantity: 3, sent: 1 }],
    parcels: [{ tracking: "HAT1" }],
  });
  expect((await local.emails()).filter(({ text }) => text.includes("HAT1"))).toHaveLength(1);
});

it("lets the warehouse correct tracking and retry delivery without exposing the packing record", async () => {
  const { variantIds } = await local.shop.addProduct({
    title: "Flannel shirt",
    variants: [{ price: pounds(30), stock: 2 }],
  });
  const customer = await local.visitor({ email: "warehouse@home.example" });
  await customer.run(() => site.shop.cart.add(variantIds[0] ?? "", 2));
  const { returnedTo } = await local.pay(await checkOut(customer));
  const link = linkIn(returnedTo);
  await customer.run(async () => {
    const { orders } = site.system.shop;
    const id = (await site.shop.orders.get({ link }))!.id;
    const { lines, revision, personId } = await orders.packing({ id });
    const items = [{ line: lines[0]!.id, quantity: 1, of: 2 }];
    const send = { items, revision, once: "dispatch-19", tracking: "POST1" };
    await orders.send({ id }, send);
    await orders.send({ id }, send);
    const queue = await orders.queue({
      show: "to_send",
      ids: [id],
      where: { status: "part_sent" },
      search: null,
      cursor: null,
    });
    expect(queue.items).toMatchObject([
      {
        id,
        fulfilment: "part_sent",
        things: [{ title: "Flannel shirt", quantity: 1 }],
        funding: { paid: { text: "£63.95" }, due: { text: "£0.00" } },
      },
    ]);
    assert.isNotNull(personId);
    expect(await orders.history({ person: personId })).toMatchObject({
      orders: [
        {
          id,
          status: "part_sent",
          things: [{ title: "Flannel shirt", quantity: 2 }],
          parcels: [{ number: 1 }],
          payments: [{ purpose: "full", amount: { text: "£63.95" } }],
        },
      ],
      totals: [{ orders: 1, retained: { text: "£63.95" } }],
    });
    const { parcels } = await orders.packing({ id });
    const parcel = parcels[0]!.id;
    await orders.correctTracking({ id, parcel, tracking: "POST2", tellBuyer: false });
    const source = { account: "courier", event: "delivery-19" };
    const delivery = { state: "delivered", parcel: 1, source } as const;
    await orders.report({ id }, delivery);
    await orders.report({ id }, delivery);
    expect(await orders.packing({ id })).toMatchObject({
      status: "part_sent",
      parcels: [
        { trackingHistory: [{ tracking: "POST1" }], observations: [{ state: "delivered" }] },
      ],
    });
    const shown = await site.shop.orders.get({ link });
    expect(shown?.parcels).toMatchObject([
      { tracking: "POST2", history: [{ state: "delivered", at: expect.any(Date) }] },
    ]);
    expect(shown?.parcels[0]).not.toHaveProperty("trackingHistory");
    expect(shown?.parcels[0]).not.toHaveProperty("address");
  });
});

it.each([
  { name: "without a key", key: {}, prefix: "POST", notices: 2 },
  { name: "with a reused retry key", key: { once: "correction" }, prefix: "MAIL", notices: 1 },
])(
  "emails corrected tracking after taking a parcel back $name",
  async ({ key, prefix, notices }) => {
    const { variantIds } = await local.shop.addProduct({
      title: `Raincoat ${prefix}`,
      variants: [{ price: pounds(30), stock: 1 }],
    });
    const buyer = await local.visitor();
    await buyer.run(() => site.shop.cart.add(variantIds[0] ?? ""));
    const { returnedTo } = await local.pay(await checkOut(buyer));
    const order = await buyer.run(() => site.shop.orders.get({ link: linkIn(returnedTo) }));
    assert.isNotNull(order);
    const { id } = order;
    const { orders } = site.system.shop;
    const dispatch = async (initial: string, tracking: string) => {
      await buyer.run(() => orders.send({ id }, { tracking: initial }));
      const {
        parcels: [sent],
      } = await buyer.run(() => orders.packing({ id }));
      assert.isDefined(sent);
      const correction = { id, parcel: sent.id, tracking, tellBuyer: true, ...key };
      await buyer.run(() => orders.correctTracking(correction));
      expect((await local.emails()).filter(({ text }) => text.includes(tracking))).toHaveLength(1);
      await buyer.run(() => orders.correctTracking(correction));
      expect((await local.emails()).filter(({ text }) => text.includes(tracking))).toHaveLength(
        notices,
      );
      return sent.id;
    };
    const parcel = await dispatch(`${prefix}-A`, `${prefix}-B`);
    await buyer.run(() => orders.stepBack({ id, parcel, from: "sent" }));
    await dispatch(`${prefix}-C`, `${prefix}-D`);
  },
);

it("shows the picture of a variant in the basket, and else the first one of the product", async () => {
  const picture = (name: string) => new File([pixel], name, { type: "image/png" });
  const { variantIds } = await local.shop.addProduct({
    title: "Moor hat",
    images: [picture("both.png")],
    variants: [
      { options: { Colour: "Moss" }, price: pounds(20) },
      { options: { Colour: "Rust" }, price: pounds(20), image: picture("rust.png") },
    ],
  });
  await (
    await local.visitor()
  ).run(async () => {
    const hat = await site.shop.products.get({ slug: "moor-hat" });
    const [both, rust] = [hat?.images[0]?.url, hat?.variants[1]?.image?.url];
    expect(hat?.variants[0]?.image).toBeNull();
    expect(hat?.images[0]?.focus).toEqual({ x: 0.5, y: 0.5 });
    expect(rust).not.toBe(both);
    for (const id of variantIds) await site.shop.cart.add(id);
    const { lines } = await site.shop.cart.get();
    expect(lines.map(({ image }) => image?.url)).toEqual([both, rust]);
  });
});

it("sells the last one once, at the price that the buyer saw", async () => {
  const { variantIds } = await local.shop.addProduct({
    title: "Moor scarf",
    variants: [{ price: pounds(30), stock: 1 }],
  });
  const [scarf = ""] = variantIds;
  const [asha, ben] = [
    await local.visitor({ email: "asha@home.example" }),
    await local.visitor({ email: "ben@home.example" }),
  ];
  const earlier = await ben.run(() => site.system.shop.orders.all({ status: "paid" }));
  const paidBefore = new Set(earlier.map(({ id }) => id));
  for (const buyer of [asha, ben]) await buyer.run(async () => site.shop.cart.add(scarf));
  // Staff raise the price while it is in both carts.
  await local.shop.setPrice(scarf, pounds(35));
  const url = await checkOut(asha);
  const page = await (await asha.fetch(`/${url.split("/").slice(3).join("/")}`)).text();
  expect(page).toContain("The price of Moor scarf has changed from £30.00 to £35.00.");

  await ben.run(async () =>
    expect((await site.shop.cart.get()).problems).toEqual(["Moor scarf is sold out."]),
  );
  await expect(checkOut(ben).then((address) => local.pay(address))).rejects.toThrow("sold out");
  await local.pay(url);
  const [order] = await asha.run(async () => site.shop.orders.mine());
  expect(order).toMatchObject({ total: { text: "£38.95" }, accountId: asha.accountId });

  await local.shop.cancel(order?.id ?? "");
  await ben.run(async () => expect((await site.shop.cart.get()).problems).toEqual([]));
  const { returnedTo } = await local.pay(await checkOut(ben));
  const link = linkIn(returnedTo);
  const { id = "" } = (await ben.run(async () => site.shop.orders.get({ link }))) ?? {};

  // The site's own code works through the orders as staff do.
  await ben.run(async () => {
    const { orders } = site.system.shop;
    const { items, total } = await orders.list({
      status: "paid",
      limit: paidBefore.size + 1,
      total: true,
    });
    expect(total).toBe(paidBefore.size + 1);
    expect(items.filter((one) => !paidBefore.has(one.id))).toMatchObject([
      { id, accountId: ben.accountId, total: { text: "£38.95" } },
    ]);
    await orders.send({ id }, { tracking: "https://post.example/BC2" });
    await expect(orders.send({ id })).rejects.toMatchObject({ code: "condition" });
    expect(await orders.all({ status: "sent" })).toContainEqual(
      expect.objectContaining({
        id,
        parcels: [expect.objectContaining({ trackingUrl: "https://post.example/BC2" })],
      }),
    );
  });
  expect((await local.emails()).at(-1)?.text).toContain("https://post.example/BC2");
});

it("records a till sale once and applies the same shelf limits as Studio", async () => {
  const {
    id,
    variantIds: [variant = ""],
  } = await local.shop.addProduct({
    title: "Shetland scarf",
    variants: [{ sku: "SHET", price: pounds(30), stock: 3 }],
  });
  const stock = site.system.shop.stock;
  await (
    await local.visitor()
  ).run(async () => {
    const found = await stock.list({ search: "SHET", limit: 5, total: true });
    expect(found).toMatchObject({
      items: [{ variant, onShelf: 3, sku: "SHET" }],
      total: 1,
    });
    const { revision, onShelf: from } = found.items[0]!;
    const changes = [{ product: id, variant, revision, from, to: 4 }];
    await stock.count({ once: "shelf", changes });
    await expect(stock.count({ once: "other-count", changes })).rejects.toMatchObject({
      code: "condition",
    });
    const delivery = { once: "delivery", things: [{ variant, units: 2 }] };
    await stock.receive(delivery);
    await stock.receive(delivery);
    const sale = { once: "till-1", things: [{ variant, units: 7 }] };
    await expect(stock.takeOut({ ...sale, reason: "lost" })).rejects.toMatchObject({
      code: "condition",
    });
    await stock.takeOut({ ...sale, reason: "sold" });
    await stock.takeOut({ ...sale, reason: "sold" });
    await expect(stock.receive(sale)).rejects.toMatchObject({ code: "condition" });
    expect(await stock.of({ products: [id] })).toMatchObject([{ onShelf: -1, free: -1 }]);
    expect(await stock.history({ variant })).toMatchObject({
      items: [
        { reason: "sold", units: -7, by: null, at: expect.any(Date) },
        { reason: "received", units: 2 },
        { reason: "counted", units: 1 },
        { reason: "counted", units: 3 },
      ],
      nextCursor: null,
    });
  });
  await local.advance("1 minute");
  expect(movements.filter((one) => one.item === variant && one.reason === "sold")).toEqual([
    { item: variant, reason: "sold", units: -7 },
  ]);
});

it("publishes the product with its opening stock and skips a repeat of the same price", async () => {
  const {
    id,
    variantIds: [variant = ""],
  } = await local.shop.addProduct({
    title: "Felt gloves",
    care: "Hand wash",
    variants: [{ price: pounds(30), stock: 2 }],
  });
  await local.shop.setPrice(variant, pounds(20));
  await local.shop.setPrice(variant, pounds(20));
  expect(published.filter((one) => one.id === id)).toEqual([
    { id, language: "en-GB", price: "£30.00", care: "Hand wash", available: true },
    { id, language: "en-GB", price: "£20.00", care: "Hand wash", available: true },
  ]);
});

it("receives one return for an order shipped by staff, even when the site retries", async () => {
  const {
    id: productId,
    variantIds: [variantId = ""],
  } = await local.shop.addProduct({
    title: "Merino socks",
    variants: [{ price: pounds(12), sku: "SOCKS", stock: 4 }],
  });
  const guest = await local.visitor();
  await guest.run(() => site.shop.cart.add(variantId, 2));
  const { returnedTo } = await local.pay(await checkOut(guest));
  const link = linkIn(returnedTo);
  const opened = await guest.run(() => site.shop.orders.get({ link }));
  expect(opened).not.toHaveProperty("buyer");
  const id = opened?.id ?? "";
  await local.shop.send(id, { tracking: "SOCK1" });
  await guest.run(async () => {
    const { orders } = site.system.shop;
    const order = await orders.get({ id });
    expect(order).toMatchObject({
      id,
      status: "sent",
      buyer: { email: expect.any(String) },
      lines: [{ productId, variantId, sku: "SOCKS", price: { text: "£12.00" } }],
    });
    expect(await orders.get({ id: link })).toBeNull();
    const things = [{ line: order?.lines[0]?.id ?? "", quantity: 1, restock: true }];
    const refund = await orders.priceOf({ id }, { from: "buyer", things });
    expect(refund.text).toBe("£12.00");
    const report = { state: "delivered", parcel: 1 } as const;
    await orders.report({ id }, report);
    await orders.report({ id }, report);
    const change = { things, once: "return-socks", from: "buyer", refund } as const;
    await orders.takeBack({ id }, change);
    await orders.takeBack({ id }, change);
    expect(await orders.get({ id })).toMatchObject({ lines: [{ returned: 1 }] });
    expect(await site.system.shop.stock.of({ products: [productId] })).toMatchObject([{ free: 3 }]);
  });
  await local.advance("1 minute");
  expect(await guest.run(() => site.shop.orders.get({ link }))).toMatchObject({
    refunded: { text: "£12.00" },
  });
  expect(parcels.filter((one) => one.orderId === id)).toEqual([
    { orderId: id, number: 1, state: "sent" },
    { orderId: id, number: 1, state: "delivered" },
  ]);
  expect(returns.filter((one) => one.startsWith(id))).toEqual([id + " buyer"]);
  expect(refunds.filter((one) => one.orderId === id)).toEqual([{ orderId: id, amount: "£12.00" }]);
});

it("warns at a size's own threshold until the site clears it", async () => {
  const {
    id,
    variantIds: [variant = ""],
  } = await local.shop.addProduct({
    title: "Tweed cap",
    variants: [{ sku: "TWEED", price: pounds(14), stock: 5 }],
  });
  const { stock } = site.system.shop;
  const guest = await local.visitor();
  await guest.run(async () => {
    const warnings = () => stock.list({ show: "warnings", search: "TWEED", limit: 5 });
    const { usual } = await warnings();
    await stock.setWarnings({ usual: 5, changes: [{ variant, lowAt: 6 }] });
    expect(await warnings()).toMatchObject({
      usual: 5,
      items: [{ variant, lowAt: 6, isLow: true }],
    });
    await stock.setWarnings({ changes: [{ variant, lowAt: null }] });
    expect((await warnings()).items).toEqual([]);
    expect(await stock.of({ products: [id] })).toMatchObject([{ lowAt: null, isLow: false }]);
    await stock.setWarnings({ usual, changes: [] });
  });
});

it("uses the private link on a custom storefront to accept the reviewed quantity once", async () => {
  const {
    variantIds: [shirt = ""],
  } = await local.shop.addProduct({
    title: "Sunday shirt",
    variants: [{ price: pounds(30), stock: 2 }],
  });
  const buyer = await local.visitor();
  await buyer.run(() => site.shop.cart.add(shirt));
  const link = linkIn((await local.pay(await checkOut(buyer))).returnedTo);
  const read = () => site.shop.orders.get({ link });
  const order = await buyer.run(read);
  assert.isNotNull(order);
  await buyer.run(async () => {
    const orders = site.system.shop.orders;
    const { revision, outstanding } = await orders.revisions({ id: order.id });
    const input = {
      id: order.id,
      revision,
      changes: [{ line: outstanding[0]!, variant: shirt, quantity: 2 }],
      additions: [],
    };
    const { reviewed } = await orders.reviewEdit(input);
    await orders.submitEdit({ ...input, reviewed, action: { kind: "send", minutes: 45 } });
  });
  const otherDevice = await local.visitor();
  const pending = await otherDevice.run(read);
  assert.isOk(pending?.edit);
  expect(pending.edit).toMatchObject({
    status: "pending",
    before: { total: 3395 },
    after: { total: 6395 },
    due: 3000,
  });
  expect(pending.editUrl).toContain("/pakshi/order/");
  const review = (await local.emails()).findLast(({ subject }) =>
    subject.includes("Review a change"),
  );
  expect(review?.text).toContain(pending.editUrl);
  const receipt = (await local.emails()).findLast(({ subject }) =>
    subject.includes("Your receipt"),
  );
  expect(receipt?.text).toContain(order.url);
  const { proposal } = pending.edit;
  const accept = () =>
    otherDevice.run(() => site.shop.orders.respond({ link, proposal, decision: "accept" }));
  expect(await accept()).toMatchObject({ status: "accepted" });
  await expect(accept()).rejects.toMatchObject({ code: "condition" });
  expect(await buyer.run(read)).toMatchObject({
    editUrl: null,
    lines: [{ quantity: 2 }],
    toPay: { amount: { text: "£30.00" } },
  });
});

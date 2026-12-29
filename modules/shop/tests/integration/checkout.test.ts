import { expect, it } from "vitest";

import {
  addCode,
  addDeliveries,
  addProduct,
  browserOf,
  stockOf,
  setDelivery,
  startedOrder,
} from "../buyer.ts";
import { openShop, pounds, type Shop } from "../site.ts";

const post = { delivery: "post" };

it("sells two sizes with a code and delivery, and tells the site and the buyer once", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5], M: [2050, 5] } });
  await addCode(shop, { code: "spring10", takes: { percent: 10 } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "", 2, "Wrap it, please");
  await shop.advance(1);
  await asha.add(jumper.ids["M"] ?? "");
  // 2 × £18.00 and £20.50, less 10%.
  expect(await asha.useCode(" Spring10 ")).toMatchObject({
    count: 3,
    discount: { code: "SPRING10", amount: pounds(565) },
    problems: [],
    total: pounds(5085),
    lines: [{ total: pounds(3600), note: "Wrap it, please" }, { total: pounds(2050) }],
  });

  const checkout = await asha.checkout();
  const page = await asha.get(checkout);
  expect(page.text).toMatch(/Royal Mail, £3.95.*Pay £54.80/u);
  const { url, bank } = await asha.pressPay(checkout, page, post);
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(url);
  const id = await asha.orderAt(back);
  expect((await browserOf(shop, "another").get(back.location ?? "")).text).toMatch(
    /Thank you, Asha Verma.*S × 2 \(with SPRING10\) £32.40.*Delivery £3.95 Total £54.80.*Leeds/u,
  );

  const order = await asha.order(id);
  expect(order).toMatchObject({
    number: "1001",
    status: "paid",
    total: pounds(5480),
    delivery: pounds(395),
    buyerName: "Asha Verma",
    address: {
      postcode: "LS1 1AA",
      country: "GB",
      lines: ["Asha Verma", "1 Mill Street", "Leeds", "LS1 1AA", "United Kingdom"],
    },
    discount: { code: "SPRING10", amount: pounds(565) },
    lines: [
      { title: "Moor jumper", options: { Size: "S" }, quantity: 2, total: pounds(3240) },
      { options: { Size: "M" }, quantity: 1, note: null },
    ],
  });
  expect(await asha.order("of-nobody")).toBeNull();
  expect((await asha.cart()).count).toBe(0);
  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toEqual({ stock: 3, held: 0, toSend: 2 });

  await asha.comeBack(url);
  expect(shop.events).toMatchObject([
    { name: "order.paid", event: { order: { id, number: "1001", url: order?.url } } },
    { name: "payment.paid", event: { payment: { source: "shop", amount: pounds(5480) } } },
  ]);
  expect(shop.emails).toMatchObject([
    { to: "asha@home.example", subject: "Your receipt: Order 1001" },
  ]);
  const receipt = shop.emails[0]?.text;
  expect(receipt).toContain("Moor jumper, S × 2 (with SPRING10): £32.40");
  expect(receipt).toContain("Moor jumper, M (with SPRING10): £18.45");
  expect(receipt).toContain("Royal Mail: £3.95");
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    address: { line1: "1 Mill Street", postcode: "LS1 1AA", country: "GB" },
    discount: { code: "SPRING10", amount: pounds(565) },
    // A sixth of £54.80.
    tax: pounds(914),
  });

  await shop.staff("orders.send", { id, tracking: "https://post.example/AB1" });
  await shop.settle();
  expect(await asha.order(id)).toMatchObject({
    status: "sent",
    parcels: [{ trackingUrl: "https://post.example/AB1" }],
  });
  expect(shop.emails[1]).toMatchObject({
    to: "asha@home.example",
    text: expect.stringContaining("https://post.example/AB1"),
  });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
});

const inFrench = {
  pages: ["Finaliser la commande", "Votre commande"],
  subjects: [
    expect.stringMatching(/reçu.*commande 1001/iu),
    expect.stringMatching(/colis.*commande 1001/iu),
  ],
  address: "Adresse de livraison\nAsha Verma\n1 Mill Street\nLeeds\nLS1 1AA\nRoyaume-Uni",
};
const inEnglish = {
  pages: ["Checkout", "Your order"],
  subjects: [
    expect.stringMatching(/receipt.*order 1001/iu),
    expect.stringMatching(/parcel.*order 1001/iu),
  ],
  address: "It goes to\nAsha Verma\n1 Mill Street\nLeeds\nLS1 1AA\nUnited Kingdom",
};

it.each([
  ["the site's, also if it is its first", "en-GB", "fr", inEnglish],
  ["the site's", "fr", "en", inFrench],
  ["the browser's if the site names none", null, "fr", inFrench],
])("has one language from the checkout to the last email: %s", async (_, asked, reads, says) => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1", null, asked, reads);
  await asha.add(jumper.ids["S"] ?? "");
  const checkout = await asha.get(await asha.checkout());
  for (const title of says.pages) expect(checkout.text).toContain(title);
  const { url: payment, bank } = await asha.goToPay(post);
  expect((await asha.get(payment)).html).toContain(checkout.html.match(/<html[^>]*>/u)?.[0]);
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(payment);
  const id = await asha.orderAt(back);
  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  expect(shop.emails.map(({ subject }) => subject)).toEqual(says.subjects);
  for (const { text } of shop.emails) expect(text).toContain(says.address);
});

it("asks again if postage changes while the bank closes the previous payment page", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const buyer = browserOf(shop, "asha");
  const variant = jumper.ids["S"] ?? "";
  await buyer.add(variant);
  await buyer.goToPay(post);
  await buyer.add(variant);
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  shop.duringNextBankRequest(async () => {
    await setDelivery(shop, {
      id: "post",
      name: { "en-GB": "Royal Mail" },
      help: {},
      goesTo: ["GB"],
      notTo: [],
      collects: false,
      price: { by: "order", price: pounds(600) },
      notFor: [],
      freeFrom: null,
    });
  });
  const changed = await buyer.fill(url, page, post);
  expect(changed.location).toBeNull();
  const refreshed = await buyer.fill(url, changed, { ...post, looks: "yes" });
  const unchecked = await buyer.fill(url, refreshed, post);
  expect(unchecked.location).toBeNull();
  const { bank } = await buyer.pressPay(url, unchecked, { ...post, acceptedChanges: "yes" });
  await shop.pay(bank ?? "");
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 4200, currency: "GBP" }]);
});

it("shows a new price before anybody pays it", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  await jumper.changePrices({ S: 2000 });

  const url = await asha.checkout();
  const first = await asha.get(url);
  expect(first.text).toContain("The price of Moor jumper has changed from £18.00 to £20.00.");
  // It changes once more while the page is open.
  await jumper.changePrices({ S: 2100 });
  const second = await asha.fill(url, first, post);
  expect(second.location).toBeNull();
  expect(second.text).toContain("Something in your order has changed");
  expect(second.text).toContain("£21.00");

  expect(second.text).toContain("Pay £24.95");
  expect((await asha.fill(url, second, post)).location).toBeNull();
  const { url: payment, bank } = await asha.pressPay(url, second, {
    ...post,
    acceptedChanges: "yes",
  });
  // From here on, what the page showed is what they pay.
  await jumper.changePrices({ S: 9900 });
  await shop.pay(bank ?? "");
  await asha.comeBack(payment);
  expect(
    (await shop.staff("orders.list", { show: "all", search: null, cursor: null })).items,
  ).toEqual([expect.objectContaining({ total: pounds(2495) })]);
});

it("keeps the order as it was paid if the buyer pays it while they change it in another tab", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  const page = await asha.get(url);
  const { bank } = await asha.pressPay(url, page, post);
  await asha.add(jumper.ids["S"] ?? "", 2);
  const second = await asha.get(url);
  await shop.pay(bank ?? "");

  const next = await asha.fill(url, second, post);
  const id = await asha.orderAt(next);
  expect(await asha.order(id)).toMatchObject({ status: "paid", total: pounds(2195) });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toEqual({
    stock: 4,
    held: 0,
    toSend: 1,
  });
});

it("delivers only where staff set a price, and asks for what is missing", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  const page = await asha.get(url);
  expect(page.text).toContain("Royal Mail, £3.95");
  expect(page.text).not.toContain("An Post");

  const ireland = await asha.fill(url, page, { ...post, country: "IE" });
  expect(ireland.location).toBeNull();
  expect(ireland.text).toContain("An Post, £9.00");
  expect(ireland.text).toContain("Pay £27.00");

  const empty = await asha.fill(url, page, { ...post, line1: "", email: "asha" });
  expect(empty.text).toContain("Please fill this in.");
  expect(empty.text).toContain("Write an email address");
  const wrong = await asha.fill(url, page, { ...post, postcode: "97210" });
  expect(wrong.location).toBeNull();
  expect(wrong.text).toContain("It should look like EC1Y 8SY.");

  // Whoever collects it needs no address. Without a script, the page had another total.
  const collected = { delivery: "collect", line1: "", city: "", postcode: "" };
  const other = await asha.fill(url, page, collected);
  expect(other.text).toContain("With Collect it in Hebden, your order is £18.00 in total.");
  expect(other.text).toContain("Pay £18.00");
  const { url: payment } = await asha.pressPay(url, other, collected);
  // Whoever comes back and chooses again pays the same payment, for its new amount.
  const again = await asha.fill(url, await asha.get(url), post);
  expect(again.text).toContain("Pay £21.95");
  const changed = await asha.pressPay(url, again, post);
  expect(changed.url).toBe(payment);
  expect(changed.bank).not.toBeNull();
});

it("keeps what somebody typed if the bank doesn't answer, and asks for the money once", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  await shop.bankAnswers(false);
  const waiting = await asha.fill(url, await asha.get(url), { ...post, city: "Hebden Bridge" });
  expect(waiting.location).toMatch(/\/back$/u);
  expect(await shop.paymentsAtBank()).toEqual([]);

  await shop.bankAnswers(true);
  const back = await asha.get(waiting.location ?? "");
  expect(new URL(back.location ?? "", url).href).toBe(url);
  const resumed = await asha.get(url);
  expect(resumed.html).toContain('value="Hebden Bridge"');
  const { url: payment, bank } = await asha.pressPay(url, resumed, post);
  expect((await asha.pressPay(url, resumed, post)).bank).toBe(bank);
  await shop.pay(bank ?? "");
  await asha.comeBack(payment);
  expect(await shop.paymentsAtBank()).toMatchObject([{ currency: "GBP", minorUnits: 2195 }]);
});

it("opens the page of the bank for whoever agreed to pay, and asks everybody else first", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  const { url, bank } = await asha.goToPay(post);
  const { payment } = await startedOrder(shop);
  const receipt = () => shop.staff("money.payment", { id: payment });

  const ben = browserOf(shop, "guest-2");
  expect((await ben.get(`${url}/go`)).location).toBe(url);
  expect((await ben.get(url)).text).toContain("Pay £21.95");
  expect((await asha.get(`${url}/go`)).html).toContain(bank);
  expect((await receipt()).attempts).toMatchObject([{ state: "open", amount: pounds(2195) }]);

  await shop.pay(bank ?? "");
  await asha.comeBack(url);
  expect((await asha.get(`${url}/go`)).html).not.toContain("/pakshi/pretend/");
  expect((await receipt()).attempts).toMatchObject([{ state: "paid", amount: pounds(2195) }]);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 2195, currency: "GBP" }]);
});

it("takes the order from a page of the site, and says for each field what is wrong", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "", 2);
  const checkout = new URL(await asha.checkout()).pathname.split("/").at(-1) ?? "";
  const ask = { checkout, language: null };
  const open = async (chosen = {}, { visitor } = asha) => {
    const opened = await shop.call(
      "shop.open_checkout",
      { ...ask, chosen, from: "IE" },
      { visitor },
    );
    return opened && "lines" in opened ? opened : null;
  };

  // Cloudflare says that she is in Ireland, until she says where she is.
  expect(await open()).toMatchObject({ country: "IE", deliveries: [{}, { name: "An Post" }] });
  const seen = await open({ country: "GB" });
  expect(seen).toMatchObject({
    lines: [{ title: "Moor jumper", quantity: 2, total: pounds(3600) }],
    deliveryId: "post",
    deliveries: [{ id: "collect" }, { id: "post", price: pounds(395), total: pounds(3995) }],
    typed: { email: "", country: "GB" },
  });
  expect(await open({}, browserOf(shop, "guest-2"))).toBeNull();

  const typed = {
    email: "asha@home.example",
    name: "Asha Verma",
    line1: "1 Mill Street",
    city: "Leeds",
    postcode: "LS1 1AA",
    country: "GB",
    delivery: "post",
  };
  const mark = seen?.deliveries.find(({ id }) => id === "post")?.seen ?? "";
  const place = (changes: Partial<typeof typed> = {}) =>
    shop.call(
      "shop.place_order",
      { ...ask, seen: mark, typed: { ...typed, ...changes } },
      { visitor: asha.visitor },
    );
  await expect(place({ email: "asha", postcode: "97210" })).rejects.toMatchObject({
    code: "invalid",
    problems: [{ field: "email" }, { field: "postcode" }],
  });
  await jumper.changePrices({ S: 2000 });
  await expect(place()).rejects.toMatchObject({ code: "condition" });
  await jumper.changePrices({ S: 1800 });
  const { url } = await place();
  expect((await asha.get(url)).html).toContain("/pakshi/pretend/");
});

it("sends an order for nothing without a payment", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  await addCode(shop, { code: "GIFT", takes: { amount: pounds(5000) }, most: 1 });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  await asha.useCode("gift");
  const id = await asha.buy({ delivery: "collect" });
  expect(await asha.order(id)).toMatchObject({ status: "paid", total: pounds(0) });
  expect(await shop.paymentsAtBank()).toEqual([]);
  expect(shop.events).toMatchObject([{ name: "order.paid" }, { name: "payment.paid" }]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 1,
    total: pounds(0),
    things: [{ quantity: 1, total: pounds(0) }],
  });

  const ben = browserOf(shop, "guest-2");
  await ben.add(jumper.ids["S"] ?? "");
  expect(await ben.useCode("gift")).toMatchObject({ discount: null });
  expect((await stockOf(shop, jumper.id))(jumper.ids["S"])).toMatchObject({ stock: 0 });
  await shop.staff("orders.cancel", { id });
  expect(await ben.useCode("gift")).toMatchObject({
    problems: [],
    discount: { amount: pounds(1800) },
  });
  expect(await asha.order(id)).toMatchObject({ status: "cancelled" });
});

it("takes no orders and keeps no stock before the owner has payment keys", async () => {
  const shop = await openShop({ missingKeys: ["STRIPE_SECRET_KEY"] });
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  await expect(asha.goToPay(post)).rejects.toMatchObject({ code: "cannot_pay" });
  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toMatchObject({ stock: 5, held: 0 });
});

async function pickup(shop: Shop, buyer: ReturnType<typeof browserOf>) {
  const checkout = new URL(await buyer.checkout()).pathname.split("/").at(-1) ?? "";
  const request = { checkout, language: null };
  const who = { visitor: buyer.visitor };
  const typed = {
    email: "sophie@home.example",
    name: "Sophie Bell",
    country: "GB",
    delivery: "collect",
  };
  const open = async (previousSeen?: string) => {
    const opened = await shop.call(
      "shop.open_checkout",
      {
        ...request,
        chosen: typed,
        from: null,
        ...(previousSeen && { previousSeen }),
      },
      who,
    );
    if (!opened || !("deliveries" in opened)) throw new Error("Checkout not found");
    const delivery = opened.deliveries.find((way) => way.id === "collect");
    if (!delivery) throw new Error("No pickup");
    return { opened, delivery };
  };
  const place = (seen: string, acceptedChanges = false) =>
    shop.call("shop.place_order", { ...request, typed, seen, acceptedChanges }, who);
  return { open, place, typed };
}

it("requires consent to the £120 quote and invalidates it if the deposit changes", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { title: "Shirt", sizes: { S: [3000, 2] } });
  const coat = await addProduct(shop, { title: "Field coat", sizes: { M: [5600, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirts.ids["S"] ?? "", 2);
  await buyer.add(coat.ids["M"] ?? "");
  const { open, place, typed } = await pickup(shop, buyer);
  const first = await open();
  expect(first.delivery.total).toEqual(pounds(11600));
  await coat.changePrices({ M: 6000 });
  await expect(place(first.delivery.seen, true)).rejects.toMatchObject({ code: "condition" });
  const changed = await open(first.delivery.seen);
  expect(changed.opened).toMatchObject({
    requiresAcceptance: true,
    deliveryId: "collect",
    payBy: "online",
    typed: { email: typed.email, name: typed.name },
    changes: [expect.stringMatching(/£56.*£60/u)],
  });
  expect(changed.delivery).toMatchObject({ total: pounds(12000), deposit: null, balance: null });
  await expect(place(changed.delivery.seen)).rejects.toMatchObject({ code: "condition" });
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await expect(place(changed.delivery.seen, true)).rejects.toMatchObject({ code: "condition" });
  const split = await open(changed.delivery.seen);
  expect(split.delivery).toMatchObject({
    total: pounds(12000),
    deposit: pounds(3000),
    balance: pounds(9000),
  });
  expect(await shop.paymentsAtBank()).toEqual([]);
});

it("requires explicit acceptance after a deposit change even when the order total stays the same", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [6000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const { open, place } = await pickup(shop, buyer);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const first = await open();
  expect(first.delivery.deposit).toEqual(pounds(1500));
  await shop.staff("ways_to_pay.save_deposit", { from: 2500, rate: null });
  const full = await open(first.delivery.seen);
  expect(full.opened).toMatchObject({ requiresAcceptance: true, changes: [] });
  await expect(place(full.delivery.seen)).rejects.toMatchObject({ code: "condition" });
  const { url } = await place(full.delivery.seen, true);
  expect((await buyer.get(url)).html).toContain("/pakshi/pretend/");
});

it("sends the guest back to payment status while the bank cannot confirm a deposit", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coat = await addProduct(shop, { sizes: { M: [6000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  const payment = await buyer.pressPay(url, page, post);
  await shop.pay(payment.bank ?? "");
  await shop.bankAnswers(false);
  await buyer.comeBack(payment.url);

  const status = payment.url + "/back";
  expect((await buyer.get(url)).location).toBe(status);
  expect((await buyer.fill(url, page, post)).location).toBe(status);
  const checkout = new URL(url).pathname.split("/").at(-1) ?? "";
  const request = { checkout, language: null };
  const who = { visitor: buyer.visitor };
  const ended = new URL(status, url).href;
  expect(
    await shop.call("shop.open_checkout", { ...request, chosen: {}, from: null }, who),
  ).toEqual({ ended });
  expect(await shop.call("shop.place_order", { ...request, seen: "", typed: {} }, who)).toEqual({
    url: ended,
  });
  expect((await browserOf(shop, "ben").get(url)).status).toBe(404);
  await shop.bankAnswers(true);
  const order = await buyer.comeBack(payment.url);
  expect((await buyer.get(url)).location).toBe(order.location);
  expect(await shop.paymentsAtBank()).toMatchObject([{ currency: "GBP", minorUnits: 1599 }]);
});

it("rejects an old quantity after a cart edit even when stock limits both quotes to one item", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [6000, 1] } });
  const buyer = browserOf(shop, "sophie");
  const cart = await buyer.add(coat.ids["M"] ?? "", 2);
  const { open, place } = await pickup(shop, buyer);
  const first = await open();
  expect(first.opened).toMatchObject({ requiresAcceptance: true, lines: [{ quantity: 1 }] });
  await buyer.set(cart.lines[0]?.id ?? "", 3);
  await expect(place(first.delivery.seen, true)).rejects.toMatchObject({ code: "condition" });
  const current = await open(first.delivery.seen);
  expect(current.delivery.total).toEqual(pounds(6000));
  const { url } = await place(current.delivery.seen, true);
  expect((await buyer.get(url)).html).toContain("/pakshi/pretend/");
});

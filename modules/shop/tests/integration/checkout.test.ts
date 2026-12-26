import { expect, it } from "vitest";

import { addCode, addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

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
    codeProblem: null,
    total: pounds(5085),
    lines: [{ total: pounds(3600), note: "Wrap it, please" }, { total: pounds(2050) }],
  });

  const url = await asha.goToPay(post);
  expect((await asha.get(url)).text).toContain("Pay £54.80");
  const { bank } = await asha.agree(url);
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(url);
  const id = /^\/order\?order=([0-9a-f-]{36})$/u.exec(back.location ?? "")?.[1] ?? "";

  const order = await asha.order(id);
  expect(order).toMatchObject({
    number: "1001",
    status: "paid",
    total: pounds(5480),
    delivery: pounds(395),
    buyer: { name: "Asha Verma", email: "asha@home.example" },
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
  expect(await browserOf(shop, "guest-2").order(id)).toBeNull();
  expect((await asha.cart()).count).toBe(0);
  const stock = await stockOf(shop, jumper.id);
  expect(stock(jumper.ids["S"])).toEqual({ stock: 3, held: 0, toSend: 2 });

  await asha.comeBack(url);
  expect(shop.events).toEqual([
    { name: "order.paid", event: { order, eventId: expect.any(String) } },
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
  expect(shop.emails[1]).toMatchObject({ subject: "Your order 1001 is on its way" });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
});

const inFrench = {
  pages: ["Livraison", "Votre commande"],
  subjects: ["Votre reçu : Commande 1001", "Votre commande 1001 est en route"],
  address: "Adresse de livraison\nAsha Verma\n1 Mill Street\nLeeds\nLS1 1AA\nRoyaume-Uni",
};
const inEnglish = {
  pages: ["Delivery", "Your order"],
  subjects: ["Your receipt: Order 1001", "Your order 1001 is on its way"],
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
  const payment = await asha.goToPay(post);
  expect((await asha.get(payment)).html).toContain(checkout.html.match(/<html[^>]*>/u)?.[0]);
  const { bank } = await asha.agree(payment);
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(payment);
  const id = new URL(back.location ?? "", "https://loom.example").searchParams.get("order") ?? "";
  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  expect(shop.emails.map(({ subject }) => subject)).toEqual(says.subjects);
  for (const { text } of shop.emails) expect(text).toContain(says.address);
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

  const payment = (await asha.fill(url, second, post)).location ?? "";
  expect((await asha.get(payment)).text).toContain("Pay £24.95");
  // From here on, what the page shows is what they pay.
  await jumper.changePrices({ S: 9900 });
  const { bank } = await asha.agree(payment);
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
  const payment = (await asha.fill(url, page, post)).location ?? "";
  const { bank } = await asha.agree(payment);
  await asha.add(jumper.ids["S"] ?? "", 2);
  const second = await asha.get(url);
  await shop.pay(bank ?? "");

  const next = await asha.fill(url, second, post);
  expect(next.location).toContain("/pakshi/pay/");
  const back = await asha.comeBack(next.location ?? "");
  const id = new URL(back.location ?? "", "https://loom.example").searchParams.get("order") ?? "";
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
  expect(ireland.text).toContain("Choose one of these.");

  const empty = await asha.fill(url, page, { ...post, line1: "", email: "asha" });
  expect(empty.text).toContain("Please fill this in.");
  expect(empty.text).toContain("Write an email address");
  const wrong = await asha.fill(url, page, { ...post, postcode: "97210" });
  expect(wrong.location).toBeNull();
  expect(wrong.text).toContain("It should look like EC1Y 8SY.");

  // Whoever collects it needs no address.
  const collected = { delivery: "collect", line1: "", city: "", postcode: "" };
  const payment = (await asha.fill(url, page, collected)).location ?? "";
  expect((await asha.get(payment)).text).toContain("Pay £18.00");
  // Going back to change it changes the same payment.
  expect((await asha.fill(url, await asha.get(url), post)).location).toBe(payment);
  expect((await asha.get(payment)).text).toContain("Pay £21.95");
});

it("sends an order for nothing without a payment", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  await addCode(shop, { code: "GIFT", takes: { amount: pounds(5000) }, most: 1 });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  await asha.useCode("gift");
  const next = await asha.goToPay({ delivery: "collect" });
  await shop.settle();
  const id = next.split("order=")[1] ?? "";
  expect(await asha.order(id)).toMatchObject({ status: "paid", total: pounds(0) });
  expect(shop.events).toMatchObject([{ name: "order.paid" }]);

  const ben = browserOf(shop, "guest-2");
  await ben.add(jumper.ids["S"] ?? "");
  expect(await ben.useCode("gift")).toMatchObject({
    codeProblem: "This code has been used up.",
    discount: null,
  });
  await shop.staff("orders.cancel", { id });
  expect(await ben.useCode("gift")).toMatchObject({ codeProblem: null });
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

import { defineSite, field, money } from "pakshi";
import { startTestSite, type TestVisitor } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@moorandloom.example" },
  accounts: { join: "anyone" },
  data: {},
  payments: {
    currencies: { GBP: "stripe" },
    tax: { name: "VAT", percent: 20, number: "GB123456789" },
  },
  shop: {
    path: "/products/$slug",
    deliverTo: ["GB", "IE"],
    fields: { care: field.text({ optional: true, label: "Care instructions" }) },
  },
});
const paid: string[] = [];
site.on("order.paid", ({ order }) => void paid.push(`${order.number} ${order.total.text}`));
const local = await startTestSite(site);
afterAll(() => local.stop());

const pounds = (amount: number) => money(amount, "GBP");
await local.shop.addDelivery({ name: "Royal Mail", price: pounds(3.95), countries: ["GB"] });

const checkOut = (visitor: TestVisitor) =>
  visitor.run(async () => (await site.shop.checkout({ returnTo: "/order" })).url);
const orderIn = (path: string) => new URL(path, "https://site.example").searchParams.get("order");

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
    const { items } = await site.shop.products.list({ category: "Knitwear" });
    expect(items).toMatchObject([
      { title: "Moor jumper", from: { text: "£18.00" }, care: "Wash it by hand." },
    ]);
    expect((await site.shop.products.get({ slug: "moor-jumper" }))?.seo.title).toBe("Moor jumper");
    await site.shop.cart.add(small, 2, { note: "For Olga" });
    await site.shop.cart.add(medium);
    const cart = await site.shop.cart.applyCode("spring10");
    expect(cart).toMatchObject({ count: 3, total: { text: "£50.85" }, codeProblem: null });
  });

  const { returnedTo } = await local.pay(await checkOut(guest));
  expect(returnedTo).toMatch(/^\/order\?order=/u);
  const id = orderIn(returnedTo) ?? "";
  const order = await guest.run(async () => site.shop.orders.get(id));
  expect(order).toMatchObject({ status: "paid", total: { text: "£54.80" } });
  expect(paid).toEqual([`${order?.number} £54.80`]);

  await local.shop.send(id, { trackingUrl: "https://post.example/AB1" });
  await local.shop.takeBack(id, { [small]: 1 });
  const emails = (await local.emails()).slice(-3);
  expect(emails.map(({ subject }) => subject)).toEqual([
    `Your receipt: Order ${order?.number}`,
    `Your order ${order?.number} is on its way`,
    `Your money goes back: Order ${order?.number}`,
  ]);
  // Half of £36.00, less 10%.
  expect(emails[2]?.text).toContain("£16.20");
  await guest.run(async () => {
    expect(await site.shop.orders.get(id)).toMatchObject({ status: "sent" });
    expect((await site.shop.cart.get()).count).toBe(0);
  });
  await (await local.visitor()).run(async () => expect(await site.shop.orders.get(id)).toBeNull());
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
  for (const buyer of [asha, ben]) await buyer.run(async () => site.shop.cart.add(scarf));
  // Staff raise the price while it is in both carts.
  await local.shop.setPrice(scarf, pounds(35));
  const url = await checkOut(asha);
  const page = await (await asha.fetch(`/${url.split("/").slice(3).join("/")}`)).text();
  expect(page).toContain("The price of Moor scarf has changed from £30.00 to £35.00.");

  await ben.run(async () =>
    expect((await site.shop.cart.get()).lines).toMatchObject([{ problem: "This is sold out." }]),
  );
  await expect(checkOut(ben).then((address) => local.pay(address))).rejects.toThrow("sold out");
  await local.pay(url);
  const [order] = await asha.run(async () => site.shop.orders.mine());
  expect(order).toMatchObject({ total: { text: "£38.95" }, accountId: asha.accountId });

  await local.shop.cancel(order?.id ?? "");
  await ben.run(async () =>
    expect((await site.shop.cart.get()).lines).toMatchObject([{ problem: null }]),
  );
  const { returnedTo } = await local.pay(await checkOut(ben));
  expect(orderIn(returnedTo)).not.toBeNull();
});

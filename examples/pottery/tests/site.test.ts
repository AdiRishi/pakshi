import { money } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, beforeAll, expect, it } from "vitest";

import flawUrl from "../goods/celadon-jug-flaw.jpg?inline";
import { checkOut, openBasket } from "../src/basket";
import { addToBasket, openHome } from "../src/pages";
import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());

const flawPicture = new File([await (await fetch(flawUrl)).blob()], "flaw.jpg", {
  type: "image/jpeg",
});

async function putOnShelf(title: string, price: number, flaw: string) {
  const { variantIds } = await local.shop.addProduct({
    title,
    flaw,
    flawPicture,
    variants: [{ price: money(price, "GBP"), stock: 1 }],
  });
  const [variantId] = variantIds;
  if (!variantId) throw new Error(`Missing ${title}`);
  return variantId;
}

beforeAll(() => local.shop.addDelivery({ name: "Post", price: money(5, "GBP") }));

it("shows the new heading when we publish the shelf", async () => {
  const visitor = await local.visitor();
  await local.publish("home", { headline: "Easter seconds" });
  expect(await (await visitor.fetch("/")).text()).toContain("Easter seconds</h1>");
});

it("sells two pieces with one post charge and shows the buyer which parcel each is in", async () => {
  const jug = await putOnShelf("Celadon jug", 32, "It leans to the left.");
  const cup = await putOnShelf("Indigo cup", 14, "There is a bare patch.");

  const buyer = await local.visitor();
  const page = await (await buyer.fetch("/pieces/celadon-jug")).text();
  expect(page).toMatch(/It leans to the left\.[\s\S]*Add to basket/u);

  const answer = await buyer.run(async () => {
    await addToBasket({ variantId: jug });
    await addToBasket({ variantId: jug });
    await addToBasket({ variantId: cup });
    return checkOut();
  });
  if (!answer.ok || !answer.go) throw new Error("Checkout failed");
  const { returnedTo } = await local.pay(answer.go);

  const orders = await buyer.run(() => site.system.shop.orders.all());
  const order = orders.find(({ lines }) => lines.some(({ variantId }) => variantId === jug));
  if (!order) throw new Error("Missing order");
  expect(order).toMatchObject({ status: "paid", total: { text: "£51.00" } });

  await local.shop.send(order.id, { tracking: "JUG001", items: { [jug]: 1 } });
  await local.shop.send(order.id, { tracking: "CUP002", items: { [cup]: 1 } });
  const orderPage = await (await buyer.fetch(returnedTo)).text();
  expect(orderPage).toMatch(/Celadon jug(?:(?!Indigo cup)[\s\S])*JUG001/u);
  expect(orderPage).toMatch(/Indigo cup(?:(?!Celadon jug)[\s\S])*CUP002/u);
});

it("keeps a piece for the buyer who is paying and tells everyone else that it is taken", async () => {
  const bowl = await putOnShelf("Smoke-fired bowl", 24, "A hairline crack runs down from the rim.");
  const first = await local.visitor();
  const second = await local.visitor();
  const addBowl = () => addToBasket({ variantId: bowl });
  await first.run(addBowl);
  await second.run(addBowl);

  expect(await first.run(() => checkOut())).toMatchObject({ ok: true });

  const shelf = await (await first.fetch("/")).text();
  expect(shelf).toContain("In your basket");
  const { problems } = await second.run(() => openBasket());
  expect(problems).toHaveLength(1);
  const third = await local.visitor();
  const { pieces } = await third.run(() => openHome());
  expect(pieces.find(({ slug }) => slug === "smoke-fired-bowl")).toMatchObject({
    taken: true,
  });
  const page = await (await third.fetch("/pieces/smoke-fired-bowl")).text();
  expect(page).toContain("Taken.");
  expect(page).not.toContain("Add to basket");
});

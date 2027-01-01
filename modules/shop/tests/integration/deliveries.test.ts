import { expect, it } from "vitest";

import type { DeliveryInput } from "../../src/contract/staff/deliveries.ts";
import { addProduct, browserOf, setDelivery, setZone } from "../buyer.ts";
import { openShop, pounds, type Shop } from "../site.ts";

const way = {
  help: {},
  notTo: [],
  collects: false,
  freeFrom: null,
  notFor: [],
};
const highlands = {
  id: "highlands",
  name: "Highlands",
  countries: ["GB"],
  regions: [],
  postcodes: ["iv1 to iv63", "KW"],
};

async function openCheckout(shop: Shop) {
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const asha = browserOf(shop, "guest-1");
  await asha.add(jumper.ids["S"] ?? "");
  const url = await asha.checkout();
  return { asha, url, page: await asha.get(url) };
}

/** What a page of the site's own shows for the same checkout. */
const onOwnPage = (shop: Shop, url: string, chosen: { readonly postcode?: string } = {}) =>
  shop.call(
    "shop.open_checkout",
    {
      checkout: new URL(url).pathname.split("/").at(-1) ?? "",
      language: null,
      chosen: { country: "GB", ...chosen },
      from: null,
    },
    { visitor: { session: null, guest: "guest-1", address: "192.0.2.1", preview: null } },
  );

it("asks a buyer in a zone for its price before they pay, and takes no other", async () => {
  const shop = await openShop();
  await setZone(shop, highlands);
  const save = (
    id: string,
    name: string,
    price: number,
    places: Partial<DeliveryInput<"save_delivery">>,
  ) =>
    setDelivery(shop, {
      ...way,
      goesTo: ["GB"],
      id,
      name: { "en-GB": name },
      price: { by: "order", price: pounds(price) },
      ...places,
    });
  await save("post", "Royal Mail", 395, { notTo: ["highlands"] });
  await save("north", "Northern Carrier", 1200, { goesTo: ["highlands"] });

  const { asha, url, page } = await openCheckout(shop);
  expect(await onOwnPage(shop, url)).toMatchObject({ deliveries: [], noDelivery: "say_where" });
  expect(await onOwnPage(shop, url, { postcode: "LS1 1AA" })).toMatchObject({
    deliveries: [{ id: "post", total: pounds(2195) }],
    noDeliveryMessage: null,
  });
  expect(page.text).not.toContain("Northern Carrier");
  const north = { postcode: "iv23aa", city: "Inverness" };
  const seen = await asha.fill(url, page, { ...north, delivery: "post" });
  expect(seen.location).toBeNull();
  expect(seen.text).toContain("Northern Carrier, £12.00");
  expect(seen.text).not.toContain("Royal Mail");
  expect(seen.text).toContain("Pay £30.00");
  const { bank, url: payment } = await asha.pressPay(url, seen, { ...north, delivery: "north" });
  await shop.pay(bank ?? "");
  const back = await asha.comeBack(payment);
  const id = await asha.orderAt(back);
  expect(await asha.order(id)).toMatchObject({ delivery: pounds(1200), total: pounds(3000) });

  await expect(
    shop.staff("orders.change_buyer", {
      id,
      revision: (await shop.staff("orders.get", { order: id })).revision,
      name: "Asha",
      email: "asha@home.example",
      phone: null,
      address: {
        line1: "1 Mill Street",
        line2: "",
        region: "",
        country: "GB",
        city: "Leeds",
        postcode: "LS1 1AA",
      },
    }),
  ).rejects.toMatchObject({ code: "condition", fields: ["address"] });
  expect(await asha.order(id)).toMatchObject({ address: { postcode: "IV2 3AA" } });
  await expect(
    shop.staff("shop.delete_zone", { id: "highlands", revision: 1 }),
  ).rejects.toMatchObject({
    code: "condition",
  });
});

it("asks where somebody is if nothing goes to all of their country, and says if nothing goes there", async () => {
  const shop = await openShop();
  await setZone(shop, highlands);
  await setDelivery(shop, {
    ...way,
    id: "north",
    goesTo: ["highlands"],
    name: { "en-GB": "Northern Carrier" },
    price: { by: "order", price: pounds(1200) },
  });
  const { asha, url, page } = await openCheckout(shop);
  expect(page.text).toContain("Write your address to see how your order can reach you.");
  const north = { postcode: "KW1 4AA", city: "Wick" };
  const inWick = await asha.fill(url, page, { ...north, looks: "yes" });
  expect(inWick.text).toContain("Northern Carrier, £12.00");
  expect(inWick.html).toContain('value="KW1 4AA"');

  const inLeeds = await asha.fill(url, inWick, { delivery: "north" });
  expect(inLeeds.location).toBeNull();
  expect(inLeeds.text).toContain("We don't deliver to this address at the moment.");
  // They can write another one on the same page.
  expect(inLeeds.html).toContain('name="postcode"');
});

it("lets whoever can collect an order find a carrier to their address, also after a typing mistake", async () => {
  const shop = await openShop();
  await setZone(shop, highlands);
  const save = (id: string, name: string, change: Partial<DeliveryInput<"save_delivery">>) =>
    setDelivery(shop, {
      ...way,
      id,
      goesTo: [],
      name: { "en-GB": name },
      price: { by: "order", price: pounds(0) },
      ...change,
    });
  await save("collect", "Collect it", { collects: true });
  await save("north", "Northern Carrier", {
    goesTo: ["highlands"],
    price: { by: "order", price: pounds(1200) },
  });
  const { asha, url, page } = await openCheckout(shop);
  expect(page.text).toContain("Write your address to see how your order can reach you.");
  expect(page.text).toContain("Collect it, free");
  expect(page.text).toContain("Show the deliveries");
  expect(await onOwnPage(shop, url)).toMatchObject({
    deliveryId: "collect",
    noDelivery: "say_where",
  });

  const collected = { delivery: "collect", looks: "yes" };
  const wrong = await asha.fill(url, page, { ...collected, postcode: "97210" });
  const mistake = "It should look like EC1Y 8SY.";
  expect(wrong.text).toContain(mistake);
  expect(wrong.text).not.toContain("We don't deliver to this address");
  expect(await onOwnPage(shop, url, { postcode: "97210" })).toMatchObject({
    noDelivery: "say_where",
    address: [{}, {}, {}, { name: "postcode", problem: expect.stringContaining(mistake) }],
  });

  const inWick = await asha.fill(url, page, { ...collected, postcode: "KW1 4AA" });
  expect(inWick.text).toContain("Northern Carrier, £12.00");
  // What they chose stays.
  expect(inWick.text).toContain("Pay £18.00");
  expect(await onOwnPage(shop, url, { postcode: "KW1 4AA" })).toMatchObject({
    deliveries: [{ id: "collect" }, { id: "north" }],
    noDelivery: null,
  });
});

it("asks again if a delivery to the door has become one to collect", async () => {
  const shop = await openShop();
  const save = (collects: boolean) =>
    setDelivery(shop, {
      ...way,
      id: "free",
      goesTo: collects ? [] : ["GB"],
      collects,
      name: { "en-GB": "Free" },
      price: { by: "order", price: pounds(0) },
    });
  await save(false);
  const { asha, url, page } = await openCheckout(shop);
  await save(true);
  const seen = await asha.fill(url, page, { delivery: "free" });
  expect(seen.location).toBeNull();
  expect(seen.text).toContain("Something in your order has changed");
});

it("keeps delivery methods in their own market even when the currency and destination match", async () => {
  const shop = await openShop();
  await shop.staff("pricing.save_market", {
    id: "trade",
    name: "Trade",
    currency: "GBP",
    countries: ["GB"],
    revision: 0,
  });
  await setDelivery(shop, {
    ...way,
    id: "pallet",
    market: "trade",
    goesTo: ["GB"],
    name: { "en-GB": "Pallet" },
    price: { by: "order", price: pounds(5000) },
  });
  expect(await shop.staff("shop.deliveries", { market: "trade" })).toMatchObject([
    { id: "pallet" },
  ]);
  expect(await shop.staff("shop.deliveries", {})).toEqual([]);
  const { url } = await openCheckout(shop);
  expect(await onOwnPage(shop, url)).toMatchObject({ deliveries: [] });
});

it("prices by weight, also for a thing whose weight nobody wrote down, and says if it is too much", async () => {
  const shop = await openShop();
  const save = (steps: readonly { readonly upTo: number | null; readonly price: number }[]) =>
    setDelivery(shop, {
      ...way,
      id: "post",
      goesTo: ["GB"],
      name: { "en-GB": "Royal Mail" },
      price: {
        by: "weight",
        steps: steps.map(({ upTo, price }) => ({ upTo, price: pounds(price) })),
        gramsWithout: 600,
      },
    });
  await save([
    { upTo: 500, price: 395 },
    { upTo: 2000, price: 695 },
  ]);
  const jumper = await addProduct(shop, { sizes: { S: [1800, 9] } });
  const mug = await addProduct(shop, { title: "Mug", sizes: { "": [900, 9] }, grams: 300 });
  const asha = browserOf(shop, "guest-1");
  const quote = async () => onOwnPage(shop, await asha.checkout());
  await asha.add(mug.ids[""] ?? "");
  expect(await quote()).toMatchObject({
    deliveries: [{ id: "post", price: pounds(395), total: pounds(1295) }],
  });
  await asha.add(jumper.ids["S"] ?? "");
  expect(await quote()).toMatchObject({
    deliveries: [{ id: "post", price: pounds(695), total: pounds(3395) }],
  });
  await asha.add(jumper.ids["S"] ?? "", 2);
  expect(await quote()).toMatchObject({ deliveries: [], noDelivery: "too_much" });

  for (const steps of [
    [],
    [
      { upTo: 500, price: 1 },
      { upTo: 500, price: 2 },
    ],
    [
      { upTo: null, price: 1 },
      { upTo: 500, price: 2 },
    ],
  ])
    await expect(save(steps)).rejects.toMatchObject({ code: "invalid" });
});

it("offers only ways that take everything in the cart, and names what they don't", async () => {
  const shop = await openShop();
  const save = (id: string, name: string, price: number, notFor: readonly string[]) =>
    setDelivery(shop, {
      ...way,
      id,
      goesTo: ["GB"],
      name: { "en-GB": name },
      price: { by: "order", price: pounds(price) },
      notFor,
    });
  await save("air", "By air", 300, ["Fuel", "glass"]);
  await save("road", "By road", 900, ["glass"]);
  const lamp = await addProduct(shop, {
    title: "Oil lamp",
    sizes: { "": [2000, 9] },
    more: { tags: "home, fuel" },
  });
  const vase = await addProduct(shop, {
    title: "Vase",
    sizes: { "": [2000, 9] },
    more: { tags: "glass" },
  });
  const asha = browserOf(shop, "guest-1");
  const seen = async () => (await asha.get(await asha.checkout())).text;
  await asha.add(lamp.ids[""] ?? "");
  const withLamp = await seen();
  expect(withLamp).toContain("By road, £9.00");
  expect(withLamp).not.toContain("By air");
  // Staff see a typing mistake, which would let fuel fly.
  expect(await shop.staff("shop.count_tagged", { tags: ["FUEL", "feul"] })).toEqual([
    { tag: "FUEL", products: 1 },
    { tag: "feul", products: 0 },
  ]);

  await asha.add(vase.ids[""] ?? "");
  expect(await seen()).toContain("We can't deliver this to you: Oil lamp and Vase.");
  await setDelivery(shop, {
    ...way,
    id: "collect",
    goesTo: [],
    collects: true,
    name: { "en-GB": "Collect it" },
    price: { by: "order", price: pounds(0) },
  });
  // Whoever only finds "Collect it" reads why.
  const both = await seen();
  expect(both).toContain("Collect it, free");
  expect(both).toContain("We can't deliver this to you");
  const own = await onOwnPage(shop, await asha.checkout());
  if (!own || !("lines" in own) || !own.noDeliveryMessage) throw new Error("Missing pickup notice");
  expect(both).toContain(own.noDeliveryMessage);
  expect(own).toMatchObject({
    deliveries: [{ id: "collect" }],
    deliveryId: "collect",
    noDelivery: "not_taken",
    notTaken: ["Oil lamp", "Vase"],
  });
});

it("refuses a threshold from a stale tab, and keeps what a colleague saved", async () => {
  const shop = await openShop();
  const post = {
    ...way,
    id: "post",
    goesTo: ["GB"],
    name: { "en-GB": "Royal Mail" },
    price: { by: "order", price: pounds(395) },
    revision: 0,
  } as const;
  const save = (change: Partial<DeliveryInput<"save_delivery">>) =>
    shop.staff("shop.save_delivery", { ...post, ...change });
  const seen = await save({});
  expect(seen).toMatchObject({ id: "post", revision: 1 });
  // The answer got lost, and somebody presses Save again.
  expect(await save({})).toEqual(seen);

  const theirs = await save({ revision: 1, freeFrom: pounds(4000) });
  const changed = { code: "condition", message: expect.stringContaining("Somebody changed") };
  await expect(save({ revision: 1, freeFrom: pounds(9000) })).rejects.toMatchObject(changed);
  const remove = (revision: number) => shop.staff("shop.delete_delivery", { id: "post", revision });
  await expect(remove(1)).rejects.toMatchObject(changed);
  expect(await shop.staff("shop.deliveries", {})).toEqual([theirs]);

  await remove(2);
  await remove(2);
  await expect(save({ revision: 2, freeFrom: null })).rejects.toMatchObject(changed);
  expect(await shop.staff("shop.deliveries", {})).toEqual([]);
});

it("refuses to change or delete a zone that a colleague has changed", async () => {
  const shop = await openShop();
  const save = (change: Partial<DeliveryInput<"save_zone">>) =>
    shop.staff("shop.save_zone", { ...highlands, revision: 0, ...change });
  const seen = await save({});
  expect(await save({})).toEqual(seen);
  const theirs = await save({ revision: 1, postcodes: ["IV", "HS"] });
  const changed = { code: "condition", message: expect.stringContaining("Somebody changed") };
  await expect(save({ revision: 1, name: "North" })).rejects.toMatchObject(changed);
  const remove = (revision: number) =>
    shop.staff("shop.delete_zone", { id: "highlands", revision });
  await expect(remove(1)).rejects.toMatchObject(changed);
  expect(await shop.staff("shop.zones", {})).toEqual([theirs]);
  await remove(2);
  await expect(save({ revision: 2 })).rejects.toMatchObject(changed);
});

it("offers both of two services that reach a zone, until one leaves it out", async () => {
  const shop = await openShop();
  await setZone(shop, highlands);
  const save = (id: string, price: number, places: Partial<DeliveryInput<"save_delivery">>) =>
    setDelivery(shop, {
      ...way,
      id,
      goesTo: ["GB"],
      name: { "en-GB": id },
      price: { by: "order", price: pounds(price) },
      ...places,
    });
  await save("standard", 395, {});
  await save("northern", 1200, { goesTo: ["highlands"] });
  const offered = async () => {
    const to = { country: "GB", line1: "", line2: "", city: "", region: "", postcode: "KW1 4AA" };
    const tried = await shop.staff("shop.try_delivery", { to, worth: pounds(1000), grams: null });
    return tried.offered.map(({ id }) => id);
  };
  expect(await offered()).toEqual(["standard", "northern"]);
  await save("standard", 395, { notTo: ["highlands"] });
  expect(await offered()).toEqual(["northern"]);
});

it("tidies the postcodes of a zone, and says which one it can't read", async () => {
  const shop = await openShop();
  await setZone(shop, highlands);
  expect(await shop.staff("shop.zones", {})).toMatchObject([{ postcodes: ["IV1 - IV63", "KW"] }]);
  const save = (change: Partial<typeof highlands>) => setZone(shop, { ...highlands, ...change });
  await expect(save({ postcodes: ["KW", "Wick!"] })).rejects.toMatchObject({
    message: expect.stringContaining("Wick!"),
    fields: ["postcodes"],
  });
  await expect(save({ countries: ["GB", "IE"] })).rejects.toMatchObject({ fields: ["countries"] });
});

it("uses the selected pickup province for tax and asks again when the pickup address changes", async () => {
  const shop = await openShop({ deliverTo: ["CA"], seller: false });
  const place = {
    country: "CA",
    region: "ON",
    line1: "1 King Street",
    line2: "",
    city: "Toronto",
    postcode: "M5H 1A1",
  };
  await shop.saveSeller({
    place,
    collects: [
      { place: "CA", ratesOf: { country: "CA", region: "" }, taxNumber: null, goodsUpTo: null },
    ],
  });
  const location = await shop.staff("stock.save_location", {
    id: "shop",
    name: "Store",
    active: true,
    pickup: true,
    revision: 0,
    instructions: null,
    address: {
      name: "Store",
      phone: "",
      country: "CA",
      region: "AB",
      line1: "1 Centre Street",
      line2: "",
      city: "Calgary",
      postcode: "T2P 1J9",
    },
  });
  await setDelivery(shop, {
    ...way,
    id: "collect",
    collects: true,
    location: location.id,
    name: { "en-GB": "Collect" },
    goesTo: [],
    price: { by: "order", price: pounds(0) },
  });
  const { asha, url, page } = await openCheckout(shop);
  expect(page.text).toContain("£0.86");
  await shop.staff("stock.save_location", {
    ...location,
    address: { ...place, name: "Store", phone: "" },
  });
  const review = await asha.fill(url, page, { country: "CA", delivery: "collect" });
  expect(review.location).toBeNull();
  expect(review.text).toContain("Toronto");
  expect(review.text).toContain("£2.07");
});

it("keeps restricted goods and overweight parcels out of an order edit", async () => {
  const shop = await openShop();
  await setDelivery(shop, {
    ...way,
    id: "air",
    goesTo: ["GB"],
    name: { "en-GB": "By air" },
    price: { by: "weight", gramsWithout: 300, steps: [{ upTo: 500, price: pounds(395) }] },
    notFor: ["fuel"],
  });
  const mug = await addProduct(shop, { title: "Mug", sizes: { "": [900, 4] }, grams: 300 });
  const lamp = await addProduct(shop, {
    title: "Oil lamp",
    sizes: { "": [2000, 1] },
    grams: 100,
    more: { tags: "Fuel" },
  });
  const buyer = browserOf(shop, "asha");
  await buyer.add(mug.ids[""]!);
  const id = await buyer.buy({ delivery: "air" });
  const { revision } = await shop.staff("orders.get", { order: id });
  for (const variant of [mug.ids[""]!, lamp.ids[""]!]) {
    await expect(
      shop.staff("orders.review_edit", {
        id,
        revision,
        changes: [],
        additions: [{ variant, quantity: 1 }],
      }),
    ).rejects.toMatchObject({ code: "condition" });
  }
});
